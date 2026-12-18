import type { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { createReviewBankTransfer } from "./smartCollect.controller";
import { Booking, type BookingDocument } from "../models/booking.model";
import { BookingPaymentSession } from "../models/bookingPaymentSession.model";
import { HttpError } from "../utils/httpError";
import { bookingTourModel } from "../services/booking/booking-tour-scope";
import { sendBookingReviewWhatsapp } from "../services/msg91-whatsapp.service";
import { assertReviewCheckoutEditable, bookingReviewUrl, bookingReviewVersion, createReviewToken, decryptReviewToken, encryptReviewToken, formatBookingReview, getReviewTermsVersion, hashReviewToken } from "../services/booking/booking-review-policy";
import { assertNoSmartCollectIdentifier, assertWhatsappLinkCanBeDelivered, cancelBookingPaymentOrder, createBookingReviewCheckout, formatBooking, verifyBookingPayment, withBookingCollectionLockById } from "./booking.controller";

const acceptanceSchema = z.object({ termsAccepted: z.literal(true), bookingVersion: z.string().regex(/^[a-f0-9]{64}$/), termsVersion: z.string().min(1).max(100) });
const linkSchema = z.object({ sendWhatsapp: z.boolean().optional(), reuseExisting: z.boolean().optional(), token: z.string().regex(/^[a-f0-9]{64}$/).optional() });

function privateHeaders(response: Response) {
  response.set({ "Cache-Control": "private, no-store, max-age=0", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow, noarchive" });
}

// Existing payment handlers perform all verification/settlement, while the review
// endpoint returns only its own allowlisted DTO instead of unrelated booking links.
function paymentResponseSink() {
  return { status() { return this; }, setHeader() { return this; }, json() { return this; } } as unknown as Response;
}

function assertAvailable(booking: BookingDocument | null): asserts booking is BookingDocument {
  if (!booking || booking.archivedAt || ["cancelled", "expired"].includes(booking.bookingStatus || "")) throw new HttpError(410, "This booking review link is unavailable. Please contact Ancient Trails for a new link.");
}

async function findReview(token: unknown) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) throw new HttpError(410, "This booking review link is invalid or expired");
  const booking = await Booking.findOne({ "bookingReview.tokenHash": hashReviewToken(token), "bookingReview.enabled": true,
    "bookingReview.revokedAt": null, "bookingReview.expiresAt": { $gt: new Date() } }).select("+bookingReview.tokenHash");
  assertAvailable(booking);
  return booking;
}

async function reviewPayload(booking: BookingDocument) {
  const tour = await bookingTourModel(booking.tourScope).findOne({ tourId: booking.tourId });
  const formatted = formatBooking(booking, tour);
  // Explicit allowlist: never expose recovery links, confirmation tokens, signatures or KYC URLs.
  const bookingData = Object.fromEntries([
    "id", "bookingReference", "tourId", "departureId", "selectedAccommodationOptionId", "createdAt", "updatedAt", "bookingStatus", "paymentOption", "totalGuest", "adultCount", "childCount", "childDetails",
    "guestDetails", "accommodationDetails", "pricingSnapshot", "subtotal", "gstPercentage", "gstAmount", "packageTotal",
    "tcsApplicable", "tcsPercentage", "tcsAmount", "grandTotal", "depositAmount", "balanceAmount", "balanceDueDate",
    "airFlightCharges", "airfareIncludedInTotal", "airfareExcluded", "paymentStatus", "amountPaid", "paymentCurrency",
    "hotelDetails", "flightDetails", "invoiceDiscount", "invoiceBilling", "emergencyContactName", "emergencyContactMobileNumber",
  ].map(key => [key, formatted[key as keyof typeof formatted]]));
  return { booking: { ...bookingData, travellers: formatted.travellers.map(({ kycDocuments: _documents, ...traveller }) => traveller) },
    tour: { name: tour?.tourName || booking.tourId }, review: formatBookingReview(booking), termsHref: "/terms-and-conditions" };
}

export async function getBookingReview(request: Request, response: Response) {
  privateHeaders(response);
  const booking = await findReview(request.params.token);
  response.json({ success: true, data: await reviewPayload(booking) });
}

export async function generateBookingReviewLink(request: Request, response: Response) {
  privateHeaders(response);
  const parsed = linkSchema.safeParse(request.body || {});
  if (!parsed.success) throw new HttpError(400, "Invalid review link request");
  await withBookingCollectionLockById(String(request.params.id), async () => {
    let booking = await Booking.findById(request.params.id).select("+bookingReview.tokenHash +bookingReview.encryptedToken");
    assertAvailable(booking);
    const { sendWhatsapp = false } = parsed.data;
    if (sendWhatsapp) {
      try { assertWhatsappLinkCanBeDelivered(bookingReviewUrl("0".repeat(64))); }
      catch {
        throw new HttpError(400, "T&C link cannot be sent because FRONTEND_URL is not a public HTTPS website. Set FRONTEND_URL in backend/.env to your frontend's public HTTPS tunnel or deployed website, restart the backend, then resend the link. The booking is already saved.");
      }
    }
    let token = parsed.data.token;
    if (parsed.data.reuseExisting && !sendWhatsapp && formatBookingReview(booking)?.linkStatus !== "active") {
      throw new HttpError(410, "This review link is no longer active. Generate a new link before copying it.");
    }
    if (!token && parsed.data.reuseExisting && formatBookingReview(booking)?.linkStatus === "active") {
      if (booking.bookingReview?.encryptedToken) token = decryptReviewToken(booking.bookingReview.encryptedToken);
      else if (!sendWhatsapp) throw new HttpError(409, "This older link cannot be recovered. Resend the link once, then copy the new link.");
    }
    if (token) {
      if (booking.bookingReview?.tokenHash !== hashReviewToken(token) || booking.bookingReview.revokedAt ||
          !booking.bookingReview.expiresAt || booking.bookingReview.expiresAt <= new Date()) throw new HttpError(410, "Generate a new review link before sending");
    } else {
      const generated = createReviewToken();
      const encryptedToken = encryptReviewToken(generated.token);
      token = generated.token;
      // Validate configuration before changing any stored link.
      bookingReviewUrl(token);
      booking = (await Booking.findByIdAndUpdate(booking._id, { $set: {
        "bookingReview.enabled": true, "bookingReview.tokenHash": generated.tokenHash,
        "bookingReview.encryptedToken": encryptedToken,
        "bookingReview.expiresAt": generated.expiresAt, "bookingReview.generatedAt": new Date(), "bookingReview.revokedAt": null,
        "bookingReview.whatsappStatus": "not_sent", "bookingReview.whatsappError": "",
      } }, { returnDocument: "after", runValidators: true }))!;
    }
    const url = bookingReviewUrl(token);
    if (sendWhatsapp) {
      const guest = booking.guestDetails[0];
      const country = (guest?.countryCode || "").replace(/\D/g, "");
      let number = (guest?.mobileNumber || "").replace(/\D/g, "");
      if (!number.startsWith(country) || number.length <= 10) number = country + number;
      if (!country || !/^\d{8,15}$/.test(number)) throw new HttpError(400, "The booking customer's registered mobile number must include a valid country code");
      const tour = await bookingTourModel(booking.tourScope).findOne({ tourId: booking.tourId });
      await Booking.updateOne({ _id: booking._id }, { $set: { "bookingReview.whatsappStatus": "sending", "bookingReview.whatsappAttemptedAt": new Date() } });
      try {
        const date = booking.pricingSnapshot?.departureDate;
        const result = await sendBookingReviewWhatsapp({ recipientNumber: number,
          customerName: [guest.firstName, guest.lastName].filter(Boolean).join(" "), tourName: tour?.tourName || booking.tourId,
          bookingId: String(booking._id),
          departureDate: date ? new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(date)) : "To be confirmed",
          depositAmount: new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(booking.depositAmount || 0),
          reviewUrl: url, crqId: `booking-review:${booking._id}:${hashReviewToken(token).slice(0, 16)}:${Date.now()}` });
        await Booking.updateOne({ _id: booking._id }, { $set: { "bookingReview.whatsappStatus": "sent", "bookingReview.whatsappSentAt": new Date(), "bookingReview.whatsappRequestId": result.requestId, "bookingReview.whatsappError": "" } });
      } catch {
        // Provider responses can contain the full bearer URL. Store only a safe failure description.
        await Booking.updateOne({ _id: booking._id }, { $set: { "bookingReview.whatsappStatus": "failed", "bookingReview.whatsappError": "MSG91 could not send the review template. Check the provider configuration and retry." } });
      }
    }
    const latest = (await Booking.findById(booking._id))!;
    response.json({ success: true, message: latest.bookingReview?.whatsappStatus === "failed" ? "Link generated; WhatsApp sending failed" : "Booking review link ready",
      data: { url, bookingReview: formatBookingReview(latest) } });
  });
}

