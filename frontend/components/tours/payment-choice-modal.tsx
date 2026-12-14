"use client";

import { useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BookingTermExplanation, BookingTermsLink } from "@/components/booking-term-help";
import { cn } from "@/lib/utils";

type BookingPaymentOption = "advance" | "full";
const formatCurrency = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);

export function PaymentChoiceModal({
  advanceAmount,
  balanceAmount,
  fullAmount,
  isBusy,
  onClose,
  onPayAdvance,
  onPayFull,
  onPayBankTransfer,
  onPayOffline,
}: {
  advanceAmount: number;
  balanceAmount: number;
  fullAmount: number;
  isBusy: boolean;
  onClose: () => void;
  onPayAdvance: () => void;
  onPayFull: () => void;
  onPayBankTransfer?: (option: "advance" | "full") => void;
  onPayOffline: () => void;
}) {
  const [step, setStep] = useState<"method" | "online" | "bank" | "offline">("method");
  const [previewPaymentOption, setPreviewPaymentOption] = useState<BookingPaymentOption>("full");

  const offlineConfirmedRef = useRef(false);
  const [offlineConfirmed, setOfflineConfirmed] = useState(false);
  const confirmationBusy = isBusy || offlineConfirmed;

  function confirmOfflinePayment() {
    if (isBusy || offlineConfirmedRef.current) return;
    offlineConfirmedRef.current = true;
    setOfflineConfirmed(true);
    onPayOffline();
  }

  return (
    <div
      aria-modal="true"
      aria-labelledby="payment-choice-title"
      className="fixed inset-0 z-[2147483647] grid place-items-center bg-secondary/45 px-4 py-6 backdrop-blur-[3px]"
      role="dialog"
    >
      <div data-lenis-prevent className="max-h-[calc(100dvh-3rem)] w-full max-w-[520px] overflow-y-auto rounded-[10px] border border-primary/20 bg-card shadow-[0_24px_80px_rgba(35,24,16,0.28)]">
        <div className="flex items-start justify-between gap-4 border-b border-border bg-[#fff8f1] px-5 py-4">
          <div>
            <h2 id="payment-choice-title" className="font-heading text-[24px] font-bold leading-tight text-secondary">
              {step === "method" ? "Choose Payment Method" : step === "offline" ? "Confirm Offline Payment" : step === "online" ? "Online Payment" : "Bank Transfer"}
            </h2>
            <p className="mt-1 font-sans text-[13px] font-medium leading-[1.45] text-secondary/68">
              {step === "method" ? "Select how you want to pay for this booking." : step === "offline" ? "Review your request before submitting." : "Choose full payment or advance payment."}
            </p>
            <BookingTermsLink />
          </div>
          <button
            type="button"
            aria-label="Close payment options"
            onClick={onClose}
            disabled={isBusy}
            className="grid size-8 shrink-0 place-items-center rounded-full border border-button-outline bg-white text-button-outline transition-colors hover:border-button-outline hover:bg-brand-button-dark hover:text-white"
          >
            <X className="size-4" strokeWidth={2} />
          </button>
        </div>

        {step === "method" ? (
          <div className="grid gap-3 p-5">
            <Button type="button" disabled={isBusy} onClick={() => setStep("online")} className="h-auto min-h-12 justify-start whitespace-normal rounded-[8px] px-4 py-3 text-left font-medium">
              Online Payment {"\u2014"} UPI / Card / Netbanking
            </Button>
            <Button type="button" disabled={isBusy || !onPayBankTransfer} onClick={() => setStep("bank")} variant="outline" className="h-auto min-h-12 justify-start whitespace-normal rounded-[8px] px-4 py-3 text-left font-medium">
              Bank Transfer {"\u2014"} NEFT / RTGS / IMPS
            </Button>
            <Button type="button" disabled={isBusy} onClick={() => setStep("offline")} variant="outline" className="h-auto min-h-12 justify-start whitespace-normal rounded-[8px] px-4 py-3 text-left font-medium">
              Offline Payment {"\u2014"} Cash / Cheque
            </Button>
            <BookingTermExplanation term="offline" />
          </div>
        ) : step === "offline" ? (
          <div className="space-y-4 p-5 font-sans">
            <p className="text-[16px] font-semibold leading-relaxed text-secondary">Reserve without paying online? Our team will contact you.</p>
            <p className="text-[13px] leading-relaxed text-secondary/68">No online payment will be taken. Your booking is confirmed only after our team verifies payment and availability.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Button type="button" variant="outline" disabled={confirmationBusy} onClick={onClose}>Cancel</Button>
              <Button type="button" disabled={confirmationBusy} onClick={confirmOfflinePayment}>
                {confirmationBusy ? "Submitting..." : "Confirm Offline Request"}
              </Button>
            </div>
          </div>
        ) : (
        <div className="p-5">
          <button type="button" disabled={isBusy} onClick={() => setStep("method")} className="mb-4 font-sans text-[13px] font-semibold text-button-outline hover:underline disabled:opacity-60">
            Back to payment methods
          </button>
          {step === "bank" ? (
            <p className="mb-4 font-sans text-[13px] leading-relaxed text-secondary/68">
              Generate bank details for this booking. Seats are confirmed only after verified payment and availability checks.
            </p>
          ) : null}
          <div
            className="grid gap-3 sm:grid-cols-2"
            onMouseLeave={() => setPreviewPaymentOption("full")}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setPreviewPaymentOption("full");
            }}
          >
          <button
            type="button"
            disabled={isBusy}
            onClick={() => step === "bank" ? onPayBankTransfer?.("full") : onPayFull()}
            onMouseEnter={() => setPreviewPaymentOption("full")}
            onFocus={() => setPreviewPaymentOption("full")}
            className={cn(
              "group/payment relative rounded-[8px] border-2 border-[var(--color-button-outline)] bg-white p-4 text-left text-button-outline transition-shadow active:bg-white disabled:pointer-events-none disabled:opacity-60",
              previewPaymentOption === "full" && "border-[#2faa5d] shadow-[0_0_0_3px_rgba(47,170,93,0.14)]"
            )}
          >
            <span aria-hidden="true" className={cn("absolute right-2.5 top-2.5 grid size-6 place-items-center rounded-full bg-[#2faa5d] text-white shadow-[0_6px_14px_rgba(47,170,93,0.28)] transition-opacity", previewPaymentOption !== "full" && "opacity-0")}>
              <Check className="size-3.5" strokeWidth={2.4} />
            </span>
            <span className="font-sans text-[13px] font-semibold uppercase leading-none text-brand-text">
              Pay Full
            </span>
            <strong className="mt-3 block font-sans text-[25px] leading-none">
              {formatCurrency(fullAmount)}
            </strong>
            <span className="mt-3 block font-sans text-[12px] font-medium leading-[1.45] text-secondary/68">
              Complete the total payment now.
            </span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => step === "bank" ? onPayBankTransfer?.("advance") : onPayAdvance()}
            onMouseEnter={() => setPreviewPaymentOption("advance")}
            onFocus={() => setPreviewPaymentOption("advance")}
            className={cn(
              "group/payment relative rounded-[8px] border-2 border-[var(--color-button-outline)] bg-white p-4 text-left text-button-outline transition-shadow active:bg-white disabled:pointer-events-none disabled:opacity-60",
              previewPaymentOption === "advance" && "border-[#2faa5d] shadow-[0_0_0_3px_rgba(47,170,93,0.14)]"
            )}
          >
            <span aria-hidden="true" className={cn("absolute right-2.5 top-2.5 grid size-6 place-items-center rounded-full bg-[#2faa5d] text-white shadow-[0_6px_14px_rgba(47,170,93,0.28)] transition-opacity", previewPaymentOption !== "advance" && "opacity-0")}>
              <Check className="size-3.5" strokeWidth={2.4} />
            </span>
            <span className="font-sans text-[13px] font-semibold uppercase leading-none text-brand-text">
              Pay Advance
            </span>
            <strong className="mt-3 block font-sans text-[25px] leading-none">
              {formatCurrency(advanceAmount)}
            </strong>
            <span className="mt-3 block font-sans text-[12px] font-medium leading-[1.45] text-secondary/68">
              <BookingTermExplanation term="advance" className="mt-0" />
              <span className="mt-1 block">Remaining balance: {formatCurrency(balanceAmount)}.</span>
            </span>
          </button>
          </div>
        </div>
        )}
      </div>
    </div>
  );
}

