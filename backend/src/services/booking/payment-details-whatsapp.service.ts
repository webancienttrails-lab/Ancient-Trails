import crypto from "node:crypto";
import { Booking, type BookingDocument } from "../../models/booking.model";
import { sendBookingPaymentDetailsWhatsapp } from "../msg91-whatsapp.service";
import { HttpError } from "../../utils/httpError";

export function transactionalConsentUpdate(consent: boolean | undefined, booking?: BookingDocument) {
  if (consent === undefined) return {};
  return {
    whatsappTransactionalConsent: consent,
    whatsappTransactionalConsentAt: consent ? booking?.whatsappTransactionalConsentAt || new Date() : null,
    whatsappTransactionalConsentSource: consent ? booking?.whatsappTransactionalConsentSource || "admin_booking_form" : null,
  };
}

export function paymentDetailsPayable(booking: Pick<BookingDocument, "grandTotal" | "amountPaid" | "depositAmount" | "paymentOption">, option = booking.paymentOption) {
  const paid = Math.max(0, booking.amountPaid || 0);
  const outstanding = Math.max(0, (booking.grandTotal || 0) - paid);
  const requested = option === "advance" && (booking.depositAmount || 0) > 0
    ? Math.max(0, (booking.depositAmount || 0) - paid) : outstanding;
  return Math.min(outstanding, requested || outstanding);
}

// Claim before contacting MSG91. An ambiguous provider timeout is never retried
// automatically; only an explicit admin resend may create another attempt.
export async function notifyBookingPaymentDetails(bookingId: string, manual = false, paymentOption?: "advance" | "full") {
  const booking = await Booking.findById(bookingId);
  if (!booking) throw new HttpError(404, "Booking not found");
  if (!["razorpay", "bank_transfer"].includes(booking.paymentMethod || "")) {
    if (manual) throw new HttpError(400, "Payment details are only available for Send QR / UPI or Send Bank Details");
    return booking;
  }
  if (booking.archivedAt || ["cancelled", "expired"].includes(booking.bookingStatus || "") || paymentDetailsPayable(booking) <= 0) {
    if (manual) throw new HttpError(409, "This booking has no available payment request");
    return booking;
  }
  if (booking.whatsappTransactionalConsent !== true || !booking.whatsappTransactionalConsentAt) {
    await Booking.updateOne({ _id: booking._id, "paymentDetailsWhatsapp.status": { $ne: "sending" } }, { $set: {
      "paymentDetailsWhatsapp.status": "skipped", "paymentDetailsWhatsapp.error": "Customer transactional WhatsApp consent is required",
    } });
    return (await Booking.findById(bookingId))!;
  }
  const attemptedAt = new Date();
  const claimed = await Booking.findOneAndUpdate({
    _id: booking._id, paymentMethod: booking.paymentMethod,
    whatsappTransactionalConsent: true, whatsappTransactionalConsentAt: { $ne: null },
    "paymentDetailsWhatsapp.status": { $ne: "sending" },
    ...(!manual ? { "paymentDetailsWhatsapp.automaticAttemptedAt": { $exists: false } } : {}),
  }, { $set: {
    "paymentDetailsWhatsapp.status": "sending", "paymentDetailsWhatsapp.attemptedAt": attemptedAt,
    "paymentDetailsWhatsapp.automaticAttemptedAt": attemptedAt, "paymentDetailsWhatsapp.error": "",
  } }, { returnDocument: "after" });
  if (!claimed) return (await Booking.findById(bookingId))!;
  try {
    const guest = claimed.guestDetails[0];
    const country = (guest?.countryCode || "").replace(/\D/g, "");
    const mobile = (guest?.mobileNumber || "").replace(/\D/g, "");
    const recipientNumber = mobile.startsWith(country) && mobile.length > 10 ? mobile : country + mobile;
    if (!country) throw new HttpError(400, "Customer WhatsApp country code is required");
    const result = await sendBookingPaymentDetailsWhatsapp({
      recipientNumber, customerName: [guest?.firstName, guest?.lastName].filter(Boolean).join(" ") || "Traveller",
      bookingId: claimed.bookingReference || String(claimed._id),
      payableAmount: new Intl.NumberFormat("en-IN", { style: "currency", currency: claimed.paymentCurrency || "INR", minimumFractionDigits: 2 }).format(paymentDetailsPayable(claimed, paymentOption)),
      consent: claimed.whatsappTransactionalConsent === true,
      crqId: "payment-details-" + claimed._id + "-" + crypto.randomUUID(),
    });
    await Booking.updateOne({ _id: claimed._id, "paymentDetailsWhatsapp.attemptedAt": attemptedAt }, { $set: {
      "paymentDetailsWhatsapp.status": "sent", "paymentDetailsWhatsapp.messageId": result.requestId,
      "paymentDetailsWhatsapp.sentAt": new Date(), "paymentDetailsWhatsapp.error": "",
    } });
  } catch (error) {
    // Persist an allowlisted reason, never Axios config, credentials or provider payloads.
    const reason = error instanceof HttpError && error.statusCode === 400
      ? "Customer WhatsApp number is invalid" : "MSG91 payment notification failed; verify template approval, language and sender configuration before resending";
    await Booking.updateOne({ _id: claimed._id, "paymentDetailsWhatsapp.attemptedAt": attemptedAt }, {
      $set: { "paymentDetailsWhatsapp.status": "failed", "paymentDetailsWhatsapp.error": reason },
      $push: { "paymentDetailsWhatsapp.failures": { $each: [{ attemptedAt, error: reason }], $slice: -50 } },
    });
  }
  return (await Booking.findById(bookingId))!;
}