export async function revokeBookingReviewLink(request: Request, response: Response) {
  await withBookingCollectionLockById(String(request.params.id), async () => {
    const booking = await Booking.findByIdAndUpdate(request.params.id, { $set: { "bookingReview.revokedAt": new Date() }, $unset: { "bookingReview.tokenHash": "", "bookingReview.encryptedToken": "" } }, { returnDocument: "after" });
    if (!booking) throw new HttpError(404, "Booking not found");
    response.json({ success: true, data: { bookingReview: formatBookingReview(booking) } });
  });
}

async function acceptReview(request: Request, booking: BookingDocument) {
  const parsed = acceptanceSchema.safeParse(request.body);
  if (!parsed.success) throw new HttpError(400, "Accept the Terms & Conditions before continuing");
  const version = bookingReviewVersion(booking);
  if (parsed.data.bookingVersion !== version || parsed.data.termsVersion !== getReviewTermsVersion()) throw new HttpError(409, "Booking details or terms have changed. Reload and review them before accepting again.");
  const review = booking.bookingReview!;
  if (!review.termsAccepted || review.acceptedBookingVersion !== version || review.termsVersion !== parsed.data.termsVersion) {
    const acceptedAt = new Date();
    const updated = await Booking.findOneAndUpdate({ _id: booking._id, updatedAt: booking.updatedAt,
      "bookingReview.tokenHash": review.tokenHash, "bookingReview.revokedAt": null, "bookingReview.expiresAt": { $gt: new Date() } }, {
      $set: { "bookingReview.termsAccepted": true, "bookingReview.acceptedAt": acceptedAt,
        "bookingReview.termsVersion": parsed.data.termsVersion, "bookingReview.acceptedBookingVersion": version },
      $push: { "bookingReview.acceptanceHistory": { $each: [{ acceptedAt, termsVersion: parsed.data.termsVersion, bookingVersion: version }], $slice: -50 } },
    }, { returnDocument: "after" });
    if (!updated) throw new HttpError(409, "Booking changed while accepting. Please reload and review it again.");
  }
  return version;
}

