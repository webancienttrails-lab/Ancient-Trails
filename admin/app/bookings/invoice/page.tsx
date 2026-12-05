"use client";
import { SiteLogo } from "@/components/site-logo";
import { BookingInvoiceEditorContext, BookingInvoiceText as InvoiceText } from "@/components/booking-invoice-field";
import { useToast } from "@/components/ui/toast";
import { formatBookingPaymentMethod } from "@/lib/bookings";

import { AirfareDisclosure } from "@/components/airfare-disclosure";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Download,
  Pencil,
  Save,
  X,
} from "lucide-react";

import { AdminDashboardShell } from "@/components/admin-dashboard/admin-dashboard-shell";
import { Button } from "@/components/ui/button";
import {
  listAdminBookings,
  updateAdminBookingInvoice,
  previewAdminBookingInvoice,
  listAdminBookingReceipts,
  type AdminBookingReceipt,
  type AdminBooking,
  type BookingAccommodationOption,
  type BookingGuestDetails,
} from "@/lib/bookings";
import { listAdminDestinations, type AdminDestination } from "@/lib/destinations";
import {
  createAdminTourApi,
  type AdminTour,
  type AdminTourDeparture,
} from "@/lib/tours";
import { getAdminSiteSettings, type SiteContactSettings } from "@/lib/site-settings";
import { cn } from "@/lib/utils";

type InvoiceLineItem = {
  amount: number;
  description: string;
  quantity: number;
  rate: number;
};

const invoiceDateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const invoiceLayoutStyles = `
  .admin-invoice-sheet .admin-invoice-items-table th,
  .admin-invoice-sheet .admin-invoice-items-table td {
    height: auto;
    padding: 10px 12px;
    font-size: 11px;
    overflow-wrap: anywhere;
  }
  .admin-invoice-sheet .admin-invoice-items-table th:first-child { width: 46%; }
  .admin-invoice-sheet.admin-invoice-exporting { padding: 6mm !important; }
`;
const invoiceExportStyles = `
  ${invoiceLayoutStyles}
  .admin-invoice-sheet,
  .admin-invoice-sheet * {
    border-color: #e8ded6 !important;
    box-shadow: none !important;
    color: #18314f !important;
    outline-color: transparent !important;
    text-shadow: none !important;
  }

  .admin-invoice-sheet {
    background: #ffffff !important;
  }

  .admin-invoice-sheet .text-primary,
  .admin-invoice-sheet [class*="text-primary"] {
    color: #d47220 !important;
  }

  .admin-invoice-sheet .text-slate-950,
  .admin-invoice-sheet [class*="text-slate-950"],
  .admin-invoice-sheet .text-slate-900,
  .admin-invoice-sheet [class*="text-slate-900"] {
    color: #0f172a !important;
  }

  .admin-invoice-sheet .text-slate-700,
  .admin-invoice-sheet [class*="text-slate-700"] {
    color: #334155 !important;
  }

  .admin-invoice-sheet .text-emerald-800,
  .admin-invoice-sheet [class*="text-emerald-800"] {
    color: #166534 !important;
  }

  .admin-invoice-sheet .bg-white,
  .admin-invoice-sheet [class*="bg-white"] {
    background-color: #ffffff !important;
  }

  /* html2canvas 1.x cannot parse Tailwind's OKLCH slate background. */
  .admin-invoice-sheet .bg-slate-100 {
    background-color: #f1f5f9 !important;
  }

  .admin-invoice-sheet [class*="bg-primary/5"] {
    background-color: #fdf5ed !important;
  }

  .admin-invoice-sheet [class*="bg-primary/8"],
  .admin-invoice-sheet [class*="bg-primary/10"] {
    background-color: #fbeee2 !important;
  }

  .admin-invoice-sheet .bg-emerald-100,
  .admin-invoice-sheet [class*="bg-emerald-100"] {
    background-color: #dcfce7 !important;
  }
`;

function toMoney(value: number | null | undefined): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.round(Number(value)));
}

function formatCurrency(value: number, currency = "INR", preserveCents = false): string {
  const formatted = new Intl.NumberFormat("en-IN", {
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: preserveCents ? 2 : 0,
    style: "currency",
  }).format(preserveCents && Number.isFinite(value) ? Math.max(0, value) : toMoney(value));

  return formatted.replace(/^₹/, "₹ ");
}

function formatDate(value?: string | null): string {
  if (!value) {
    return "-";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "-";
  }

  return invoiceDateFormatter.format(date).replace(",", "");
}

