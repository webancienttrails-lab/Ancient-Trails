import type { AccommodationOption } from "../accommodation/accommodation.types";
import type { BookingTaxSettings } from "./booking-tax-settings";

export function calculateBookingTotals({
  accommodationOption,
  gstPercentage = 0,
  tcsApplicable = false,
  tcsExemptionVerified = false,
  taxRates,
}: {
  accommodationOption: AccommodationOption;
  gstPercentage?: number;
  tcsApplicable?: boolean;
  tcsExemptionVerified?: boolean;
  taxRates?: BookingTaxSettings;
}) {
  if (taxRates) gstPercentage = Math.round((taxRates.sgstPercentage + taxRates.cgstPercentage) * 100) / 100;
  const subtotal = accommodationOption.total;
  const gstAmount = Math.round((subtotal * gstPercentage) / 100);
  const packageTotal = subtotal + gstAmount;
  const tcsPercentage = tcsApplicable && !tcsExemptionVerified ? taxRates?.tcsPercentage ?? 2 : 0;
  const tcsAmount = Math.round(packageTotal * tcsPercentage / 100);
  const grandTotal = packageTotal + tcsAmount;

  return {
    tourPrice: accommodationOption.total,
    taxRates: taxRates ? { ...taxRates } : { sgstPercentage: gstPercentage / 2, cgstPercentage: gstPercentage / 2, tcsPercentage: 2 },
    subtotal,
    gstPercentage,
    gstAmount,
    packageTotal,
    tcsApplicable,
    tcsPercentage,
    tcsAmount,
    tcsExemptionVerified,
    grandTotal,
  };
}

// Keep invoice discounts on the same whole-rupee basis as booking checkout.
export function calculateInvoiceDiscountTotals({ originalSubtotal, type, value, gstPercentage, tcsApplicable, tcsPercentage, tcsExemptionVerified = false, airFlightCharges = 0, airfareIncludedInTotal = false, amountPaid = 0 }: {
  originalSubtotal: number; type: "fixed" | "percentage"; value: number; gstPercentage: number;
  tcsApplicable: boolean; tcsPercentage: number; tcsExemptionVerified?: boolean;
  airFlightCharges?: number; airfareIncludedInTotal?: boolean; amountPaid?: number;
}) {
  if (![originalSubtotal, value, gstPercentage, tcsPercentage, airFlightCharges, amountPaid].every(Number.isFinite) ||
      Math.min(originalSubtotal, value, gstPercentage, tcsPercentage, airFlightCharges, amountPaid) < 0 ||
      (type === "percentage" && value > 100) || (type === "fixed" && value > originalSubtotal)) {
    throw new Error("Discount must be between zero and the package subtotal; percentage discounts cannot exceed 100%");
  }
  const discountAmount = Math.round(type === "percentage" ? originalSubtotal * value / 100 : value);
  const subtotal = Math.max(0, originalSubtotal - discountAmount);
  const gstAmount = Math.round(subtotal * gstPercentage / 100);
  const packageTotal = subtotal + gstAmount;
  const tcsAmount = tcsApplicable && !tcsExemptionVerified ? Math.round(packageTotal * tcsPercentage / 100) : 0;
  const grandTotal = packageTotal + tcsAmount + (airfareIncludedInTotal ? 0 : airFlightCharges);
  if (!Number.isSafeInteger(grandTotal) || grandTotal > 1_000_000_000) throw new Error("Invoice total is too large");
  return { discountAmount, subtotal, gstAmount, packageTotal, tcsAmount, grandTotal,
    balanceAmount: Math.max(0, grandTotal - amountPaid), refundDue: Math.max(0, amountPaid - grandTotal) };
}

export function adjustBookingTcs({ packageTotal, grandTotal, tcsAmount, amountPaid, verified, tcsPercentage = 2 }: {
  packageTotal: number; grandTotal: number; tcsAmount: number; amountPaid: number; verified: boolean; tcsPercentage?: number;
}) {
  const nextTcs = verified ? 0 : Math.round(packageTotal * tcsPercentage / 100);
  const nextTotal = grandTotal - tcsAmount + nextTcs;
  return { tcsAmount: nextTcs, grandTotal: nextTotal,
    balanceAmount: Math.max(0, nextTotal - amountPaid), refundDue: Math.max(0, amountPaid - nextTotal) };
}
