import type { BookingConfirmation, BookingPaymentOrder } from "@/lib/booking-payment";

export type BookingReviewState = {
  bookingVersion: string; termsVersion: string; termsAccepted: boolean;
  acceptedAt: string | null; confirmedAt: string | null;
  paymentStatus: string; expiresAt: string | null;
};
export type BookingReviewData = {
  booking: BookingConfirmation;
  tour: { name: string };
  review: BookingReviewState;
  termsHref: string;
};
export type ReviewAcceptance = { termsAccepted: true; bookingVersion: string; termsVersion: string; paymentOption?: "advance" | "full"; paymentMethod?: "offline" };
export class BookingReviewError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function bookingReviewRequest<T>(token: string, action = "", body?: object): Promise<T> {
  const response = await fetch(`/api/booking-review/${encodeURIComponent(token)}${action ? "/" + action : ""}`, {
    method: body ? "POST" : "GET", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(45000),
  });
  const result = await response.json();
  if (!response.ok || !result.success) throw new BookingReviewError(response.status, result.message || "Booking review is unavailable");
  return result.data;
}

type PaymentResponse = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type Checkout = { open(): void; on(event: "payment.failed", callback: () => void): void };
type CheckoutOptions = {
  key: string; order_id: string; amount: number; currency: string; name: string; description: string;
  prefill: { name: string; email: string; contact: string }; theme: { color: string }; retry: { enabled: boolean };
  handler(payment: PaymentResponse): void; modal: { ondismiss(): void };
};
type CheckoutWindow = Window & { Razorpay?: new (options: CheckoutOptions) => Checkout };
let script: Promise<void> | null = null;

async function loadCheckout() {
  if ((window as CheckoutWindow).Razorpay) return;
  if (!script) script = new Promise<void>((resolve, reject) => {
    const element = document.createElement("script");
    const fail = () => { window.clearTimeout(timer); element.remove(); reject(new Error("Unable to load Razorpay. Please retry.")); };
    const timer = window.setTimeout(fail, 15000);
    element.src = "https://checkout.razorpay.com/v1/checkout.js";
    element.async = true;
    element.onload = () => { window.clearTimeout(timer); if ((window as CheckoutWindow).Razorpay) resolve(); else fail(); };
    element.onerror = fail;
    document.head.appendChild(element);
  }).catch(error => { script = null; throw error; });
  await script;
}

export async function payBookingReview(token: string, acceptance: ReviewAcceptance, bookingId: string): Promise<boolean> {
  await loadCheckout();
  const { checkout: order } = await bookingReviewRequest<BookingPaymentOrder>(token, "payment/order", acceptance);
  const Razorpay = (window as CheckoutWindow).Razorpay;
  if (!Razorpay) throw new Error("Unable to open Razorpay checkout");
  const cancel = () => bookingReviewRequest(token, "payment/cancel", { orderId: order.orderId }).catch(() => {});
  return new Promise((resolve, reject) => {
    let settled = false, verifying = false;
    try {
    const instance = new Razorpay({ key: order.key, order_id: order.orderId, amount: order.amount, currency: order.currency,
      name: order.name, description: order.description, prefill: order.prefill, theme: { color: "#d47220" }, retry: { enabled: false },
      handler(payment) {
        if (settled || verifying) return;
        verifying = true;
        if (payment.razorpay_order_id !== order.orderId) { settled = true; reject(new Error("Payment order mismatch. Contact Ancient Trails before retrying.")); return; }
        bookingReviewRequest<{ booking: BookingConfirmation }>(token, "payment/verify", payment).then(result => {
          settled = true;
          if (result.booking.id !== bookingId || result.booking.paymentStatus !== "paid") reject(new Error("Payment verification is pending. Please check the booking before paying again."));
          else resolve(true);
        }).catch(() => { settled = true; reject(new Error("Payment verification is pending. Refresh to check the booking before paying again.")); });
      },
      modal: { ondismiss() { if (!settled && !verifying) { settled = true; void cancel().then(() => resolve(false)); } } },
    });
    instance.on("payment.failed", () => { if (!settled && !verifying) { settled = true; void cancel().then(() => reject(new Error("Payment was not completed. You can retry when ready."))); } });
    instance.open();
    } catch (error) { settled = true; void cancel().then(() => reject(error)); }
  });
}
