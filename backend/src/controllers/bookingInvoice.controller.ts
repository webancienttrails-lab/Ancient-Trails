import type { Request, Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { Booking } from "../models/booking.model";
import { HttpError } from "../utils/httpError";
import { formatBooking, withBookingCollectionLock, assertNoOpenAirfareCollection } from "./booking.controller";
import { BookingPaymentSession } from "../models/bookingPaymentSession.model";
import { getSavedBookingTaxSettings } from "../services/booking/booking-tax-settings";
import { calculateInvoiceDiscountTotals } from "../services/booking/booking.pricing";
import { calculateDeposit } from "../services/booking/booking.deposit";
import type { BookingDocument, IBooking } from "../models/booking.model";
import { getBookingInvoiceNumber } from "../services/booking/invoice-number.service";

const states: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand",
  "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim",
  "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya",
  "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh",
  "24": "Gujarat", "25": "Daman and Diu", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra",
  "28": "Andhra Pradesh", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu",
  "34": "Puducherry", "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh", "97": "Other Territory",
};

export function isValidGstin(value: string) {
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value) || !states[value.slice(0, 2)]) return false;
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let factor = 2, sum = 0;
  for (let index = 13; index >= 0; index--) {
    const digit = alphabet.indexOf(value[index]) * factor;
    sum += Math.floor(digit / 36) + digit % 36;
    factor = factor === 2 ? 1 : 2;
  }
  return alphabet[(36 - sum % 36) % 36] === value[14];
}

const billingSchema = z.object({
  companyName: z.string().trim().max(200).default(""), gstin: z.string().trim().toUpperCase().max(15).default(""),
  billingAddress: z.string().trim().max(1000).default(""), state: z.string().trim().max(100).default(""),
  stateCode: z.string().trim().regex(/^(?:[0-9]{2})?$/).default(""),
}).strict();

export function normalizeInvoiceBilling(billing: z.infer<typeof billingSchema>): IBooking["invoiceBilling"] {
  if (!Object.values(billing).some(Boolean)) return undefined;
  if (billing.gstin && !isValidGstin(billing.gstin)) throw new HttpError(400, "Enter a valid GSTIN, including its check digit");
  if (billing.gstin && (!billing.companyName || !billing.billingAddress)) throw new HttpError(400, "Company name and billing address are required when GSTIN is provided");
  let code = billing.stateCode || billing.gstin.slice(0, 2);
  if (!code && billing.state) code = Object.keys(states).find(key => states[key].toLowerCase() === billing.state.toLowerCase()) || "";
  if ((code && !states[code]) || (billing.state && !code)) throw new HttpError(400, "Enter a valid billing state and state code");
  if (billing.gstin && code !== billing.gstin.slice(0, 2)) throw new HttpError(400, "State code must match the first two digits of GSTIN");
  if (billing.state && code && states[code].toLowerCase() !== billing.state.toLowerCase()) throw new HttpError(400, "Billing state and state code do not match");
  if (code && !billing.billingAddress) throw new HttpError(400, "Enter the billing address for the selected place of supply");
  // The existing supplier GST registration on Ancient Trails invoices is Maharashtra (27).
  const placeCode = code || "27";
  return { ...billing, state: code ? states[code] : "", stateCode: code,
    placeOfSupply: `${states[placeCode]} (${placeCode})`, gstTreatment: placeCode === "27" ? "intra_state" : "inter_state" };
}

export const bookingInvoicePayloadSchema = z.object({
  invoiceOverrides: z.record(
    z.string().regex(/^[a-zA-Z0-9_.:-]{1,160}$/),
    z.string().max(4000)
  ).refine((fields) => Object.keys(fields).length <= 200 && Object.values(fields).join("").length <= 64000, "Invoice edits are too large"),
  discount: z.object({ type: z.enum(["fixed", "percentage"]), value: z.number().finite().min(0).max(1_000_000_000) }).strict().optional(),
  billing: billingSchema.optional(),
}).strict();

export function prepareInvoiceChanges(booking: BookingDocument, payload: z.infer<typeof bookingInvoicePayloadSchema>) {
  const discount = payload.discount || booking.invoiceDiscount || { type: "fixed" as const, value: 0 };
  const originalSubtotal = booking.invoiceDiscount?.originalSubtotal ?? booking.subtotal ?? booking.pricingSnapshot?.subtotal ?? 0;
  const taxes = getSavedBookingTaxSettings(booking);
  let amounts;
  try {
    amounts = calculateInvoiceDiscountTotals({ originalSubtotal, type: discount.type, value: discount.value,
      gstPercentage: booking.gstPercentage ?? taxes.cgstPercentage + taxes.sgstPercentage,
      tcsApplicable: Boolean(booking.tcsApplicable), tcsPercentage: taxes.tcsPercentage,
      tcsExemptionVerified: booking.tcsExemptionVerified, airFlightCharges: booking.airFlightCharges,
      airfareIncludedInTotal: booking.airfareIncludedInTotal, amountPaid: booking.amountPaid });
  } catch (error) { throw new HttpError(400, error instanceof Error ? error.message : "Invalid invoice discount"); }
  const pricingChanged = Boolean(payload.discount &&
    (discount.value !== (booking.invoiceDiscount?.value || 0) || discount.type !== (booking.invoiceDiscount?.type || "fixed")));
  const invoiceBilling = payload.billing ? normalizeInvoiceBilling(payload.billing) : booking.invoiceBilling;
  const invoiceDiscount = booking.invoiceDiscount || discount.value > 0 ? { type: discount.type, value: discount.value, amount: amounts.discountAmount, originalSubtotal } : undefined;
  const invoiceOverrides = { ...payload.invoiceOverrides };
  const invoiceNumber = getBookingInvoiceNumber(booking);
  if (invoiceOverrides.invoiceNumber !== undefined && invoiceOverrides.invoiceNumber !== invoiceNumber) throw new HttpError(400, "Issued invoice numbers cannot be changed");
  invoiceOverrides.invoiceNumber = invoiceNumber;
  if (payload.discount !== undefined || payload.billing !== undefined || invoiceDiscount) {
    for (const field of Object.keys(invoiceOverrides)) {
      if (/^(?:grandTotal$|value\.(?:Subtotal|Package_Total|Package_Subtotal|Discount|GST|CGST|SGST|IGST|TCS|Airfare|Air_|Additional_Airfare|Additional_Air_|Amount_Paid|Balance_Due|Refund_Due|Payment_Received|Booking_Total|Total_Received|Balance_Against)|item\.\d+\.(?:amount|rate|quantity)$)/.test(field)) delete invoiceOverrides[field];
    }
  }
  return { amounts, pricingChanged, invoiceBilling, invoiceDiscount, invoiceOverrides };
}

