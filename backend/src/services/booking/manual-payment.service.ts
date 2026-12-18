import crypto from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";
import { Booking, type BookingDocument } from "../../models/booking.model";
import { BookingPaymentSession } from "../../models/bookingPaymentSession.model";
import { BookingBalancePaymentSession } from "../../models/bookingBalancePaymentSession.model";
import { BookingPaymentLinkRequest } from "../../models/bookingPaymentLinkRequest.model";
import { SmartCollectAccount, SmartCollectTransfer } from "../../models/smartCollect.model";
import { HttpError } from "../../utils/httpError";
import { formatBookingReview } from "./booking-review-policy";
import { requiredInitialPayment } from "../smart-collect/policy";

export const manualPaymentSchema = z.object({
  requestKey: z.string().uuid(),
  method: z.enum(["upi", "neft", "imps", "rtgs", "bank_transfer", "cash", "cheque"]),
  amount: z.number().int().positive().max(1000000000),
  paidAt: z.string().datetime({ offset: true }).refine(value => new Date(value).getTime() <= Date.now() + 60000, "Payment date cannot be in the future"),
  transactionReference: z.string().trim().max(120).regex(/^[a-zA-Z0-9 /_-]*$/, "Enter a valid transaction reference or UTR")
    .refine(value => !/^(pay_|order_|plink_)/i.test(value), "Use provider verification for Razorpay payment or order IDs").default(""),
  payerName: z.string().trim().max(160).default(""),
  bankName: z.string().trim().max(160).default(""),
  notes: z.string().trim().max(1000).default(""),
  verified: z.literal(true),
}).strict().superRefine((input, context) => {
  if (input.method !== "cash" && input.transactionReference.length < 3) context.addIssue({
    code: "custom", path: ["transactionReference"], message: input.method === "cheque" ? "Cheque number is required" : "Transaction reference or UTR is required",
  });
});
export type ManualPaymentInput = z.infer<typeof manualPaymentSchema>;
type PaymentHooks = {
  reserveSeats: (departureId: string | undefined, guests: number, session: mongoose.ClientSession, scope?: "master" | "customise") => Promise<unknown>;
  restoreSeats: (departureId: string, guests: number, session: mongoose.ClientSession, scope?: "master" | "customise") => Promise<unknown>;
  recordCollection: (booking: BookingDocument, paymentId: string, amount: number) => boolean;
};
const methodLabels = { upi: "UPI", neft: "NEFT", imps: "IMPS", rtgs: "RTGS", bank_transfer: "Bank Transfer", cash: "Cash", cheque: "Cheque" };