function formatDateTime(value?: string | null): string {
  if (!value) {
    return "-";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "-";
  }

  return `${formatDate(value)}, ${date.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

function getGuestName(guest?: BookingGuestDetails): string {
  if (!guest) {
    return "-";
  }

  return [guest.title, guest.firstName, guest.lastName]
    .map((value) => value?.trim())
    .filter(Boolean)
    .join(" ") || "-";
}

function getBookingTotalAmount(booking: AdminBooking): number {
  const grandTotal = toMoney(booking.grandTotal);

  if (grandTotal > 0) {
    return grandTotal;
  }

  return toMoney(booking.subtotal) + toMoney(booking.gstAmount);
}

function getBookingPaidAmount(booking: AdminBooking): number {
  const totalAmount = getBookingTotalAmount(booking);
  const amountPaid = toMoney(booking.amountPaid);

  if (booking.paymentStatus !== "paid") {
    return amountPaid;
  }

  if (amountPaid > 0) {
    return amountPaid;
  }

  if (Number.isFinite(booking.balanceAmount) && totalAmount > 0) {
    return Math.max(0, totalAmount - toMoney(booking.balanceAmount));
  }

  if (booking.paymentOption === "full" && totalAmount > 0) {
    return totalAmount;
  }

  if (booking.paymentStatus === "paid") {
    return getBookingTotalAmount(booking);
  }
  return 0;
}

function getBookingDueAmount(booking: AdminBooking): number {
  const totalAmount = getBookingTotalAmount(booking);
  const paidAmount = getBookingPaidAmount(booking);

  if (booking.paymentStatus !== "paid") {
    return totalAmount;
  }

  if (booking.paymentOption === "full" && totalAmount > 0 && paidAmount >= totalAmount) {
    return 0;
  }

  if (totalAmount > 0 && paidAmount >= totalAmount) {
    return 0;
  }

  if (totalAmount > 0 && paidAmount > 0) {
    return Math.max(0, totalAmount - paidAmount);
  }

  if (Number.isFinite(booking.balanceAmount)) {
    return toMoney(booking.balanceAmount);
  }

  return Math.max(0, totalAmount - paidAmount);
}

function isFullyPaidBooking(booking: AdminBooking): boolean {
  return (getBookingTotalAmount(booking) > 0 || (booking.invoiceDiscount?.originalSubtotal || 0) > 0) && !["draft", "expired"].includes(booking.bookingStatus || "");
}

function getInvoiceNumber(booking: AdminBooking): string {
  if (booking.invoiceNumber) return booking.invoiceNumber;
  const sourceDate = booking.paymentCapturedAt || booking.updatedAt || booking.createdAt;
  const year = new Date(sourceDate).getFullYear();
  const safeYear = Number.isFinite(year) ? year : new Date().getFullYear();
  const idValue = parseInt(booking.id.replace(/\D/g, "").slice(-5), 10);
  const fallbackValue = parseInt(booking.id.slice(-5), 16);
  const sequence = Number.isFinite(idValue)
    ? idValue
    : Number.isFinite(fallbackValue)
      ? fallbackValue
      : 1;

  return `AT-${safeYear}-${String(sequence % 10000).padStart(4, "0")}`;
}

function getDestinationLabel(
  booking: AdminBooking,
  tour: AdminTour | undefined,
  departure: AdminTourDeparture | undefined,
  destinations: AdminDestination[]
): string {
  const destinationIds = [
    departure?.destinationId,
    tour?.destinationId,
    ...(tour?.destinationIds || []),
  ].filter(Boolean);

  const destination = destinations.find((item) =>
    destinationIds.includes(item.destinationId)
  );

  if (!destination) {
    return tour?.tourName || booking.tourId;
  }

  return [destination.city || destination.destinationName, destination.state || destination.countryRegion]
    .map((value) => value.trim())
    .filter(Boolean)
    .filter((value, index, values) => values.indexOf(value) === index)
    .join(", ");
}

function numberWord(value: number): string {
  const words = ["Zero", "One", "Two", "Three", "Four", "Five", "Six"];

  return words[value] || String(value);
}

function titleCase(value: string): string {
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\w\S*/g, (word) => `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`);
}

function summarizeAccommodation(booking: AdminBooking): string {
  const rooms = booking.pricingSnapshot?.accommodation?.rooms || [];

  if (rooms.length > 0) {
    const firstRoomType = rooms[0]?.roomType || "room";
    const sameRoomType = rooms.every((room) => room.roomType === firstRoomType);

    if (sameRoomType) {
      return `${numberWord(rooms.length)} ${titleCase(firstRoomType)} Room${
        rooms.length === 1 ? "" : "s"
      }`;
    }

    return `${numberWord(rooms.length)} Rooms`;
  }

  const accommodation = booking.accommodationDetails;
  const roomCount =
    accommodation.singleOccupancyOneRoom +
    accommodation.singleOccupancyTwoRooms +
    accommodation.doubleOccupancy +
    accommodation.twinOccupancy +
    accommodation.tripleOccupancy;

  return roomCount > 0
    ? `${numberWord(roomCount)} Room${roomCount === 1 ? "" : "s"}`
    : booking.pricingSnapshot?.accommodation?.optionTitle || "Accommodation";
}

function getRoomAmount(room: BookingAccommodationOption["rooms"][number]): number {
  return room.allocations.reduce((total, allocation) => total + toMoney(allocation.price), 0);
}

function createLineItems(booking: AdminBooking): InvoiceLineItem[] {
  const rooms = booking.pricingSnapshot?.accommodation?.rooms || [];
  const airFlightCharges = toMoney(booking.airFlightCharges);

  if (rooms.length > 0) {
    const roomItems = rooms.map((room, index) => {
      const amount = getRoomAmount(room);

      return {
        amount,
        description: `Accommodation - ${room.title || `Room ${index + 1}`}`,
        quantity: 1,
        rate: amount,
      };
    });

    return airFlightCharges > 0 && !booking.airfareIncludedInTotal
      ? [
          ...roomItems,
          {
            amount: airFlightCharges,
            description: "Flight / Train Charges",
            quantity: 1,
            rate: airFlightCharges,
          },
        ]
      : roomItems;
  }

  const subtotal = toMoney(booking.invoiceDiscount?.originalSubtotal ?? booking.subtotal);

  const items = [
    {
      amount: subtotal,
      description: booking.pricingSnapshot?.accommodation?.optionTitle || "Tour Package",
      quantity: booking.totalGuest,
      rate: booking.totalGuest > 0 ? Math.round(subtotal / booking.totalGuest) : subtotal,
    },
  ];

  return airFlightCharges > 0 && !booking.airfareIncludedInTotal
    ? [
        ...items,
        {
          amount: airFlightCharges,
          description: "Flight / Train Charges",
          quantity: 1,
          rate: airFlightCharges,
        },
      ]
    : items;
}

function getTravellerLabel(booking: AdminBooking): string {
  const parts = [
    booking.adultCount
      ? `${booking.adultCount} Adult${booking.adultCount === 1 ? "" : "s"}`
      : "",
    booking.childCount
      ? `${booking.childCount} Child${booking.childCount === 1 ? "" : "ren"}`
      : "",
  ].filter(Boolean);

  return parts.join(", ") || `${booking.totalGuest} Guest${booking.totalGuest === 1 ? "" : "s"}`;
}

function getPaymentMethodLabel(booking: AdminBooking): string {
  return "Paid via " + formatBookingPaymentMethod(booking);
}

function InvoiceSection({ children, className, title }: {
  children: React.ReactNode; className?: string; title: string;
}) {
  return <section className={cn("rounded-[8px] border border-border bg-white p-4", className)}>
    <h2 className="mb-3 text-[11px] font-bold uppercase tracking-wide text-slate-900"><InvoiceText field={`heading.${title.replace(/[^a-zA-Z0-9]/g, "_")}`}>{title}</InvoiceText></h2>
    {children}
  </section>;
}

function InvoiceField({ label, value }: { label: string; value: React.ReactNode }) {
  const field = label.replace(/[^a-zA-Z0-9]/g, "_");
  return <div className="flex items-start justify-between gap-4 border-b border-dashed border-border py-2 last:border-0">
    <span className="min-w-0 text-slate-500"><InvoiceText field={`label.${field}`}>{label}</InvoiceText></span>
    <span className="min-w-0 text-right font-semibold text-slate-900">{typeof value === "string" || typeof value === "number" ? <InvoiceText field={`value.${field}`}>{value}</InvoiceText> : value}</span>
  </div>;
}

function InvoiceSheet({ booking, departure, destinationLabel, invoiceRef, tour, contact, receipt }: {
  booking: AdminBooking; departure?: AdminTourDeparture; destinationLabel: string;
  invoiceRef?: React.Ref<HTMLElement>; tour?: AdminTour; contact?: SiteContactSettings;
  receipt?: AdminBookingReceipt;
}) {
  const primaryGuest = booking.guestDetails[0];
  const rooms = booking.pricingSnapshot?.accommodation?.rooms || [];
  const lineItems = receipt ? [{ description: receipt.description, quantity: 1, rate: receipt.amount, amount: receipt.amount }] : createLineItems(booking);
  const currency = receipt?.currency || booking.paymentCurrency || "INR";
  const subtotal = toMoney(booking.subtotal);
  const gstPercentage = Number.isFinite(booking.gstPercentage) ? Number(booking.gstPercentage) : 0;
  const gstAmount = toMoney(booking.gstAmount);
  const airFlightCharges = toMoney(booking.airFlightCharges);
  const grandTotal = getBookingTotalAmount(booking);
  const amountPaid = getBookingPaidAmount(booking);
  const balanceDue = getBookingDueAmount(booking);
  const departureDate = booking.pricingSnapshot?.departureDate || departure?.departureDate;
  const returnDate = booking.pricingSnapshot?.returnDate || departure?.returnDate;
  const phone = [...new Set([contact?.primaryCalling, contact?.secondaryCalling, contact?.landline].filter(Boolean))].join(" | ");
  return <article ref={invoiceRef} className="admin-invoice-sheet mx-auto w-full max-w-[900px] bg-white p-6 text-[11px] leading-relaxed text-slate-700 shadow-sm print:shadow-none">
    <style>{invoiceLayoutStyles}</style>
    <header className="flex items-start justify-between gap-6 border-b border-border pb-3">
      <div className="min-w-0">
        <SiteLogo data-pdf-logo alt="Ancient Trails" width={240} height={110} priority className="h-auto w-[240px] object-contain" />
      </div>
      <div className="min-w-[220px] text-right">
        <span className="inline-block text-[20px] font-bold uppercase text-primary"><InvoiceText field="documentTitle">{receipt ? "Payment Receipt" : "Invoice"}</InvoiceText></span>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-[10px]">
          <dt className="text-slate-500"><InvoiceText field="label.invoiceNumber">{receipt ? "Receipt No" : "Invoice No"}</InvoiceText></dt><dd className="font-bold text-slate-900"><InvoiceText field="invoiceNumber">{receipt ? receipt.receiptNumber : getInvoiceNumber(booking)}</InvoiceText></dd>
          <dt className="text-slate-500"><InvoiceText field="label.invoiceDate">{receipt ? "Payment Date" : "Invoice Date"}</InvoiceText></dt><dd className="font-semibold"><InvoiceText field="invoiceDate">{receipt ? receipt.paidAt ? formatDate(receipt.paidAt) : "Not recorded" : formatDate(booking.paymentCapturedAt || booking.createdAt)}</InvoiceText></dd>
          <dt className="text-slate-500"><InvoiceText field="label.bookingReference">Booking ID</InvoiceText></dt><dd className="font-semibold"><InvoiceText field="bookingReference">{booking.bookingReference || booking.id}</InvoiceText></dd>
        </dl>
      </div>
    </header>
    <div className="mt-3 grid grid-cols-2 gap-3">
      <InvoiceSection title="Ancient Trails">
        <div className="space-y-1 break-words">
          <p className="whitespace-pre-line"><InvoiceText field="company.address">{contact?.officeAddress || ""}</InvoiceText></p>
          <p><InvoiceText field="company.email">{contact?.emailId ? `Email: ${contact.emailId}` : ""}</InvoiceText></p>
          <p><InvoiceText field="company.phone">{phone ? `Phone: ${phone}` : ""}</InvoiceText></p>
          <p><InvoiceText field="company.whatsapp">{contact?.whatsapp ? `WhatsApp: ${contact.whatsapp}` : ""}</InvoiceText></p>
          <p><InvoiceText field="company.gstin">GSTIN: 27ABPFA1944D1ZI</InvoiceText></p>
        </div>
      </InvoiceSection>
      <InvoiceSection title="Bill To">
        <p className="font-bold text-slate-950"><InvoiceText field="customer.name">{getGuestName(primaryGuest)}</InvoiceText></p>
        <div className="mt-1 space-y-1 break-words">
          <p><InvoiceText field="customer.email">{`Email: ${primaryGuest?.email || "-"}`}</InvoiceText></p>
          <p><InvoiceText field="customer.phone">{`Phone: ${primaryGuest ? primaryGuest.countryCode + " " + primaryGuest.mobileNumber : "-"}`}</InvoiceText></p>
          {!booking.invoiceBilling?.billingAddress ? <p className="whitespace-pre-line"><InvoiceText field="customer.address">{primaryGuest?.address || "-"}</InvoiceText></p> : null}
          {booking.invoiceBilling?.companyName ? <p className="font-semibold">{booking.invoiceBilling.companyName}</p> : null}
          {booking.invoiceBilling?.gstin ? <p>GSTIN: {booking.invoiceBilling.gstin}</p> : null}
          {booking.invoiceBilling?.billingAddress ? <p className="whitespace-pre-line">{booking.invoiceBilling.billingAddress}</p> : null}
          {booking.invoiceBilling?.state ? <p>{booking.invoiceBilling.state} ({booking.invoiceBilling.stateCode})</p> : null}
          {booking.invoiceBilling?.stateCode ? <p>Place of supply: {booking.invoiceBilling.placeOfSupply}</p> : null}
        </div>
      </InvoiceSection>
    </div>
    <InvoiceSection className="mt-3" title="Tour Details">
      <div className="grid grid-cols-2 gap-x-7">
        <div><InvoiceField label="Tour" value={tour?.tourName || booking.tourId} /><InvoiceField label="Departure" value={formatDate(departureDate)} /><InvoiceField label="Return" value={formatDate(returnDate)} /></div>
        <div><InvoiceField label="Destination" value={destinationLabel} /><InvoiceField label="Guests" value={getTravellerLabel(booking)} /><InvoiceField label="Duration" value={tour?.durationDn || "-"} /></div>
      </div>
      <div className="mt-1 border-t border-dashed border-border pt-2">
        <p className="font-semibold text-slate-900"><InvoiceText field="accommodation">{`Accommodation: ${summarizeAccommodation(booking)}`}</InvoiceText></p>
        {rooms.map((room, index) => <p key={room.id || index}><InvoiceText field={`room.${index}`}>{`${room.title || "Room " + (index + 1)} - ${room.bedSummary || "Accommodation"}`}</InvoiceText></p>)}
      </div>
    </InvoiceSection>
    <div className="mt-3 overflow-hidden rounded-[8px] border border-border">
      <table className="admin-invoice-items-table w-full border-collapse text-[11px]">
        <thead className="bg-slate-100 text-slate-700"><tr>
          <th className="text-left font-medium"><InvoiceText field="items.descriptionLabel">Description</InvoiceText></th><th className="text-center font-medium"><InvoiceText field="items.quantityLabel">Qty</InvoiceText></th><th className="text-right font-medium"><InvoiceText field="items.rateLabel">{`Rate (${currency})`}</InvoiceText></th><th className="text-right font-medium"><InvoiceText field="items.amountLabel">{`Amount (${currency})`}</InvoiceText></th>
        </tr></thead>
        <tbody>{lineItems.map((item, index) => <tr key={index} className="border-t border-border">
          <td className="font-semibold text-slate-900"><InvoiceText field={`item.${index}.description`}>{item.description}</InvoiceText></td><td className="text-center"><InvoiceText field={`item.${index}.quantity`}>{item.quantity}</InvoiceText></td>
          <td className="whitespace-nowrap text-right"><InvoiceText field={`item.${index}.rate`}>{formatCurrency(item.rate, currency, Boolean(receipt))}</InvoiceText></td><td className="whitespace-nowrap text-right font-semibold"><InvoiceText field={`item.${index}.amount`}>{formatCurrency(item.amount, currency, Boolean(receipt))}</InvoiceText></td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="mt-3 grid grid-cols-[0.85fr_1.15fr] items-start gap-3">
      <div className="rounded-[8px] border border-dashed border-primary/30 bg-primary/5 p-4 text-[10px] leading-relaxed">
        <p className="font-semibold text-primary"><InvoiceText field="note.heading">Note</InvoiceText></p>
        <p className="mt-1"><InvoiceText field="note.text">{receipt ? "This receipt acknowledges this successful payment only. It is not a tax invoice. Booking totals reflect the current package; retain each receipt for your records." : "This invoice covers the confirmed tour package and charges listed here. Please retain it for your records."}</InvoiceText></p>
        {!receipt ? <AirfareDisclosure excluded={booking.airfareExcluded} amount={airFlightCharges} addedAt={booking.airfareAddedAt} includedInTotal={booking.airfareIncludedInTotal} renderText={(field, value) => <InvoiceText field={`airfare.${field}`}>{value}</InvoiceText>} /> : null}
      </div>
      <InvoiceSection title="Totals">
        {receipt ? <>
          <InvoiceField label="Payment Received" value={formatCurrency(receipt.amount, receipt.currency, true)} />
          <InvoiceField label="Booking Total" value={formatCurrency(receipt.bookingTotal, receipt.currency, true)} />
          <InvoiceField label="Total Received Through This Receipt" value={formatCurrency(receipt.totalPaid, receipt.currency, true)} />
          <InvoiceField label="Balance Against Current Total" value={formatCurrency(receipt.balanceAfterPayment, receipt.currency, true)} />
        </> : <>
        {booking.invoiceDiscount?.amount ? <>
          <InvoiceField label="Package Subtotal" value={formatCurrency(booking.invoiceDiscount.originalSubtotal, currency)} />
          <InvoiceField label={booking.invoiceDiscount.type === "percentage" ? `Discount (${booking.invoiceDiscount.value}%)` : "Discount"} value={`- ${formatCurrency(booking.invoiceDiscount.amount, currency)}`} />
        </> : null}
        <InvoiceField label="Subtotal (Taxable Value)" value={formatCurrency(subtotal, currency)} />
        {booking.invoiceBilling?.stateCode ? booking.invoiceBilling.gstTreatment === "inter_state" ?
          <InvoiceField label={`IGST (${gstPercentage}%)`} value={formatCurrency(gstAmount, currency)} /> : <>
            <InvoiceField label={`CGST (${gstPercentage / 2}%)`} value={formatCurrency(Math.round(gstAmount / 2), currency)} />
            <InvoiceField label={`SGST (${gstPercentage / 2}%)`} value={formatCurrency(gstAmount - Math.round(gstAmount / 2), currency)} />
          </> : <InvoiceField label={"GST (" + gstPercentage + "%)"} value={formatCurrency(gstAmount, currency)} />}
        {booking.tcsApplicable ? <InvoiceField label={`TCS (${booking.tcsPercentage ?? 2}%)`} value={formatCurrency(booking.tcsAmount || 0, currency)} /> : null}
        <InvoiceField label="Package Total" value={formatCurrency(booking.packageTotal ?? subtotal + gstAmount, currency)} />
        {airFlightCharges > 0 ? <InvoiceField label={booking.airfareIncludedInTotal ? "Flight / Train Charges (Included)" : "Additional Flight / Train Charges"} value={formatCurrency(airFlightCharges, currency)} /> : null}
        <div className="flex justify-between gap-4 border-t border-border pt-3"><span className="font-bold"><InvoiceText field="label.grandTotal">{booking.airfareExcluded && !booking.airfareAddedAt && !airFlightCharges ? "Total (Excluding Flight / Train Charges)" : "Total Payable"}</InvoiceText></span><strong className="min-w-0 text-[18px] text-primary"><InvoiceText field="grandTotal">{formatCurrency(grandTotal, currency)}</InvoiceText></strong></div>
        <InvoiceField label="Amount Paid" value={formatCurrency(amountPaid, currency)} />
        <InvoiceField label="Balance Due" value={formatCurrency(balanceDue, currency)} />
        {amountPaid > grandTotal ? <InvoiceField label="Refund Due" value={formatCurrency(amountPaid - grandTotal, currency)} /> : null}
        </>}
      </InvoiceSection>
    </div>
    <div className="mt-3 grid grid-cols-2 gap-3">
      <InvoiceSection title="Payment Details">
        <p><InvoiceText field="label.paymentMode">Mode:</InvoiceText> <strong><InvoiceText field="payment.mode">{receipt?.method || getPaymentMethodLabel(booking).replace(/^Paid via /, "")}</InvoiceText></strong></p>
        <p className="break-all"><InvoiceText field="payment.transaction">{`Transaction ID: ${receipt ? receipt.transactionId || "Recorded by Ancient Trails" : booking.paymentId || booking.paymentOrderId || "-"}`}</InvoiceText></p>
        <p><InvoiceText field="payment.date">{`Payment Date: ${receipt ? receipt.paidAt ? formatDateTime(receipt.paidAt) : "Not recorded" : formatDateTime(booking.paymentCapturedAt || booking.updatedAt)}`}</InvoiceText></p>
        <p><InvoiceText field="label.paymentStatus">Payment Status:</InvoiceText> <strong className="text-emerald-800"><InvoiceText field="payment.status">{receipt ? "PAYMENT RECEIVED" : balanceDue > 0 ? amountPaid > 0 ? "PART PAID" : "PAYMENT PENDING" : "FULLY PAID"}</InvoiceText></strong></p>
      </InvoiceSection>
      <section className="flex min-h-[110px] flex-col justify-between rounded-[8px] border border-border p-4 text-right">
        <p className="font-semibold text-slate-900"><InvoiceText field="signatory.company">For Ancient Trails</InvoiceText></p>
        <p className="mt-10 border-t border-border pt-2"><InvoiceText field="signatory.name">Authorized Signatory</InvoiceText></p>
      </section>
    </div>
    <p className="mt-4 text-center text-[10px] text-slate-500"><InvoiceText field="footer">Thank you for travelling with Ancient Trails.</InvoiceText><span className="block">This is a computer-generated document and does not require a physical signature.</span></p>
  </article>;
}

function ErrorPanel({
  message,
  onBack,
}: {
  message: string;
  onBack: () => void;
}) {
  return (
    <section className="rounded-sm border border-border bg-white p-8 shadow-sm shadow-stone-200/40">
      <p className="text-sm font-bold text-foreground">{message}</p>
      <Button
        type="button"
        variant="outline"
        onClick={onBack}
        className="mt-5 h-10 rounded-sm px-4 text-xs font-bold"
      >
        <ArrowLeft className="size-4" />
        Back to Bookings
      </Button>
    </section>
  );
}

function BookingInvoiceContent() {
  const router = useRouter();
  const receiptsMode = usePathname().startsWith("/bookings/receipts");
  const toast = useToast();
  const searchParams = useSearchParams();
  const bookingId = searchParams.get("bookingId") || "";
  const invoiceRef = useRef<HTMLElement | null>(null);
  const [bookings, setBookings] = useState<AdminBooking[]>([]);
  const [tours, setTours] = useState<AdminTour[]>([]);
  const [departures, setDepartures] = useState<AdminTourDeparture[]>([]);
  const [contact, setContact] = useState<SiteContactSettings>();
  const [destinations, setDestinations] = useState<AdminDestination[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isDownloading, setIsDownloading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [invoiceDraft, setInvoiceDraft] = useState<Record<string, string>>({});
  const [discountType, setDiscountType] = useState<"fixed" | "percentage">("fixed");
  const [discountValue, setDiscountValue] = useState("0");
  const [billingDraft, setBillingDraft] = useState({ companyName: "", gstin: "", billingAddress: "", state: "", stateCode: "" });
  const [invoicePreview, setInvoicePreview] = useState<AdminBooking | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [receipts, setReceipts] = useState<AdminBookingReceipt[]>([]);
  const [selectedReceiptId, setSelectedReceiptId] = useState("");
  const selectedReceipt = receipts.find((item) => item.id === selectedReceiptId) || receipts[0];

  useEffect(() => {
    if (!isEditing || !bookingId) return;
    let current = true;
    setIsPreviewing(true);
    const timer = window.setTimeout(() => {
      if (discountValue === "" || !Number.isFinite(Number(discountValue))) {
        setPreviewError("Enter a valid discount amount"); setIsPreviewing(false); return;
      }
      previewAdminBookingInvoice(bookingId, {}, { discount: { type: discountType, value: Number(discountValue) }, billing: billingDraft })
        .then(response => { if (current) { setInvoicePreview(response.data.booking); setPreviewError(""); } })
        .catch(error => { if (current) { setInvoicePreview(null); setPreviewError(error instanceof Error ? error.message : "Check invoice details"); } })
        .finally(() => { if (current) setIsPreviewing(false); });
    }, 350);
    return () => { current = false; window.clearTimeout(timer); };
  }, [isEditing, bookingId, discountType, discountValue, billingDraft]);

  useEffect(() => {
    let isMounted = true;

    async function loadInvoiceData() {
      setIsLoading(true);
      setLoadError("");

      try {
        const [bookingsResponse, destinationsResponse, settingsResponse, receiptsResponse] =
          await Promise.all([
            listAdminBookings(),
            listAdminDestinations(),
            getAdminSiteSettings().catch(() => null),
            receiptsMode && bookingId ? listAdminBookingReceipts(bookingId) : Promise.resolve(null),
          ]);
        const savedBooking = bookingsResponse.data.bookings.find((item) => item.id === bookingId);
        const tourApi = createAdminTourApi(savedBooking?.tourScope || "master");
        const [toursResponse, departuresResponse] = await Promise.all([
          tourApi.listAdminTours(), tourApi.listAdminTourDepartures(),
        ]);

        if (!isMounted) {
          return;
        }

        setContact(settingsResponse?.data.settings.contact);
        setReceipts(receiptsResponse?.data.receipts || []);
        setBookings(bookingsResponse.data.bookings);
        setTours(toursResponse.data.tours);
        setDepartures(departuresResponse.data.departures);
        setDestinations(destinationsResponse.data.destinations);
      } catch (error) {
        if (isMounted) {
          setLoadError(
            error instanceof Error && error.message.trim()
              ? error.message
              : "Invoice data could not be loaded."
          );
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    }

    loadInvoiceData();

    return () => {
      isMounted = false;
    };
  }, [bookingId, receiptsMode]);

  const booking = useMemo(
    () => bookings.find((item) => item.id === bookingId) || null,
    [bookingId, bookings]
  );
  const tour = useMemo(
    () => tours.find((item) => item.tourId === booking?.tourId),
    [booking?.tourId, tours]
  );
  const departure = useMemo(
    () =>
      departures.find(
        (item) =>
          item.departureId === booking?.departureId ||
          item.id === booking?.departureId
      ),
    [booking?.departureId, departures]
  );
  const destinationLabel = useMemo(
    () =>
      booking
        ? getDestinationLabel(booking, tour, departure, destinations)
        : "-",
    [booking, departure, destinations, tour]
  );

  function goBack() {
    router.push("/bookings");
  }

  async function saveInvoice() {
    if (!booking || isSaving || isPreviewing || previewError) return;
    if (!window.confirm("Save this invoice and update the booking balance? Recorded payments stay unchanged; no automatic refund will be issued.")) return;
    setIsSaving(true);
    try {
      const response = await updateAdminBookingInvoice(booking.id, invoiceDraft, { discount: { type: discountType, value: Number(discountValue) }, billing: billingDraft });
      setBookings((current) => current.map((item) => item.id === booking.id ? response.data.booking || { ...item, invoiceOverrides: response.data.invoiceOverrides } : item));
      setIsEditing(false);
      toast.success("Invoice saved", "The invoice and outstanding booking balance are updated.");
    } catch (error) {
      toast.error("Invoice not saved", error instanceof Error ? error.message : "Please try again.");
    } finally {
      setIsSaving(false);
    }
  }

  async function downloadInvoice() {
    if (!booking || !invoiceRef.current || isDownloading || isEditing || isSaving) {
      return;
    }

    const receipt = receiptsMode ? selectedReceipt : undefined;
    if (receiptsMode && !receipt) return;
    setIsDownloading(true);

    const invoiceElement = invoiceRef.current;
    const invoiceNumber = (receipt?.receiptNumber || booking.invoiceNumber || booking.invoiceOverrides?.invoiceNumber || getInvoiceNumber(booking)).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 100);
    const previousScrollY = window.scrollY;

    try {
      const [{ default: html2canvas }, { default: jsPDF }] = await Promise.all([
        import("html2canvas"),
        import("jspdf"),
      ]);

      invoiceElement.classList.add("admin-invoice-exporting");
      await document.fonts.ready;
      const logo = invoiceElement.querySelector<HTMLImageElement>("img[data-pdf-logo]");
      if (logo) await logo.decode().catch(() => {});

      const canvas = await html2canvas(invoiceElement, {
        backgroundColor: "#ffffff",
        onclone: (clonedDocument) => {
          const style = clonedDocument.createElement("style");

          style.textContent = invoiceExportStyles;
          clonedDocument.head.appendChild(style);
          const sheet = clonedDocument.querySelector<HTMLElement>(".admin-invoice-sheet");
          if (sheet) { sheet.style.width = "794px"; sheet.style.padding = "24px"; }
          const clonedLogo = clonedDocument.querySelector<HTMLImageElement>("img[data-pdf-logo]");
          if (clonedLogo && logo?.naturalWidth && logo.naturalHeight) {
            // Canvas export cannot rely on object-fit to preserve the logo's shape.
            const scale = Math.min(240 / logo.naturalWidth, 110 / logo.naturalHeight);
            clonedLogo.style.width = `${logo.naturalWidth * scale}px`;
            clonedLogo.style.height = `${logo.naturalHeight * scale}px`;
          }
        },
        scale: 3,
        scrollX: 0,
        scrollY: -window.scrollY,
        useCORS: true,
      });

      const imageData = canvas.toDataURL("image/png", 1);
      const pdf = new jsPDF({
        compress: true,
        format: "a4",
        orientation: "portrait",
        unit: "mm",
      });
      const imageHeight = (canvas.height * A4_WIDTH_MM) / canvas.width;
      const pdfImageWidth =
        imageHeight > A4_HEIGHT_MM
          ? (canvas.width * A4_HEIGHT_MM) / canvas.height
          : A4_WIDTH_MM;
      const pdfImageHeight =
        imageHeight > A4_HEIGHT_MM ? A4_HEIGHT_MM : imageHeight;
      const pdfImageX = (A4_WIDTH_MM - pdfImageWidth) / 2;

      pdf.addImage(imageData, "PNG", pdfImageX, 0, pdfImageWidth, pdfImageHeight, undefined, "FAST");
      pdf.save(`${invoiceNumber}-Ancient-Trails-${receipt ? "Payment-Receipt" : "Invoice"}.pdf`);
    } catch (error) {
      console.error("Invoice PDF download failed", error);
      window.alert("Invoice PDF could not be downloaded. Please try again.");
    } finally {
      invoiceElement.classList.remove("admin-invoice-exporting");
      window.scrollTo({ top: previousScrollY });
      setIsDownloading(false);
    }
  }

  return (
    <AdminDashboardShell activeLabel="Booking">
      <div className="admin-invoice-page mx-auto flex w-full max-w-[1180px] flex-col gap-5">
        <div className="admin-invoice-screen-actions flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Button
            type="button"
            variant="outline"
            onClick={goBack}
            disabled={isSaving}
            className="h-10 rounded-sm border-border bg-white px-3 text-xs font-bold"
          >
            <ArrowLeft className="size-4" />
            Back to Bookings
          </Button>

          {booking && (receiptsMode ? selectedReceipt : isFullyPaidBooking(booking)) ? (
            <div className="flex flex-wrap items-center gap-2">
              {!receiptsMode ? isEditing ? <>
                <Button type="button" variant="outline" disabled={isSaving} onClick={() => { setIsEditing(false); setInvoiceDraft({}); }} className="h-10 rounded-sm px-4 text-xs font-bold"><X className="size-4" />Cancel</Button>
                <Button type="button" disabled={isSaving || isPreviewing || Boolean(previewError)} onClick={saveInvoice} className="h-10 rounded-sm px-4 text-xs font-bold"><Save className="size-4" />{isSaving ? "Saving..." : "Save Invoice"}</Button>
              </> : <Button type="button" variant="outline" disabled={isDownloading || booking.bookingStatus === "cancelled"} onClick={() => {
                setInvoiceDraft({ ...booking.invoiceOverrides }); setDiscountType(booking.invoiceDiscount?.type || "fixed"); setDiscountValue(String(booking.invoiceDiscount?.value || 0));
                setBillingDraft({ companyName: booking.invoiceBilling?.companyName || "", gstin: booking.invoiceBilling?.gstin || "", billingAddress: booking.invoiceBilling?.billingAddress || "", state: booking.invoiceBilling?.state || "", stateCode: booking.invoiceBilling?.stateCode || "" });
                setInvoicePreview(null); setPreviewError(""); setIsEditing(true);
              }} className="h-10 rounded-sm px-4 text-xs font-bold"><Pencil className="size-4" />Edit Invoice</Button> : null}
            <Button
              type="button"
              onClick={() => downloadInvoice()}
              disabled={isDownloading || isEditing || isSaving}
              className="h-10 rounded-sm px-4 text-xs font-bold"
            >
              <Download className="size-4" />
              {isDownloading ? "Downloading..." : receiptsMode ? "Download Receipt" : "Download Invoice"}
            </Button>
            </div>
          ) : null}
        </div>

        {isLoading ? (
          <section className="rounded-sm border border-border bg-white p-8 shadow-sm shadow-stone-200/40">
            <div className="space-y-4">
              <div className="h-5 w-48 animate-pulse rounded-sm bg-muted" />
              <div className="h-[640px] animate-pulse rounded-sm bg-muted/60" />
            </div>
          </section>
        ) : null}

        {!isLoading && loadError ? (
          <ErrorPanel message={loadError} onBack={goBack} />
        ) : null}

        {!isLoading && !loadError && !booking ? (
          <ErrorPanel message="Booking not found." onBack={goBack} />
        ) : null}

        {!isLoading && !loadError && booking && !receiptsMode && !isFullyPaidBooking(booking) ? (
          <ErrorPanel
            message="Invoices are unavailable for draft or expired bookings."
            onBack={goBack}
          />
        ) : null}

        {!isLoading && !loadError && booking && receiptsMode ? (
          <section className="admin-invoice-screen-actions overflow-hidden rounded-sm border border-border bg-white p-5">
            <h1 className="text-lg font-bold">Payment Receipts</h1>
            <p className="mt-1 mb-4 text-sm text-foreground/60">Select a successful payment to view or download its receipt.</p>
            {receipts.length ? <div className="overflow-x-auto"><table className="w-full text-left text-sm">
              <thead><tr className="border-b border-border text-foreground/60"><th className="p-2">Receipt</th><th className="p-2">Payment Date</th><th className="p-2">Payment</th><th className="p-2">Amount Received</th><th className="p-2">Action</th></tr></thead>
              <tbody>{receipts.map((item) => <tr key={item.id} className={cn("border-b border-border last:border-0", selectedReceipt?.id === item.id && "bg-primary/5")}>
                <td className="p-2 font-semibold">{item.receiptNumber}</td><td className="p-2">{item.paidAt ? formatDateTime(item.paidAt) : "Not recorded"}</td><td className="p-2">{item.description}<span className="block text-xs text-foreground/60">{item.method}</span></td><td className="p-2 font-semibold">{formatCurrency(item.amount, item.currency, true)}</td>
                <td className="p-2"><Button type="button" variant="outline" disabled={isDownloading} onClick={() => setSelectedReceiptId(item.id)} className="h-8 px-3 text-xs">{selectedReceipt?.id === item.id ? "Viewing" : "View Receipt"}</Button></td>
              </tr>)}</tbody>
            </table></div> : <p className="text-sm text-foreground/60">No successful payments have been recorded for this booking yet.</p>}
          </section>
        ) : null}

        {!isLoading && !loadError && booking && (receiptsMode ? selectedReceipt : isFullyPaidBooking(booking)) ? (
          <BookingInvoiceEditorContext.Provider value={{
            values: receiptsMode ? Object.fromEntries(Object.entries(booking.invoiceOverrides || {}).filter(([key]) => key.startsWith("company.") || key.startsWith("heading.Ancient"))) : isEditing ? invoiceDraft : booking.invoiceOverrides || {},
            editing: isEditing,
            disabled: isSaving,
            onChange: (field, value) => setInvoiceDraft((current) => ({ ...current, [field]: value })),
          }}>
          {isEditing ? <section className="admin-invoice-screen-actions grid gap-4 rounded-sm border border-border bg-white p-5 sm:grid-cols-2">
            <label className="grid gap-2 text-sm">Discount type<select disabled={isSaving} value={discountType} onChange={event => setDiscountType(event.target.value as "fixed" | "percentage")} className="h-11 rounded-md border border-border px-3"><option value="fixed">Fixed amount (₹)</option><option value="percentage">Percentage (%)</option></select></label>
            <label className="grid gap-2 text-sm">Discount value<input disabled={isSaving} type="number" min={0} max={discountType === "percentage" ? 100 : booking.invoiceDiscount?.originalSubtotal ?? booking.subtotal ?? 0} step="0.01" value={discountValue} onChange={event => setDiscountValue(event.target.value)} className="h-11 rounded-md border border-border px-3" /></label>
            {([['companyName', 'Company name'], ['gstin', 'Client GSTIN'], ['billingAddress', 'Billing address'], ['state', 'State / Union territory'], ['stateCode', 'State code']] as const).map(([field, label]) => <label key={field} className="grid gap-2 text-sm">{label} (optional)<input disabled={isSaving} value={billingDraft[field]} maxLength={field === 'gstin' ? 15 : field === 'stateCode' ? 2 : field === 'billingAddress' ? 1000 : 200} onChange={event => setBillingDraft(current => ({ ...current, [field]: field === 'gstin' ? event.target.value.toUpperCase() : event.target.value }))} className="h-11 rounded-md border border-border px-3" /></label>)}
            <p className="text-sm text-foreground/65 sm:col-span-2">Discounts reduce the package taxable value. Separate flight/train charges and recorded payments are preserved.</p>
            {isPreviewing ? <p role="status" className="text-sm">Calculating totals…</p> : null}
            {previewError ? <p role="alert" className="text-sm text-red-700 sm:col-span-2">{previewError}</p> : null}
          </section> : null}
          <InvoiceSheet
            booking={isEditing && invoicePreview ? invoicePreview : booking}
            departure={departure}
            destinationLabel={destinationLabel}
            contact={contact}
            invoiceRef={invoiceRef}
            tour={tour}
            receipt={receiptsMode ? selectedReceipt : undefined}
          />
          </BookingInvoiceEditorContext.Provider>
        ) : null}
      </div>
    </AdminDashboardShell>
  );
}

export default function BookingInvoicePage() {
  return (
    <Suspense fallback={null}>
      <BookingInvoiceContent />
    </Suspense>
  );
}