export async function previewBookingInvoice(request: Request, response: Response): Promise<void> {
  if (!mongoose.isValidObjectId(request.params.id)) throw new HttpError(400, "Invalid booking ID");
  const parsed = bookingInvoicePayloadSchema.safeParse(request.body);
  if (!parsed.success) throw new HttpError(400, "Invalid invoice fields", parsed.error.flatten());
  const booking = await Booking.findOne({ _id: request.params.id, archivedAt: null });
  if (!booking) throw new HttpError(404, "Booking not found");
  const changes = prepareInvoiceChanges(booking, parsed.data);
  response.json({ success: true, message: "Invoice preview calculated", data: { booking: {
    ...formatBooking(booking), ...(changes.pricingChanged ? changes.amounts : {}),
    invoiceOverrides: changes.invoiceOverrides, invoiceDiscount: changes.invoiceDiscount, invoiceBilling: changes.invoiceBilling,
  } } });
}

export async function updateBookingInvoice(request: Request, response: Response): Promise<void> {
  if (!mongoose.isValidObjectId(request.params.id)) throw new HttpError(400, "Invalid booking ID");
  const parsed = bookingInvoicePayloadSchema.safeParse(request.body);
  if (!parsed.success) throw new HttpError(400, "Invalid invoice fields", parsed.error.flatten());
  const payload = parsed.data;
  if (payload.discount !== undefined || payload.billing !== undefined) {
    await withBookingCollectionLock(request, async () => {
      const booking = await Booking.findOne({ _id: request.params.id, archivedAt: null });
      if (!booking) throw new HttpError(404, "Booking not found");
      if (["cancelled", "expired"].includes(booking.bookingStatus || "")) throw new HttpError(409, "Cancelled or expired bookings cannot be repriced");
      const changes = prepareInvoiceChanges(booking, payload);
      const previousTotal = booking.grandTotal || 0;
      if (changes.pricingChanged) {
        await assertNoOpenAirfareCollection(booking, "invoice pricing");
        if (await BookingPaymentSession.exists({ bookingId: booking._id, status: "pending" })) throw new HttpError(409, "Complete or cancel the active payment before changing invoice pricing");
        const { discountAmount: _discount, refundDue: _refundDue, ...amounts } = changes.amounts;
        Object.assign(booking, amounts);
        if (booking.pricingSnapshot) {
          Object.assign(booking.pricingSnapshot, { subtotal: amounts.subtotal, gstAmount: amounts.gstAmount, packageTotal: amounts.packageTotal, tcsAmount: amounts.tcsAmount, grandTotal: amounts.packageTotal + amounts.tcsAmount });
          booking.depositAmount = calculateDeposit({ ...booking.pricingSnapshot, totalTravellers: booking.totalGuest });
          booking.pricingSnapshot.depositAmount = booking.depositAmount;
          booking.pricingSnapshot.balanceAmount = Math.max(0, booking.pricingSnapshot.grandTotal - booking.depositAmount);
          booking.markModified("pricingSnapshot");
        } else booking.depositAmount = Math.min(booking.depositAmount || 0, amounts.grandTotal);
        booking.paymentLifecyclePending = true;
      }
      booking.invoiceOverrides = changes.invoiceOverrides;
      booking.invoiceDiscount = changes.invoiceDiscount;
      booking.invoiceBilling = changes.invoiceBilling;
      booking.invoiceHistory = [...(booking.invoiceHistory || []), { changedAt: new Date(), discountAmount: changes.amounts.discountAmount, previousTotal, total: booking.grandTotal || 0, billingGstin: changes.invoiceBilling?.gstin || "" }];
      await booking.save();
      response.json({ success: true, message: "Invoice and booking balance saved", data: { invoiceOverrides: booking.invoiceOverrides || {}, booking: formatBooking(booking) } });
    });
    return;
  }
  const existing = await Booking.findOne({ _id: request.params.id, archivedAt: null });
  if (!existing) throw new HttpError(404, "Booking not found");
  const invoiceNumber = getBookingInvoiceNumber(existing);
  if (payload.invoiceOverrides.invoiceNumber !== undefined && payload.invoiceOverrides.invoiceNumber !== invoiceNumber) throw new HttpError(400, "Issued invoice numbers cannot be changed");
  const booking = await Booking.findOneAndUpdate(
    { _id: request.params.id, archivedAt: null },
    { $set: { invoiceOverrides: { ...payload.invoiceOverrides, invoiceNumber } } },
    { returnDocument: "after", runValidators: true }
  );
  if (!booking) throw new HttpError(404, "Booking not found");
  response.json({ success: true, message: "Invoice saved", data: { invoiceOverrides: booking.invoiceOverrides || {} } });
}
