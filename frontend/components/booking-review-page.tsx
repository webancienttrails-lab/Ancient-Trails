"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarDays, CheckCircle2, CreditCard, Loader2, ShieldCheck, Users } from "lucide-react";
import { Header } from "@/components/layout/header";
import { PaymentChoiceModal } from "@/components/tours/payment-choice-modal";
import { Button } from "@/components/ui/button";
import { AirfareDisclosure } from "@/components/airfare-disclosure";
import { bookingReviewRequest, BookingReviewError, payBookingReview, type BookingReviewData, type ReviewAcceptance } from "@/lib/booking-review";

const money = (value?: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value || 0);
function date(value?: string | null) {
  if (!value || Number.isNaN(new Date(value).getTime())) return "To be confirmed";
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(value));
}
function Details({ children, title }: { children: ReactNode; title: string }) {
  return <article className="rounded-[8px] border border-border p-4"><h2 className="mb-3 font-heading text-[20px] font-bold">{title}</h2>{children}</article>;
}
function Row({ label, value }: { label: string; value: ReactNode }) {
  return <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] gap-3 py-1.5"><dt className="text-secondary/65">{label}</dt><dd className="whitespace-pre-wrap break-words font-medium">{value || "Not provided"}</dd></div>;
}

export function BookingReviewPage({ token }: { token: string }) {
  const [data, setData] = useState<BookingReviewData | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const inProgress = useRef(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [bankAccounts, setBankAccounts] = useState<Array<{ id: string; beneficiaryName: string; accountNumber: string; ifsc: string; bankName: string; amountRequested: number }>>([]);

  const refresh = useCallback(async () => {
    const result = await bookingReviewRequest<BookingReviewData>(token);
    setData(result);
    return result;
  }, [token]);

  useEffect(() => {
    let active = true;
    bookingReviewRequest<BookingReviewData>(token).then(result => { if (active) setData(result); })
      .catch(error => { if (active) setError(error instanceof Error ? error.message : "Review link is unavailable"); });
    return () => { active = false; };
  }, [token]);

  async function act(pay: boolean, paymentOption?: "advance" | "full", bank = false, offline = false) {
    if (!data || !accepted || inProgress.current) return;
    inProgress.current = true; setBusy(true); setError(""); setMessage("");
    const acceptance: ReviewAcceptance = { termsAccepted: true, bookingVersion: data.review.bookingVersion, termsVersion: data.review.termsVersion, ...(paymentOption ? { paymentOption } : {}), ...(offline ? { paymentMethod: "offline" as const } : {}) };
    try {
      if (bank) {
        const result = await bookingReviewRequest<{ accounts: typeof bankAccounts }>(token, "payment/bank-transfer", acceptance);
        setBankAccounts(result.accounts);
        setPaymentOpen(false);
        setMessage("Use these bank details to transfer the selected amount. Payment is confirmed only after bank verification.");
        await refresh();
      } else if (pay) {
        setPaymentOpen(false);
        const paid = await payBookingReview(token, acceptance, data.booking.id);
        setMessage(paid ? "Payment verified. Thank you for booking with Ancient Trails." : "Checkout closed. No payment has been confirmed from this attempt.");
        await refresh();
      } else {
        const result = await bookingReviewRequest<BookingReviewData>(token, "submit", acceptance);
        setData(result);
        setPaymentOpen(false);
        setMessage("Your booking confirmation has been recorded. No payment was taken.");
      }
    } catch (error) {
      if (error instanceof BookingReviewError && error.status === 409) {
        setAccepted(false);
        try { await refresh(); } catch { setData(null); }
      }
      if (error instanceof BookingReviewError && error.status === 410) { setData(null); setAccepted(false); }
      setError(error instanceof Error ? error.message : "Unable to complete this request. Please retry.");
    } finally { inProgress.current = false; setBusy(false); }
  }

  const booking = data?.booking;
  const paid = booking?.paymentStatus === "paid";
  const travellers = booking?.travellers?.length ? booking.travellers : booking?.guestDetails || [];

  return <div className="min-h-screen bg-[#fffaf5] text-secondary">
    <div className="mx-auto max-w-325 px-5 py-4 sm:px-6"><Header /></div>
    <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-[900px] px-4 py-6 outline-none sm:px-6 sm:py-10">
      <div className="overflow-hidden rounded-[10px] border border-primary/20 bg-card shadow-[0_12px_50px_rgba(35,24,16,0.08)]" data-booking-review>
        <div className="border-b border-border bg-[#fff8f1] px-5 py-5 sm:px-7">
          <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-brand-text"><ShieldCheck className="size-4" />Ancient Trails</p>
          <h1 className="font-heading text-[28px] font-bold sm:text-[34px]">Review Your Booking</h1>
          <p className="mt-1 text-sm text-secondary/65">Check your booking details, accept the Terms & Conditions, then submit or pay securely.</p>
        </div>
        <div className="space-y-4 p-5 text-[13px] sm:p-7 sm:text-sm">
          {error ? <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-red-800">{error}</div> : null}
          {message ? <div role="status" className="flex items-start gap-2 rounded-md border border-green-200 bg-green-50 p-4 text-green-900"><CheckCircle2 className="mt-0.5 size-4 shrink-0" />{message}</div> : null}
          {!data && !error ? <p role="status" className="flex items-center gap-2 py-8"><Loader2 className="size-5 animate-spin" />Loading your booking…</p> : null}
          {data && booking ? <>
            <Details title={data.tour.name}>
              <dl><Row label="Booking reference" value={booking.bookingReference} />
                <Row label="Departure" value={<span className="inline-flex items-center gap-2"><CalendarDays className="size-4 shrink-0" />{date(booking.pricingSnapshot?.departureDate)}</span>} />
                <Row label="Return" value={date(booking.pricingSnapshot?.returnDate)} />
                <Row label="Travellers" value={<span className="inline-flex items-center gap-2"><Users className="size-4 shrink-0" />{booking.adultCount} adult(s), {booking.childCount} child(ren)</span>} />
                <Row label="Payment option" value={booking.paymentOption === "full" ? "Full payment" : "Advance / deposit"} />
                <Row label="Payment status" value={paid ? "Payment received and verified" : "Pending payment"} />
              </dl>
            </Details>
            {travellers.map((traveller, index) => <Details key={index} title={`Traveller ${index + 1}`}>
              <dl className="grid gap-x-6 sm:grid-cols-2">
                <Row label="Title" value={traveller.title} /><Row label="First name" value={traveller.firstName} />
                <Row label="Last name" value={traveller.lastName} /><Row label="Gender" value={traveller.gender} />
                {"type" in traveller ? <Row label="Traveller type" value={traveller.type} /> : null}
                {"ageOnDeparture" in traveller && traveller.ageOnDeparture !== undefined ? <Row label="Age on departure" value={traveller.ageOnDeparture} /> : null}
                <Row label="Date of birth" value={traveller.dateOfBirth ? date(traveller.dateOfBirth) : undefined} />
                <Row label="Email" value={traveller.email} /><Row label="Country code" value={traveller.countryCode} />
                <Row label="Mobile number" value={traveller.mobileNumber} /><Row label="Address" value={traveller.address} />
                <Row label="PIN code" value={traveller.pincode} /><Row label="NRI" value={traveller.isNri ? "Yes" : "No"} />
                <Row label="PAN number" value={traveller.panNumber} />
                <Row label="Emergency contact" value={traveller.emergencyContactName || booking.emergencyContactName} />
                <Row label="Emergency mobile" value={traveller.emergencyContactMobileNumber || booking.emergencyContactMobileNumber} />
              </dl>
            </Details>)}
            <Details title="Accommodation">
              <p className="mb-2 font-semibold">{booking.pricingSnapshot?.accommodation?.optionTitle || "Accommodation as booked"}</p>
              {booking.pricingSnapshot?.accommodation?.rooms?.map(room => <div key={room.id} className="mb-3 rounded-md bg-[#fff8f1] p-3">
                <p className="font-semibold">{room.title}</p><p className="text-secondary/65">{room.bedSummary}</p>
                {room.allocations?.map((allocation, index) => <p key={index} className="mt-1 flex justify-between gap-3"><span>{allocation.label}</span><span>{money(allocation.price)}</span></p>)}
              </div>)}
              <dl>{Object.entries(booking.accommodationDetails).map(([key, count]) => count > 0 ? <Row key={key} label={key.replace(/([A-Z])/g, " $1")} value={count} /> : null)}</dl>
            </Details>
            {booking.hotelDetails?.length ? <Details title="Hotel details">{booking.hotelDetails.map((hotel, index) => <dl key={index} className="mb-3"><Row label="Destination" value={hotel.destination} /><Row label="Hotel / category" value={`${hotel.hotel} · ${hotel.category}`} /><Row label="Nights" value={hotel.nights} /></dl>)}</Details> : null}
            {booking.flightDetails?.length ? <Details title="Flight / train details">{booking.flightDetails.map((flight, index) => <dl key={index} className="mb-3"><Row label="Route" value={`${flight.from} → ${flight.to}`} /><Row label="Carrier" value={flight.airline} /><Row label="Date / time" value={flight.dateTime} /><Row label="Seats" value={flight.seats} /></dl>)}</Details> : null}
            <Details title="Pricing summary">
              <dl><Row label="Subtotal" value={money(booking.subtotal)} />
                {booking.invoiceDiscount?.amount ? <Row label="Discount" value={`− ${money(booking.invoiceDiscount.amount)}`} /> : null}
                <Row label={`GST (${booking.gstPercentage || 0}%)`} value={money(booking.gstAmount)} />
                <Row label="Package total" value={money(booking.packageTotal)} />
                <Row label={`TCS (${booking.tcsPercentage || 0}%)`} value={money(booking.tcsAmount)} />
              </dl>
              <AirfareDisclosure excluded={booking.airfareExcluded} amount={booking.airFlightCharges} includedInTotal={booking.airfareIncludedInTotal} addedAt={booking.airfareAddedAt} />
              <dl className="border-t border-border pt-2"><Row label="Grand total" value={<strong className="text-base text-brand-text">{money(booking.grandTotal)}</strong>} />
                <Row label="Deposit amount" value={money(booking.depositAmount)} /><Row label="Amount paid" value={money(booking.amountPaid)} />
                <Row label="Outstanding balance" value={money(booking.balanceAmount)} /><Row label="Balance due date" value={date(booking.balanceDueDate)} />
                <Row label="Pay now" value={paid ? "Payment already recorded" : money(booking.paymentOption === "full" ? booking.grandTotal : booking.depositAmount || booking.grandTotal)} />
              </dl>
            </Details>
            {booking.invoiceBilling?.companyName ? <Details title="Billing details"><dl><Row label="Company" value={booking.invoiceBilling.companyName} /><Row label="GSTIN" value={booking.invoiceBilling.gstin} /><Row label="Billing address" value={booking.invoiceBilling.billingAddress} /></dl></Details> : null}
            {data.review.confirmedAt ? <p className="rounded-md bg-green-50 p-3 text-green-900">Customer confirmation recorded on {date(data.review.confirmedAt)}. {paid ? "Payment verified." : "Payment remains pending."}</p> : null}
            <div className="rounded-[8px] border border-border p-4">
              <label className="flex cursor-pointer items-start gap-3 leading-relaxed">
                <input type="checkbox" checked={accepted} disabled={busy} onChange={event => setAccepted(event.target.checked)} className="mt-1 size-4 shrink-0 accent-[#d47220]" aria-describedby="review-terms-version" />
                <span>I confirm that the booking details are correct and I have read and agree to the <Link href={data.termsHref} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-text underline">Terms & Conditions</Link>.</span>
              </label>
              <p id="review-terms-version" className="ml-7 mt-2 text-xs text-secondary/55">Terms version: {data.review.termsVersion}. Any change to your booking requires fresh acceptance.</p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" disabled={!accepted || busy || Boolean(data.review.confirmedAt)} onClick={() => void act(false)}>{busy ? "Please wait…" : "Submit Booking"}</Button>
              <Button type="button" disabled={!accepted || busy || paid} onClick={() => setPaymentOpen(true)}><CreditCard className="size-4" />{busy ? "Please wait…" : paid ? "Payment Verified" : "Pay Now"}</Button>
            </div>
            <p className="text-xs leading-relaxed text-secondary/60">Submit Booking records your confirmation without taking payment. Pay Now opens our secure payment gateway. Please contact Ancient Trails if any detail needs correcting.</p>
            {bankAccounts.map(account => <Details key={account.id} title="Bank Transfer Details"><dl><Row label="Beneficiary" value={account.beneficiaryName} /><Row label="Account number" value={account.accountNumber} /><Row label="IFSC" value={account.ifsc} /><Row label="Bank" value={account.bankName} /><Row label="Transfer amount" value={money(account.amountRequested)} /></dl></Details>)}
            {paymentOpen ? <PaymentChoiceModal advanceAmount={booking.depositAmount || booking.grandTotal || 0} fullAmount={booking.grandTotal || 0} balanceAmount={Math.max(0, (booking.grandTotal || 0) - (booking.depositAmount || 0))} isBusy={busy} onClose={() => setPaymentOpen(false)} onPayAdvance={() => void act(true, "advance")} onPayFull={() => void act(true, "full")} onPayBankTransfer={option => void act(false, option, true)} onPayOffline={() => void act(false, undefined, false, true)} /> : null}
          </> : null}
        </div>
      </div>
    </main>
  </div>;
}