// The controller holds the same booking collection lock used by provider payments.
// Ledger append, payment totals and seat confirmation commit in one transaction.
export async function recordManualPayment(bookingId: string, input: ManualPaymentInput, adminId: string, hooks: PaymentHooks) {
  const session = await mongoose.startSession();
  let result!: { booking: BookingDocument; receiptId: string; duplicate: boolean };
  try {
    await session.withTransaction(async () => {
      const booking = await Booking.findById(bookingId).session(session);
      if (!booking) throw new HttpError(404, "Booking not found");
      const history = booking.offlinePaymentHistory || [];
      const previous = history.find(item => item.requestKey === input.requestKey);
      if (previous) {
        if (previous.amount !== input.amount || previous.method !== methodLabels[input.method] ||
            previous.transactionReference !== input.transactionReference || previous.paidAt?.getTime() !== new Date(input.paidAt).getTime() ||
            (previous.payerName || "") !== input.payerName || (previous.bankName || "") !== input.bankName || (previous.notes || "") !== input.notes) {
          throw new HttpError(409, "This payment request was already used for different receipt details");
        }
        result = { booking, receiptId: previous.id, duplicate: true };
        return;
      }
      if (booking.archivedAt || ["cancelled", "expired"].includes(booking.bookingStatus || "")) throw new HttpError(409, "Payments cannot be recorded for an archived, cancelled or expired booking");
      const reference = input.transactionReference.toUpperCase();
      if (reference && history.some(item => item.transactionReference?.toUpperCase() === reference)) throw new HttpError(409, "This transaction reference is already recorded for this booking");
      const [initial, balance, link, bank, received] = await Promise.all([
        BookingPaymentSession.exists({ bookingId: booking._id, status: "pending" }).session(session),
        BookingBalancePaymentSession.exists({ bookingId: booking._id, status: "pending" }).session(session),
        BookingPaymentLinkRequest.exists({ bookingId: booking._id, status: { $in: ["created", "sent"] } }).session(session),
        SmartCollectAccount.exists({ bookingId: booking._id, activeKey: { $exists: true } }).session(session),
        reference ? SmartCollectTransfer.exists({ bookingId: booking._id, $or: [{ utr: { $regex: "^" + input.transactionReference + "$", $options: "i" } }, { paymentId: input.transactionReference }] }).session(session) : Promise.resolve(null),
      ]);
      if (initial || balance || link || bank || (booking.bookingReview?.checkoutExpiresAt && booking.bookingReview.checkoutExpiresAt > new Date())) {
        throw new HttpError(409, "Complete, cancel or reconcile the active provider checkout, payment link or bank identifier before recording an external payment");
      }
      if (received) throw new HttpError(409, "This transfer is already tracked by bank verification; reconcile it through Bank Transfer History");
      const paid = Math.round(booking.amountPaid || 0);
      const total = Math.round(booking.grandTotal || 0);
      if (input.amount > Math.max(0, total - paid)) throw new HttpError(400, "Received amount cannot exceed the saved outstanding balance");
      const nextPaid = paid + input.amount;
      const confirms = formatBookingReview(booking)?.termsAccepted === true && nextPaid * 100 >= requiredInitialPayment(booking);
      if (confirms && booking.bookingStatus !== "confirmed") {
        const departureId = booking.departureId || booking.pricingSnapshot?.departureId || "";
        const guests = Math.max(0, booking.totalGuest - (booking.cancelledTravellerIds?.length || 0));
        const held = booking.heldSeatCount || 0;
        const activeHold = held >= guests && Boolean(booking.holdExpiresAt && booking.holdExpiresAt > new Date());
        if (!activeHold) {
          if (held > 0) await hooks.restoreSeats(departureId, held, session, booking.tourScope);
          if (!await hooks.reserveSeats(departureId, guests, session, booking.tourScope)) throw new HttpError(409, "Seats are unavailable. No payment was recorded; reconcile the received funds with your team.");
        }
      }
      const receiptId = "manual-" + crypto.randomUUID();
      if (!hooks.recordCollection(booking, receiptId, input.amount)) throw new HttpError(409, "Payment is already recorded");
      history.push({ id: receiptId, source: "admin_received", amount: input.amount, method: methodLabels[input.method],
        paidAt: new Date(input.paidAt), transactionReference: input.transactionReference,
        payerName: input.payerName, bankName: input.bankName, notes: input.notes,
        recordedBy: adminId, recordedAt: new Date(), requestKey: input.requestKey });
      booking.offlinePaymentHistory = history;
      booking.amountPaid = nextPaid;
      booking.balanceAmount = Math.max(0, total - nextPaid);
      booking.paymentCurrency ||= "INR";
      if (!booking.paymentCapturedAt || new Date(input.paidAt) > booking.paymentCapturedAt) booking.paymentCapturedAt = new Date(input.paidAt);
      // Retain historical provider identifiers/methods; each manual receipt has its own method.
      if (!booking.paymentProvider) booking.paymentMethod = input.method;
      if (!booking.balanceAmount) booking.balanceDueDate = null;
      if (confirms) {
        booking.bookingStatus = "confirmed";
        booking.paymentStatus = "paid";
        booking.heldSeatCount = 0;
        booking.holdExpiresAt = null;
        booking.pendingBookingKey = undefined;
        booking.confirmationToken ||= crypto.randomBytes(24).toString("hex");
        booking.recoveryEmailStatus = "disabled";
        booking.whatsappRecoveryStatus = "disabled";
      }
      await booking.save({ session });
      result = { booking, receiptId, duplicate: false };
    });
  } finally { await session.endSession(); }
  return result;
}