export async function submitBookingReview(request: Request, response: Response) {
  privateHeaders(response);
  const initial = await findReview(request.params.token);
  await withBookingCollectionLockById(String(initial._id), async () => {
    const booking = await findReview(request.params.token);
    await acceptReview(request, booking);
    if (request.body?.paymentMethod === "offline") {
      assertReviewCheckoutEditable(booking.bookingReview);
      await assertNoSmartCollectIdentifier(String(booking._id));
      if ((booking.amountPaid || 0) > 0) throw new HttpError(409, "Payment is already recorded");
      await Booking.updateOne({ _id: booking._id }, { $set: { paymentMode: "offline", paymentMethod: "cash" } });
    }
    await Booking.updateOne({ _id: booking._id, "bookingReview.confirmedAt": null }, { $set: { "bookingReview.confirmedAt": new Date() } });
    response.json({ success: true, message: "Booking confirmed by customer; payment has not been taken", data: await reviewPayload((await Booking.findById(booking._id))!) });
  });
}

export async function createReviewPaymentOrder(request: Request, response: Response) {
  privateHeaders(response);
  const initial = await findReview(request.params.token);
  await withBookingCollectionLockById(String(initial._id), async () => {
    const booking = await findReview(request.params.token);
    const version = await acceptReview(request, booking);
    const option = z.enum(["advance", "full"]).optional().safeParse(request.body?.paymentOption);
    if (!option.success) throw new HttpError(400, "Invalid payment option");
    const order = await createBookingReviewCheckout(String(booking._id), version, option.data);
    await Booking.updateOne({ _id: booking._id, "bookingReview.confirmedAt": null }, { $set: { "bookingReview.confirmedAt": new Date() } });
    response.status(201).json({ success: true, data: order });
  });
}

