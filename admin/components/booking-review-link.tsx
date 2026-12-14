"use client";

import { useState } from "react";
import { Copy, LinkIcon, Send, RefreshCw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { generateAdminBookingReviewLink, revokeAdminBookingReviewLink, type AdminBooking } from "@/lib/bookings";

function date(value?: string | null) {
  return value ? new Date(value).toLocaleString("en-IN") : "—";
}

export function BookingReviewLink({ booking, compact = false }: { booking: AdminBooking; compact?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState("");
  const [updated, setUpdated] = useState<{ review: AdminBooking["bookingReview"]; source: string } | null>(null);
  const review = updated?.source === booking.updatedAt ? updated.review : booking.bookingReview;

  async function generate(sendWhatsapp = false, reuse = false) {
    if (busy) return;
    setBusy(true);
    try {
      const token = reuse && url ? new URL(url).pathname.split("/").filter(Boolean).pop() : undefined;
      const result = await generateAdminBookingReviewLink(booking.id, { sendWhatsapp, token });
      setUrl(result.data.url);
      setUpdated({ review: result.data.bookingReview, source: booking.updatedAt });
      if (result.data.bookingReview.whatsappStatus === "failed") toast.error("WhatsApp not sent", result.data.bookingReview.whatsappError);
      else toast.success(sendWhatsapp ? "Review link submitted to MSG91" : "Review link generated", sendWhatsapp ? "MSG91 accepted the request. Delivery depends on the template approval and language configured for your WhatsApp sender." : "The link expires automatically. Generating another link revokes the previous one.");
    } catch (error) { toast.error("Review link unavailable", error instanceof Error ? error.message : "Please retry"); }
    finally { setBusy(false); }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(url); toast.success("Review link copied"); }
    catch { toast.error("Unable to copy", "Select and copy the review URL below."); }
  }

  async function revoke() {
    setBusy(true);
    try {
      const result = await revokeAdminBookingReviewLink(booking.id);
      setUpdated({ review: result.data.bookingReview, source: booking.updatedAt }); setUrl("");
      toast.success("Review link revoked");
    } catch (error) { toast.error("Unable to revoke link", error instanceof Error ? error.message : "Please retry"); }
    finally { setBusy(false); }
  }

  if (compact) return <div className="mt-2 space-y-1 text-[10px] text-foreground/65">
    <p>Review: {review?.confirmedAt ? "Customer confirmed" : review?.termsAccepted ? "Terms accepted" : review ? "Awaiting acceptance" : "Not requested"}</p>
    {review ? <><p>WhatsApp: {review.whatsappStatus.replaceAll("_", " ")} · Link: {review.linkStatus}</p>
      <button type="button" disabled={busy || booking.bookingStatus === "cancelled" || Boolean(booking.archivedAt)} className="font-bold text-primary underline disabled:opacity-50" onClick={() => void generate(true)}> {busy ? "Sending…" : "Resend Link"}</button></> : null}
  </div>;

  return <section className="rounded-sm border border-border bg-white p-5" aria-label="Customer booking review link">
    <h3 className="font-heading text-lg font-bold">Customer Review & Confirmation</h3>
    <p className="mt-1 text-xs text-foreground/60">Share this saved booking with the customer to review, accept the Terms & Conditions, and submit or pay.</p>
    <dl className="my-4 grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
      <div><dt className="text-foreground/55">Customer confirmation</dt><dd className="mt-1 font-bold">{review?.confirmedAt ? `Confirmed · ${date(review.confirmedAt)}` : "Awaiting customer confirmation"}</dd></div>
      <div><dt className="text-foreground/55">Terms acceptance</dt><dd className="mt-1 font-bold">{review?.termsAccepted ? `Accepted · ${date(review.acceptedAt)}` : "Required"}</dd></div>
      <div><dt className="text-foreground/55">Terms version</dt><dd className="mt-1">{review?.acceptedTermsVersion || "—"}</dd></div>
      <div><dt className="text-foreground/55">Accepted booking version</dt><dd className="mt-1 break-all" title={review?.acceptedBookingVersion}>{review?.acceptedBookingVersion || "—"}</dd></div>
      <div><dt className="text-foreground/55">WhatsApp</dt><dd className="mt-1 capitalize">{review?.whatsappStatus === "sent" ? "Submitted to MSG91 (delivery unverified)" : review?.whatsappStatus.replaceAll("_", " ") || "Not sent"}{review?.whatsappSentAt ? ` · ${date(review.whatsappSentAt)}` : ""}</dd></div>
      <div><dt className="text-foreground/55">Payment</dt><dd className="mt-1 capitalize">{booking.paymentStatus || "pending"}</dd></div>
      <div><dt className="text-foreground/55">Review link</dt><dd className="mt-1 capitalize">{review ? `${review.linkStatus} · Expires ${date(review.expiresAt)}` : "Not generated"}</dd></div>
    </dl>
    {review?.whatsappError ? <p role="alert" className="mb-3 text-xs text-destructive">{review.whatsappError}</p> : null}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={busy} onClick={() => void generate()}><LinkIcon className="size-4" />Generate Link</Button>
      <Button type="button" variant="outline" disabled={busy || !url} onClick={() => void copy()}><Copy className="size-4" />Copy Link</Button>
      <Button type="button" disabled={busy} onClick={() => void generate(true, true)}><Send className="size-4" />Send via WhatsApp</Button>
      {review ? <Button type="button" variant="outline" disabled={busy} onClick={() => void generate(true)}><RefreshCw className="size-4" />Resend Link</Button> : null}
      {review?.linkStatus === "active" ? <Button type="button" variant="outline" disabled={busy} onClick={() => void revoke()}><XCircle className="size-4" />Revoke Link</Button> : null}
    </div>
    {url ? <input aria-label="Generated booking review URL" className="mt-3 w-full rounded-sm border border-border p-2 text-xs" readOnly value={url} onFocus={event => event.target.select()} /> : null}
    <p className="mt-3 text-xs text-foreground/55">Booking edits require fresh customer acceptance. WhatsApp status records MSG91 submission, not delivery to the handset.</p>
  </section>;
}
