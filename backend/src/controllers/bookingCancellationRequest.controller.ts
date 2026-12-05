import { bookingTourModel, bookingDepartureModel } from "../services/booking/booking-tour-scope";
import crypto from "node:crypto";
import mongoose, { type HydratedDocument } from "mongoose";
import type { Request, Response } from "express";
import type { Refunds } from "razorpay/dist/types/refunds";
import { z } from "zod";
import { formatBooking, getAuthenticatedTravellerBookingById, withBookingCollectionLock } from "./booking.controller";
import { BookingCancellationRequest, type IBookingCancellationRequest } from "../models/bookingCancellationRequest.model";
import { Booking, type BookingDocument } from "../models/booking.model";
import { BookingPaymentSession } from "../models/bookingPaymentSession.model";
import { BookingPaymentLinkRequest } from "../models/bookingPaymentLinkRequest.model";
import { cancellationEstimate } from "../services/booking/booking.cancellation-estimate";
import { stageNotificationEvent, queueBookingNotifications } from "../services/notifications/notification-events.service";
import { createRazorpayClient, restoreDepartureSeats } from "./booking.controller";
import { HttpError } from "../utils/httpError";

async function preview(request: Request) {
  const booking = await getAuthenticatedTravellerBookingById(request);
  const existingRequest = await BookingCancellationRequest.findOne({ bookingId: booking._id });
  const [tour, departure] = await Promise.all([
    bookingTourModel(booking.tourScope).findOne({ tourId: booking.tourId }),
    booking.departureId ? bookingDepartureModel(booking.tourScope).findOne({ departureId: booking.departureId }) : Promise.resolve(null),
  ]);
  const date = departure?.departureDate || booking.pricingSnapshot?.departureDate;
  const estimate = date ? cancellationEstimate(booking, new Date(date), tour?.cancellationPolicy || []) : null;
  const canRequest = Boolean(estimate && estimate.daysBeforeDeparture > 0
    && !["cancelled", "expired", "draft"].includes(booking.bookingStatus || "")
    && !["cancelled", "completed"].includes(departure?.status || ""));
  const quoteHash = crypto.createHash("sha256").update(JSON.stringify(estimate)).digest("hex");
  return { booking, existingRequest, canRequest, estimate, quoteHash, policyHref: "/terms-and-conditions#cancellation-policy" };
}
function headers(response: Response) { response.setHeader("Cache-Control", "private, no-store"); }
export async function getCancellationRequestPreview(request: Request, response: Response) {
  headers(response);
  const { booking: _booking, ...data } = await preview(request);
  response.json({ success: true, message: "Cancellation estimate fetched", data });
}
export async function requestBookingCancellation(request: Request, response: Response) {
  headers(response);
  const parsed = z.object({ reason: z.string().trim().min(5).max(1000), quoteHash: z.string().regex(/^[a-f0-9]{64}$/) }).safeParse(request.body);
  if (!parsed.success) throw new HttpError(400, "Provide a cancellation reason (5-1000 characters) and review the current estimate");
  const state = await preview(request);
  if (state.existingRequest) {
    response.json({ success: true, message: "Your cancellation request is already recorded. Our team will review it.", data: { request: state.existingRequest } });
    return;
  }
  if (!state.canRequest || !state.estimate) throw new HttpError(409, "Cancellation requests are available only for upcoming active bookings");
  if (parsed.data.quoteHash !== state.quoteHash) throw new HttpError(409, "The cancellation estimate has changed. Review the updated amount before confirming.");
  await BookingCancellationRequest.createIndexes();
  const estimate = state.estimate;
  let record: HydratedDocument<IBookingCancellationRequest> | null = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const records = await BookingCancellationRequest.create([{ bookingId: state.booking._id, reason: parsed.data.reason,
        status: "requested" as const, estimate, requestedAt: new Date() }], { session });
      record = records[0];
      await stageNotificationEvent("cancellation-request:" + record.id, "cancellation_requested", {
        bookingId: state.booking.id, requestId: record.id, reason: record.reason,
        estimatedRefund: estimate.estimatedRefund,
      }, session);
    });
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    record = await BookingCancellationRequest.findOne({ bookingId: state.booking._id });
    if (!record) throw error;
  } finally { await session.endSession(); }
  response.status(201).json({ success: true, message: "Cancellation request received. Our team will review it and confirm any manual refund. Your booking has not yet been cancelled.", data: { request: record } });
}