export async function createAdminReviewPaymentOrder(request: Request, response: Response) {
  await withBookingCollectionLockById(String(request.params.id), async () => {
    const booking = await Booking.findById(request.params.id);
    assertAvailable(booking);
    if (!formatBookingReview(booking)?.termsAccepted) throw new HttpError(409, "Customer terms acceptance is required before payment");
    const option = z.enum(["advance", "full"]).optional().safeParse(request.body?.paymentOption);
    if (!option.success) throw new HttpError(400, "Invalid payment option");
    const order = await createBookingReviewCheckout(String(booking._id), bookingReviewVersion(booking), option.data);
    response.status(201).json({ success: true, data: order });
  });
}

export async function createBookingReviewBankTransfer(request: Request, response: Response) {
  privateHeaders(response);
  const booking = await findReview(request.params.token);
  const acceptanceBody = request.body;
  const option = z.enum(["advance", "full"]).safeParse(acceptanceBody?.paymentOption);
  if (!option.success) throw new HttpError(400, "Choose advance or full payment");
  request.params.id = String(booking._id);
  request.body = { purpose: option.data };
  const sink = paymentResponseSink();
  let accounts: unknown[] = [];
  sink.json = function(body) { accounts = body.data?.accounts || []; return this; };
  await createReviewBankTransfer(request, sink, String(booking._id), async () => {
    const current = await findReview(request.params.token);
    const bankBody = request.body;
    assertReviewCheckoutEditable(current.bookingReview);
    request.body = acceptanceBody;
    try { await acceptReview(request, current); } finally { request.body = bankBody; }
  });
  await Booking.updateOne({ _id: booking._id, "bookingReview.confirmedAt": null }, { $set: { "bookingReview.confirmedAt": new Date() } });
  response.json({ success: true, data: { accounts } });
}

export async function verifyReviewPayment(request: Request, response: Response) {
  privateHeaders(response);
  const booking = await findReview(request.params.token);
  await withBookingCollectionLockById(String(booking._id), async () => {
    const current = await findReview(request.params.token);
    const orderId = request.body?.razorpay_order_id;
    if (typeof orderId !== "string" || !await BookingPaymentSession.exists({ bookingId: current._id, razorpayOrderId: orderId, reviewBookingVersion: { $exists: true } })) throw new HttpError(400, "Payment does not belong to this booking review");
    await verifyBookingPayment(request, paymentResponseSink());
    response.json({ success: true, message: "Payment verified", data: await reviewPayload((await Booking.findById(current._id))!) });
  });
}

export async function cancelReviewPayment(request: Request, response: Response) {
  privateHeaders(response);
  const booking = await findReview(request.params.token);
  await withBookingCollectionLockById(String(booking._id), async () => {
    const current = await findReview(request.params.token);
    const orderId = request.body?.orderId;
    if (typeof orderId !== "string" || !await BookingPaymentSession.exists({ bookingId: current._id, razorpayOrderId: orderId, reviewBookingVersion: { $exists: true } })) throw new HttpError(400, "Payment does not belong to this booking review");
    await cancelBookingPaymentOrder(request, paymentResponseSink());
    await Booking.updateOne({ _id: booking._id, "bookingReview.paymentOrderId": orderId }, { $set: { "bookingReview.checkoutExpiresAt": null } });
    response.json({ success: true, message: "Checkout closed", data: {} });
  });
}

// High-entropy bearer links plus a bounded per-process IP throttle. No credentials or tokens in keys.
const attempts = new Map<string, { count: number; reset: number }>();
export function bookingReviewRateLimit(request: Request, response: Response, next: NextFunction) {
  const now = Date.now(), key = request.ip || "unknown";
  for (const [ip, item] of attempts) if (item.reset <= now) attempts.delete(ip);
  if (attempts.size > 10000) { response.status(429).json({ success: false, message: "Please retry shortly" }); return; }
  const item = attempts.get(key) || { count: 0, reset: now + 60000 };
  attempts.set(key, item);
  if (++item.count > 60) { response.set("Retry-After", "60").status(429).json({ success: false, message: "Too many booking review requests. Please retry shortly." }); return; }
  privateHeaders(response);
  next();
}
