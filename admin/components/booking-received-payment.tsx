"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { recordAdminReceivedPayment, type AdminBooking, type BookingPaymentMethod, type ReceivedPaymentPayload } from "@/lib/bookings";

const methodOptions = [
  { value: "upi", label: "UPI / QR" },
  { value: "neft", label: "Bank Transfer — NEFT" },
  { value: "imps", label: "Bank Transfer — IMPS" },
  { value: "rtgs", label: "Bank Transfer — RTGS" },
  { value: "bank_transfer", label: "Bank Transfer" },
  { value: "cash", label: "Cash" },
  { value: "cheque", label: "Cheque" },
] as const;
const inputClass = "h-10 w-full rounded-sm border border-border bg-white px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 disabled:opacity-60";
const money = (amount: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(amount);

export function BookingReceivedPayment({ booking, paymentMethod = booking.paymentMethod, onSaved }: { booking: AdminBooking; paymentMethod?: BookingPaymentMethod; onSaved: (booking: AdminBooking) => void }) {
  const toast = useToast();
  const [method, setMethod] = useState<ReceivedPaymentPayload["method"]>(methodOptions.find(option => option.value === paymentMethod)?.value || "upi");
  const [amount, setAmount] = useState("");
  const [paidAt, setPaidAt] = useState("");
  const [reference, setReference] = useState("");
  const [payerName, setPayerName] = useState("");
  const [bankName, setBankName] = useState("");
  const [notes, setNotes] = useState("");
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const outstanding = Math.max(0, (booking.grandTotal || 0) - (booking.amountPaid || 0));
  const accepted = booking.bookingReview?.termsAccepted === true;
  const available = !booking.archivedAt && !["cancelled", "expired"].includes(booking.bookingStatus || "");

  async function record() {
    if (sending.current) return;
    const received = Number(amount);
    const receivedAt = new Date(paidAt);
    if (!verified || !Number.isSafeInteger(received) || received <= 0 || received > outstanding ||
        !paidAt || !Number.isFinite(receivedAt.getTime()) || (method !== "cash" && reference.trim().length < 3)) {
      setError("Enter the amount received, payment date and required transaction reference or cheque number, then confirm that you verified the payment. Cash references are optional.");
      return;
    }
    const details = { method, amount: received, paidAt: receivedAt.toISOString(), transactionReference: reference.trim(),
      payerName: payerName.trim(), bankName: bankName.trim(), notes: notes.trim(), verified: true as const };
    const signature = JSON.stringify(details);
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await recordAdminReceivedPayment(booking.id, { ...details, requestKey: attempt.current.key });
      toast.success("Payment recorded", result.message);
      setAmount(""); setPaidAt(""); setReference(""); setPayerName(""); setBankName(""); setNotes(""); setVerified(false);
      attempt.current = null;
      onSaved(result.data.booking);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Payment could not be recorded";
      setError(message);
      toast.error("Payment not recorded", message);
    } finally { sending.current = false; setBusy(false); }
  }

  return <section aria-label="Record received payment" className="grid gap-4 rounded-sm border border-border bg-muted/10 p-4 sm:col-span-2">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="font-heading text-lg font-bold">Record Received Payment</h3>
      {(booking.manualPaymentReceipts?.length || 0) > 0 ? <Link href={`/bookings/receipts?bookingId=${encodeURIComponent(booking.id)}`} className="text-xs font-bold text-primary underline">View Payment Receipts</Link> : null}
    </div>
    <p className="text-xs text-foreground/65">Record UPI / QR, bank transfer, Cash or Cheque only after verifying receipt of the funds. Record cheques after clearance. Save any tour or pricing changes first. Already recorded: <strong>{money(booking.amountPaid || 0)}</strong>. Outstanding: <strong>{money(outstanding)}</strong>.</p>
    {!accepted ? <p className="text-xs text-foreground/65">You can record funds already received. Booking confirmation still requires customer acceptance of the current T&amp;C.</p> : null}
    {available && outstanding > 0 ? <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
      <label className="grid gap-2 text-xs font-semibold">Payment received through *
        <select value={method} onChange={event => setMethod(event.target.value as ReceivedPaymentPayload["method"])} className={inputClass}>
          {methodOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      <label className="grid gap-2 text-xs font-semibold">Amount received (INR) *
        <input type="number" min="1" max={outstanding} step="1" value={amount} onChange={event => setAmount(event.target.value)} className={inputClass} aria-required="true" />
      </label>
      <label className="grid gap-2 text-xs font-semibold">Payment received on *
        <input type="datetime-local" value={paidAt} onChange={event => setPaidAt(event.target.value)} className={inputClass} aria-required="true" />
      </label>
      <label className="grid gap-2 text-xs font-semibold">{method === "cash" ? "Cash receipt / reference (optional)" : method === "cheque" ? "Cheque number *" : "Transaction ID / UTR / bank reference *"}
        <input value={reference} maxLength={120} onChange={event => setReference(event.target.value)} className={inputClass} aria-required={method !== "cash"} />
      </label>
      <label className="grid gap-2 text-xs font-semibold">Payer name
        <input value={payerName} maxLength={160} onChange={event => setPayerName(event.target.value)} className={inputClass} />
      </label>
      <label className="grid gap-2 text-xs font-semibold">Bank / UPI app
        <input value={bankName} maxLength={160} onChange={event => setBankName(event.target.value)} className={inputClass} />
      </label>
      <label className="grid gap-2 text-xs font-semibold sm:col-span-2">Payment notes
        <textarea value={notes} maxLength={1000} onChange={event => setNotes(event.target.value)} className="min-h-20 rounded-sm border border-border bg-white p-3 text-sm outline-none focus:border-primary" />
      </label>
      <label className="flex items-start gap-2 text-xs text-foreground/75 sm:col-span-2">
        <input type="checkbox" checked={verified} onChange={event => setVerified(event.target.checked)} className="mt-0.5 size-4 accent-primary" />
        I have verified that these funds were received (and the cheque has cleared, if applicable) and have not already been recorded.
      </label>
      <div className="sm:col-span-2"><Button type="button" disabled={busy || !verified} onClick={() => void record()} className="h-10 rounded-sm font-bold">{busy ? "Recording..." : "Record Received Payment"}</Button></div>
    </fieldset> : null}
    {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    {booking.manualPaymentReceipts?.map(receipt => <article key={receipt.id} className="grid gap-2 rounded-sm border border-border bg-white p-3 text-xs sm:grid-cols-2">
      <p className="font-bold">{receipt.method} · {money(receipt.amount)}</p>
      <p>{receipt.paidAt ? new Date(receipt.paidAt).toLocaleString("en-IN") : ""}</p>
      {receipt.transactionReference ? <p className="break-all">Reference: {receipt.transactionReference}</p> : null}
      {receipt.payerName ? <p>Payer: {receipt.payerName}</p> : null}
      {receipt.bankName ? <p>Bank / app: {receipt.bankName}</p> : null}
      {receipt.notes ? <p className="whitespace-pre-wrap sm:col-span-2">{receipt.notes}</p> : null}
      {receipt.recordedAt ? <p className="text-foreground/55 sm:col-span-2">Recorded: {new Date(receipt.recordedAt).toLocaleString("en-IN")}</p> : null}
    </article>)}
  </section>;
}
