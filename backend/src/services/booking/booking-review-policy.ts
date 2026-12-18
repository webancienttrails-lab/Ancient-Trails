import crypto from "node:crypto";
import { HttpError } from "../../utils/httpError";
import type { BookingDocument } from "../../models/booking.model";

export function formatBookingReview(booking: BookingDocument) {
  const review = booking.bookingReview;
  if (!review?.enabled) return null;
  const version = bookingReviewVersion(booking);
  const accepted = review.termsAccepted && review.acceptedBookingVersion === version && review.termsVersion === getReviewTermsVersion();
  return {
    bookingVersion: version, termsVersion: getReviewTermsVersion(), termsAccepted: accepted,
    acceptedAt: review.acceptedAt || null, acceptedTermsVersion: review.termsVersion || "",
    acceptedBookingVersion: review.acceptedBookingVersion || "", confirmedAt: accepted ? review.confirmedAt || null : null,
    linkStatus: review.revokedAt ? "revoked" : !review.generatedAt && !review.expiresAt ? "not_generated" : !review.expiresAt || review.expiresAt <= new Date() ? "expired" : "active",
    expiresAt: review.expiresAt || null, generatedAt: review.generatedAt || null,
    whatsappStatus: review.whatsappStatus, whatsappSentAt: review.whatsappSentAt || null,
    whatsappError: review.whatsappError || "", paymentStatus: booking.paymentStatus || "pending",
    checkoutExpiresAt: review.checkoutExpiresAt || null,
  };
}

export function recordOnlineTermsAcceptance(booking: BookingDocument) {
  const version = bookingReviewVersion(booking);
  const termsVersion = getReviewTermsVersion();
  if (booking.bookingReview?.termsAccepted && booking.bookingReview.acceptedBookingVersion === version && booking.bookingReview.termsVersion === termsVersion) return;
  const acceptedAt = new Date();
  const history = [...(booking.bookingReview?.acceptanceHistory || []), { acceptedAt, termsVersion, bookingVersion: version }].slice(-50);
  for (const [key, value] of Object.entries({ enabled: true, termsAccepted: true, acceptedAt, termsVersion,
    acceptedBookingVersion: version, confirmedAt: acceptedAt,
    whatsappStatus: booking.bookingReview?.whatsappStatus || "not_sent", acceptanceHistory: history })) {
    booking.set(`bookingReview.${key}`, value);
  }
}

function reviewEncryptionKey() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new HttpError(503, "Review link encryption is not configured");
  return crypto.createHash("sha256").update("ancient-trails/booking-review/v1:" + secret).digest();
}

export function encryptReviewToken(token: string) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", reviewEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString("base64url")).join(".");
}

export function decryptReviewToken(value: string) {
  const [iv, tag, ciphertext] = value.split(".").map(part => Buffer.from(part, "base64url"));
  if (!iv || !tag || !ciphertext) throw new HttpError(409, "Resend the review link before copying it");
  const decipher = crypto.createDecipheriv("aes-256-gcm", reviewEncryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

// Payment updates deliberately do not change the customer-approved itinerary or price.
export const reviewContentFields = [
  "tourId", "tourScope", "departureId", "selectedAccommodationOptionId", "paymentOption",
  "totalGuest", "adultCount", "childCount", "childDetails", "guestDetails", "travellers",
  "accommodationDetails", "pricingSnapshot", "subtotal", "gstPercentage", "gstAmount",
  "packageTotal", "tcsApplicable", "tcsPercentage", "tcsAmount", "grandTotal", "depositAmount",
  "airFlightCharges", "airfareIncludedInTotal", "airfareExcluded", "hotelDetails", "flightDetails",
  "invoiceDiscount", "invoiceBilling", "invoiceOverrides", "emergencyContactName",
  "emergencyContactMobileNumber", "cancelledTravellerIds",
] as const;

function canonical(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value)
    .filter(([key, item]) => !["_id", "__v", "kycDocuments"].includes(key) && item !== undefined)
    .sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
  return value;
}

export function bookingReviewVersion(booking: object): string {
  const value = booking as Record<string, unknown> & { toObject?: () => Record<string, unknown> };
  const plain = value.toObject ? value.toObject() : value;
  return crypto.createHash("sha256").update(JSON.stringify(canonical(Object.fromEntries(
    reviewContentFields.map(key => [key, plain[key]])
  )))).digest("hex");
}

export function hashReviewToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function getReviewTermsVersion() {
  return process.env.BOOKING_REVIEW_TERMS_VERSION?.trim() || "2020-05-31";
}

export function createReviewToken() {
  const token = crypto.randomBytes(32).toString("hex");
  const hours = Number(process.env.BOOKING_REVIEW_EXPIRY_HOURS || 72);
  if (!Number.isFinite(hours) || hours < 1 || hours > 720) throw new HttpError(503, "Invalid booking review expiry configuration");
  return { token, tokenHash: hashReviewToken(token), expiresAt: new Date(Date.now() + hours * 3600000) };
}

export function bookingReviewUrl(token: string) {
  let base: URL;
  try { base = new URL(process.env.FRONTEND_URL?.trim() || ""); }
  catch { throw new HttpError(503, "Configure FRONTEND_URL before generating a booking review link"); }
  if (!["https:", "http:"].includes(base.protocol) || base.username || base.password || base.search || base.hash ||
      (base.protocol !== "https:" && (process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)))) {
    throw new HttpError(503, "FRONTEND_URL must use HTTPS (HTTP localhost is allowed for development)");
  }
  return `${base.toString().replace(/\/$/, "")}/booking/review/${token}`;
}

export function reviewContentChanged(keys: string[]) {
  return keys.some(key => reviewContentFields.some(field => key === field || key.startsWith(field + ".")));
}

export function assertReviewCheckoutEditable(review?: { checkoutExpiresAt?: Date | null }) {
  if (review?.checkoutExpiresAt && new Date(review.checkoutExpiresAt).getTime() > Date.now()) {
    throw new HttpError(409, "A customer review checkout is in progress. Please wait for it to complete or expire before editing booking details.");
  }
}

export function assertReviewPaymentVersion(booking: object & { paymentStatus?: string; bookingReview?: { termsAccepted?: boolean; acceptedBookingVersion?: string; termsVersion?: string } }, version?: string) {
  if (!version || booking.paymentStatus === "paid") return;
  if (!booking.bookingReview?.termsAccepted || booking.bookingReview.acceptedBookingVersion !== version ||
      booking.bookingReview.termsVersion !== getReviewTermsVersion() || bookingReviewVersion(booking) !== version) {
    throw new HttpError(409, "Booking details or terms have changed. Fresh customer acceptance is required before payment.");
  }
}