export function bookingGuestIds(booking: Pick<BookingDocument, "travellers" | "guestDetails" | "totalGuest">) {
  return Array.from({ length: booking.totalGuest }, (_, index) => booking.travellers[index]?.id || `guest-${index + 1}`);
}

export function committedBookingRefunds(booking: Pick<BookingDocument, "cancellationHistory">, exceptId = "") {
  return Math.round((booking.cancellationHistory || []).filter(item => item.id !== exceptId)
    .reduce((total, item) => total + (item.refundMode === "razorpay" && item.refundSegments?.length
      ? item.refundSegments.filter(segment => segment.status !== "failed").reduce((sum, segment) => sum + segment.amountPaise / 100, 0)
      : item.refundStatus === "failed" ? 0 : item.refundAmount), 0) * 100) / 100;
}

export async function startCancellationRefund(request: Request, response: Response) {
  if (!mongoose.isValidObjectId(request.params.id)) throw new HttpError(400, "Invalid booking ID");
  await withBookingCollectionLock(request, () => startCancellationRefundInternal(request, response));
}

async function startCancellationRefundInternal(request: Request, response: Response) {
  headers(response);
  const parsed = z.object({ refundPercentage: z.number().min(0).max(100), refundAmount: z.number().finite().nonnegative().max(100_000_000), adminNote: z.string().trim().max(2000).default(""),
    refundMode: z.enum(["razorpay", "offline"]).optional(), refundMethod: z.string().trim().max(80).default(""),
    refundStatus: z.enum(["pending", "paid", "failed"]).default("pending"), refundReference: z.string().trim().max(160).default("") }).strict().safeParse(request.body);
  if (!parsed.success) throw new HttpError(400, "Enter a valid refund percentage and amount");
  const booking = await Booking.findById(request.params.id);
  if (!booking) throw new HttpError(404, "Booking not found");
  const cancellation = await BookingCancellationRequest.findOne({ bookingId: booking._id });
  if (!cancellation) throw new HttpError(404, "No cancellation request exists for this booking");
  if (["refund_initiated", "offline_refund_recorded"].includes(cancellation.status)) throw new HttpError(409, "This cancellation request has already been processed");
  if (booking.bookingStatus === "cancelled") throw new HttpError(409, "This booking is already cancelled");

  const hasGatewayPayment = Boolean(booking.paymentProvider === "razorpay" || booking.paymentId || booking.collectionHistory?.some(item => item.paymentId));
  const mode = parsed.data.refundMode || (booking.paymentMode === "offline" || (!hasGatewayPayment && booking.paymentMode !== "online") ? "offline" : "razorpay");
  if (mode === "offline" && parsed.data.refundMode && parsed.data.refundAmount > 0 && !parsed.data.refundMethod) throw new HttpError(400, "Select an offline refund method");
  const actionId = cancellation.actionId || String(cancellation._id);
  const amountPaise = Math.round(parsed.data.refundAmount * 100);
  if (parsed.data.refundAmount > Math.max(0, Number(booking.amountPaid || 0) - committedBookingRefunds(booking, actionId))) {
    throw new HttpError(400, "Refund cannot exceed the remaining recorded payment after earlier refunds");
  }
  let requestDoc = cancellation;
  let segments: NonNullable<IBookingCancellationRequest["refundSegments"]> = (cancellation.refundSegments || []).map(segment => ({
    paymentId: segment.paymentId, amountPaise: segment.amountPaise, receipt: segment.receipt,
    refundId: segment.refundId, status: segment.status, attemptedAt: segment.attemptedAt,
  }));

  if (cancellation.status === "processing") {
    if (cancellation.refundAmount !== parsed.data.refundAmount || cancellation.refundPercentage !== parsed.data.refundPercentage || cancellation.refundMode !== mode) {
      throw new HttpError(409, "A refund attempt is already in progress with a different amount");
    }
  } else if (mode === "razorpay" && amountPaise > 0) {
    const paymentIds = [...new Set([...(booking.collectionHistory || []).slice().sort((a, b) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime()).map(item => item.paymentId), booking.paymentId || ""].filter(Boolean))];
    if (!paymentIds.length) throw new HttpError(409, "No Razorpay payment is linked to this booking");
    const razorpay = createRazorpayClient();
    const payments = await Promise.all(paymentIds.map(async paymentId => {
      const payment = await razorpay.payments.fetch(paymentId);
      if (payment.currency !== "INR" || !["captured", "refunded"].includes(payment.status)) throw new HttpError(409, "A linked payment is not eligible for an INR refund");
      return { paymentId, available: Math.max(0, Number(payment.amount) - Number(payment.amount_refunded || 0)) };
    }));
    let remaining = amountPaise;
    segments = [];
    for (const payment of payments) {
      const refundAmount = Math.min(remaining, payment.available);
      if (refundAmount <= 0) continue;
      segments.push({ paymentId: payment.paymentId, amountPaise: refundAmount, receipt: `cncl-${String(cancellation._id)}-${crypto.randomBytes(4).toString("hex")}`, status: "pending" });
      remaining -= refundAmount;
      if (!remaining) break;
    }
    if (remaining > 0) throw new HttpError(400, "Refund amount exceeds the remaining refundable Razorpay payment balance");
    const claimed = await BookingCancellationRequest.findOneAndUpdate({ _id: cancellation._id, status: "requested" }, { $set: {
      status: "processing", refundPercentage: parsed.data.refundPercentage, refundAmount: parsed.data.refundAmount,
      refundMode: mode, refundStatus: "pending", refundMethod: "original_payment", refundReference: "", adminNote: parsed.data.adminNote, refundSegments: segments,
    } }, { returnDocument: "after" });
    if (!claimed) throw new HttpError(409, "This cancellation request is already being processed");
    requestDoc = claimed;
  } else {
    const claimed = await BookingCancellationRequest.findOneAndUpdate({ _id: cancellation._id, status: "requested" }, { $set: {
      status: "processing", refundPercentage: parsed.data.refundPercentage, refundAmount: parsed.data.refundAmount,
      refundMode: mode, refundStatus: amountPaise === 0 ? "not_required" : parsed.data.refundStatus, refundMethod: parsed.data.refundMethod || booking.paymentMethod || "offline", refundReference: parsed.data.refundReference, adminNote: parsed.data.adminNote, refundSegments: [],
    } }, { returnDocument: "after" });
    if (!claimed) throw new HttpError(409, "This cancellation request is already being processed");
    requestDoc = claimed;
  }

  if (mode === "razorpay" && amountPaise > 0) {
    const razorpay = createRazorpayClient();
    for (let index = 0; index < segments.length; index += 1) {
      let segment = segments[index];
      if (segment.refundId && segment.status !== "failed") continue;
      if (segment.refundId && segment.status === "failed") {
        segment = { ...segment, refundId: undefined, attemptedAt: undefined, status: "pending", receipt: `cncl-${String(cancellation._id)}-${crypto.randomBytes(4).toString("hex")}` };
        segments = segments.map((item, segmentIndex) => segmentIndex === index ? segment : item);
        requestDoc.refundSegments = segments;
        await requestDoc.save();
      }
      let refund: Refunds.RazorpayRefund;
      try {
        if (segment.attemptedAt) {
          let found: Refunds.RazorpayRefund | undefined;
          for (let skip = 0; !found; skip += 100) {
            const page = await razorpay.payments.fetchMultipleRefund(segment.paymentId, { count: 100, skip });
            found = page.items.find(item => item.receipt === segment.receipt);
            if (page.items.length < 100) break;
          }
          if (!found) throw new HttpError(409, "The previous refund attempt is unconfirmed. Reconcile it in Razorpay before retrying; no duplicate refund was sent");
          refund = found;
        } else {
          const attempting = [...segments];
          attempting[index] = { ...segment, attemptedAt: new Date() };
          requestDoc.refundSegments = attempting; segments = attempting;
          await requestDoc.save();
          refund = await razorpay.payments.refund(segment.paymentId, {
            amount: segment.amountPaise, receipt: segment.receipt,
            notes: { bookingId: booking.id, cancellationRequestId: String(cancellation._id) },
          });
        }
      } catch (error) {
        const providerError = error as { error?: { description?: string; reason?: string }; message?: string };
        const reason = providerError.error?.description || providerError.error?.reason || providerError.message;
        console.error("Razorpay cancellation refund request failed:", error);
        throw new HttpError(409,
          `Razorpay did not confirm the refund${reason ? `: ${reason}` : ". Check the Razorpay payment and account, then retry."} The request remains recorded so a retry uses the same refund receipt.`,
        );
      }
      if (refund.payment_id !== segment.paymentId || Number(refund.amount) !== segment.amountPaise || refund.currency !== "INR") {
        throw new HttpError(502, "Razorpay returned a refund record that did not match the requested payment and amount");
      }
      const updatedSegments = [...segments];
      updatedSegments[index] = { ...segments[index], refundId: refund.id, status: refund.status };
      requestDoc.refundSegments = updatedSegments;
      requestDoc.refundAttempts = [...(requestDoc.refundAttempts || []), { refundId: refund.id, paymentId: segment.paymentId, amountPaise: segment.amountPaise, status: refund.status, attemptedAt: new Date() }];
      segments = updatedSegments;
      await requestDoc.save();
      if (refund.status === "failed") {
        throw new HttpError(502, "Razorpay could not initiate this refund. Review the payment and try again.");
      }
    }
  }

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const current = await Booking.findById(booking._id).session(session);
      const currentRequest = await BookingCancellationRequest.findById(cancellation._id).session(session);
      if (!current || !currentRequest) throw new HttpError(404, "Booking or cancellation request no longer exists");
      if (!(current.cancellationHistory || []).some(item => item.id === actionId)) {
        const cancelled = new Set(current.cancelledTravellerIds || []);
        const selected = currentRequest.travellerIds?.length ? currentRequest.travellerIds : bookingGuestIds(current).filter(id => !cancelled.has(id));
        if (!selected.length || selected.some(id => cancelled.has(id))) throw new HttpError(409, "One or more selected guests are already cancelled");
        const seatsReserved = current.paymentStatus === "paid" ? Math.max(0, current.totalGuest - cancelled.size) : Math.max(0, current.heldSeatCount || 0);
        const seatsToRelease = Math.min(selected.length, seatsReserved);
        const departureId = current.departureId || current.pricingSnapshot?.departureId || "";
        if (seatsToRelease > 0) {
          const departure = await restoreDepartureSeats(departureId, seatsToRelease, session, current.tourScope);
          if (!departure && current.tourScope !== "customise") throw new HttpError(409, "Booking departure was not found; refund was initiated but seats could not be released");
        }
        current.cancelledTravellerIds = [...cancelled, ...selected];
        const refundStatus = amountPaise === 0 ? "not_required" : mode === "razorpay" ? segments.every(item => item.status === "processed") ? "paid" : "pending" : currentRequest.refundStatus || "pending";
        currentRequest.refundStatus = refundStatus;
        current.cancellationHistory = [...(current.cancellationHistory || []), {
          id: actionId, travellerIds: selected, reason: currentRequest.reason, requestedBy: currentRequest.requestedBy || "Customer",
          status: "cancelled", cancelledAt: new Date(), refundMode: mode, refundAmount: parsed.data.refundAmount,
          refundStatus, refundMethod: currentRequest.refundMethod || mode, refundReference: currentRequest.refundReference || "",
          remarks: currentRequest.adminNote || "", refundSegments: segments,
          refundUpdates: [{ refundStatus, reference: currentRequest.refundReference || "", remarks: currentRequest.adminNote || "", changedAt: new Date() }],
          refundAttempts: currentRequest.refundAttempts || [],
        }];
        const allCancelled = current.cancelledTravellerIds.length >= current.totalGuest;
        current.heldSeatCount = Math.max(0, (current.heldSeatCount || 0) - seatsToRelease);
        if (allCancelled) {
          current.bookingStatus = "cancelled";
          current.cancellation = { reason: currentRequest.reason, chargePercentage: parsed.data.refundPercentage, requestedBy: currentRequest.requestedBy || "Customer", notes: currentRequest.adminNote || "", cancelledAt: new Date() };
          current.heldSeatCount = 0; current.holdExpiresAt = null; current.recoveryEmailStatus = "disabled"; current.whatsappRecoveryStatus = "disabled"; current.pendingBookingKey = undefined;
          const paidRefunds = current.cancellationHistory.filter(item => item.refundStatus === "paid").reduce((total, item) => total + item.refundAmount, 0);
          if (paidRefunds >= Number(current.amountPaid || 0) && Number(current.amountPaid || 0) > 0) current.paymentStatus = "refunded";
        }
        await current.save({ session });
        if (allCancelled) {
          await BookingPaymentSession.updateMany({ bookingId: current._id, status: "pending" }, { $set: { failureReason: "Booking cancelled", status: "expired" } }, { session });
          await BookingPaymentLinkRequest.updateMany({ bookingId: current._id, status: { $in: ["created", "sent"] } }, { $set: { failureReason: "Booking cancelled", status: "cancelled" } }, { session });
        }
      }
      currentRequest.status = mode === "razorpay" ? "refund_initiated" : "offline_refund_recorded";
      currentRequest.processedAt = new Date();
      await currentRequest.save({ session });
    });
  } catch (error) {
    console.error("Cancellation refund was accepted but booking finalization failed:", error);
    throw new HttpError(409,
      "The refund decision is saved, but the booking could not be finalized. Retry to complete cancellation; any confirmed Razorpay refund will not be sent again.",
    );
  } finally { await session.endSession(); }
  queueBookingNotifications(booking.id);
  const latestRequest = await BookingCancellationRequest.findById(cancellation._id).lean();
  const savedBooking = await Booking.findById(booking._id);
  response.status(200).json({ success: true, message: mode === "razorpay" ? "Selected guests cancelled; Razorpay refund status recorded" : "Selected guests cancelled; offline refund decision recorded without a gateway call", data: {
    request: latestRequest ? { ...latestRequest, id: String(latestRequest._id) } : null,
    booking: savedBooking ? { ...formatBooking(savedBooking), cancellationRequest: latestRequest ? { ...latestRequest, id: String(latestRequest._id) } : null } : null,
    refundMode: mode,
  } });
}

