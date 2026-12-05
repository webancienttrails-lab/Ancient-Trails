"use client";

import { createContext, useContext } from "react";

export const BookingInvoiceEditorContext = createContext<{
  values: Record<string, string>;
  editing: boolean;
  disabled: boolean;
  onChange: (field: string, value: string) => void;
}>({ values: {}, editing: false, disabled: false, onChange: () => {} });

export function BookingInvoiceText({ field, children }: { field: string; children: string | number }) {
  const editor = useContext(BookingInvoiceEditorContext);
  const calculated = /^(?:grandTotal$|value\.(?:Subtotal|Package_Total|Package_Subtotal|Discount|GST|CGST|SGST|IGST|TCS|Airfare|Air_|Additional_Airfare|Additional_Air_|Amount_Paid|Balance_Due|Refund_Due|Payment_Received|Booking_Total|Total_Received|Balance_Against)|item\.\d+\.(?:rate|amount|quantity)$)/.test(field);
  const original = (calculated && editor.editing ? String(children) : editor.values[field] ?? String(children)).replace(/\s*\(excluding\s+tcs\)/ig, "").replace(/\bexcluding\s+tcs\b/ig, "");
  const value = /^(?:label\.|heading\.|airfare\.|note\.|item\.\d+\.description$)/.test(field)
    ? original.replace(/\bairfare(?:\s*\/\s*trainfare)?\b/ig, "Flight / Train Charges")
      .replace(/\bair\s*\/\s*train\s+fare(?:\s+charges)?\b/ig, "Flight / Train Charges")
      .replace(/\bair\s*\/\s*(?:train|flight)(?:\s+(?:fare(?:\s+charges)?|details))?\b/ig, "Flight / Train Details")
    : original;
  if (!editor.editing || calculated || field === "invoiceNumber") return <span className="whitespace-pre-wrap">{value}</span>;
  return <textarea
    aria-label={field.replace(/[.:-]/g, " ")}
    value={value}
    disabled={editor.disabled}
    maxLength={4000}
    rows={Math.min(6, Math.max(1, value.split("\n").length))}
    onChange={(event) => editor.onChange(field, event.target.value)}
    className="min-h-7 w-full min-w-[40px] resize-y rounded border border-primary/30 bg-orange-50/40 px-1 py-0.5 text-inherit font-inherit outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 disabled:opacity-60"
  />;
}