const adminGuestCancellationSchema = z.object({
  idempotencyKey: z.string().uuid(), travellerIds: z.array(z.string().min(1).max(80)).min(1).max(100000),
  reason: z.string().trim().min(3).max(1000), chargePercentage: z.number().min(0).max(100),
  requestedBy: z.enum(["Customer", "Admin", "Tour Operator"]), notes: z.string().trim().max(2000).default(""),
  refundMode: z.enum(["razorpay", "offline"]), refundAmount: z.number().finite().min(0).max(100_000_000),
  refundMethod: z.string().trim().max(80).default(""), refundStatus: z.enum(["pending", "paid", "failed"]).default("pending"),
  refundReference: z.string().trim().max(160).default(""),
}).strict();

export async function cancelAdminBookingGuests(request: Request, response: Response) {
  if (!mongoose.isValidObjectId(request.params.id)) throw new HttpError(400, "Invalid booking ID");
  const parsed = adminGuestCancellationSchema.safeParse(request.body);
  if (!parsed.success) throw new HttpError(400, "Check selected guests, cancellation reason and refund details", parsed.error.flatten());
  const payload = parsed.data;
  await withBookingCollectionLock(request, async () => {
    const booking = await Booking.findOne({ _id: request.params.id, archivedAt: null });
    if (!booking) throw new HttpError(404, "Booking not found");
    if (booking.cancellationHistory?.some(item => item.id === payload.idempotencyKey)) {
      response.json({ success: true, message: "This cancellation is already recorded; no additional refund or seat release was made", data: { booking: formatBooking(booking) } });
      return;
    }
    if (["cancelled", "expired"].includes(booking.bookingStatus || "")) throw new HttpError(409, "This booking is already cancelled or expired");
    const guestIds = new Set(bookingGuestIds(booking));
    const selected = [...new Set(payload.travellerIds)];
    if (selected.some(id => !guestIds.has(id))) throw new HttpError(400, "A selected guest does not belong to this booking");
    if (selected.some(id => booking.cancelledTravellerIds?.includes(id))) throw new HttpError(409, "A selected guest is already cancelled");
    if (payload.refundMode === "offline" && payload.refundAmount > 0 && !payload.refundMethod) throw new HttpError(400, "Select the offline refund method");
    if (payload.refundAmount > Math.max(0, Number(booking.amountPaid || 0) - committedBookingRefunds(booking, payload.idempotencyKey))) throw new HttpError(400, "Refund cannot exceed the remaining recorded payment after earlier refunds");
    if (payload.refundMode === "razorpay" && payload.refundAmount > 0 && !booking.paymentId && !booking.collectionHistory?.some(item => item.paymentId)) throw new HttpError(409, "No Razorpay payment is linked to this booking; use offline cancellation to record a manual refund decision");
    let cancellation = await BookingCancellationRequest.findOne({ bookingId: booking._id });
    if (cancellation && ["requested", "processing"].includes(cancellation.status) && cancellation.actionId !== payload.idempotencyKey) {
      throw new HttpError(409, "An existing cancellation request must be reviewed or completed first");
    }
    if (cancellation?.actionId === payload.idempotencyKey &&
        (cancellation.reason !== payload.reason || JSON.stringify(cancellation.travellerIds) !== JSON.stringify(selected))) {
      if (cancellation.status !== "requested" || cancellation.refundSegments?.some(segment => segment.attemptedAt || segment.refundId)) throw new HttpError(409, "This cancellation attempt is already saved with different guests or reason");
      cancellation.reason = payload.reason; cancellation.travellerIds = selected; cancellation.requestedBy = payload.requestedBy;
      await cancellation.save();
    }
    if (!cancellation || cancellation.actionId !== payload.idempotencyKey) {
      const departure = await bookingDepartureModel(booking.tourScope).findOne({ departureId: booking.departureId });
      const estimate = cancellationEstimate(booking, new Date(departure?.departureDate || booking.pricingSnapshot?.departureDate || Date.now()), []);
      const fields = { actionId: payload.idempotencyKey, travellerIds: selected, reason: payload.reason,
        requestedBy: payload.requestedBy, status: "requested" as const, estimate, requestedAt: new Date(), refundSegments: [], refundAttempts: [] };
      if (cancellation) {
        cancellation = await BookingCancellationRequest.findOneAndUpdate({ _id: cancellation._id, status: cancellation.status },
          { $set: fields, $unset: { refundPercentage: "", refundAmount: "", refundMode: "", refundStatus: "", processedAt: "", refundMethod: "", refundReference: "", adminNote: "" } }, { returnDocument: "after" });
        if (!cancellation) throw new HttpError(409, "Another cancellation update is in progress");
      } else {
        try { cancellation = await BookingCancellationRequest.create({ bookingId: booking._id, ...fields }); }
        catch (error) { if ((error as { code?: number }).code === 11000) throw new HttpError(409, "Another cancellation request was just recorded; reload and review it"); throw error; }
      }
    }
    await startCancellationRefundInternal({ ...request, body: {
      refundPercentage: payload.chargePercentage, refundAmount: payload.refundAmount, adminNote: payload.notes,
      refundMode: payload.refundMode, refundMethod: payload.refundMethod, refundStatus: payload.refundStatus, refundReference: payload.refundReference,
    } } as Request, response);
  });
}

export async function updateGuestCancellationRefund(request: Request, response: Response) {
  if (!mongoose.isValidObjectId(request.params.id)) throw new HttpError(400, "Invalid booking ID");
  const parsed = z.object({ refundStatus: z.enum(["pending", "paid", "failed"]).optional(),
    refundReference: z.string().trim().max(160).optional(), remarks: z.string().trim().max(2000).optional() }).strict().safeParse(request.body);
  if (!parsed.success) throw new HttpError(400, "Invalid refund update");
  await withBookingCollectionLock(request, async () => {
    const booking = await Booking.findOne({ _id: request.params.id, archivedAt: null });
    if (!booking) throw new HttpError(404, "Booking not found");
    const record = booking.cancellationHistory?.find(item => item.id === request.params.actionId);
    if (!record) throw new HttpError(404, "Cancellation history entry not found");
    if (record.refundMode === "razorpay") {
      if (parsed.data.refundStatus) throw new HttpError(400, "Online refund status must be verified with Razorpay");
      if (record.refundAmount > 0) {
        const razorpay = createRazorpayClient();
        const segments = record.refundSegments || [];
        if (!segments.length || segments.some(item => !item.refundId)) throw new HttpError(409, "The saved refund needs reconciliation before its status can be verified");
        for (const segment of segments) {
          const refund = await razorpay.refunds.fetch(segment.refundId!);
          if (refund.payment_id !== segment.paymentId || Number(refund.amount) !== segment.amountPaise || refund.currency !== "INR") throw new HttpError(502, "Razorpay returned a different refund record");
          if (segment.status === "processed" && refund.status !== "processed") throw new HttpError(409, "A completed refund cannot be reversed; reconcile the gateway response before continuing");
          segment.status = refund.status;
        }
        record.refundStatus = segments.every(item => item.status === "processed") ? "paid" : segments.some(item => item.status === "failed") ? "failed" : "pending";
      }
    } else {
      const status = parsed.data.refundStatus;
      if (!status) throw new HttpError(400, "Select an offline refund status");
      if (record.refundStatus === "paid" && status !== "paid") throw new HttpError(409, "A completed refund cannot be reversed or made refundable again");
      if (status !== "failed" && record.refundAmount + committedBookingRefunds(booking, record.id) > Number(booking.amountPaid || 0)) throw new HttpError(400, "Refund exceeds the remaining recorded payment");
      record.refundStatus = record.refundAmount === 0 ? "not_required" : status;
    }
    if (parsed.data.refundReference !== undefined) record.refundReference = parsed.data.refundReference;
    if (parsed.data.remarks !== undefined) record.remarks = parsed.data.remarks;
    record.refundUpdates = [...(record.refundUpdates || []), { refundStatus: record.refundStatus, reference: record.refundReference, remarks: record.remarks, changedAt: new Date() }];
    if (booking.bookingStatus === "cancelled" && Number(booking.amountPaid || 0) > 0 &&
        (booking.cancellationHistory || []).filter(item => item.refundStatus === "paid").reduce((sum, item) => sum + item.refundAmount, 0) >= Number(booking.amountPaid)) booking.paymentStatus = "refunded";
    booking.markModified("cancellationHistory");
    await booking.save();
    await BookingCancellationRequest.updateOne({ bookingId: booking._id, actionId: record.id }, { $set: { refundStatus: record.refundStatus, refundReference: record.refundReference, adminNote: record.remarks } });
    response.json({ success: true, message: "Refund status saved; no refund payment was initiated", data: { booking: formatBooking(booking) } });
  });
}
