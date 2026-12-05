import { mongo, type ClientSession } from "mongoose";
import { BookingReferenceCounter } from "../../models/bookingReferenceCounter.model";

export async function allocateInvoiceNumber(session?: ClientSession, isReserved?: (number: string) => Promise<boolean>): Promise<string> {
  const filter = { _id: "invoice" };
  let counter;
  try {
    counter = await BookingReferenceCounter.findOneAndUpdate(filter, { $inc: { value: 1 } }, { returnDocument: "after", upsert: true, ...(session ? { session } : {}) });
  } catch (error) {
    if (session || !(error instanceof mongo.MongoServerError) || error.code !== 11000) throw error;
    counter = await BookingReferenceCounter.findOneAndUpdate(filter, { $inc: { value: 1 } }, { returnDocument: "after" });
  }
  if (!counter || !Number.isSafeInteger(counter.value) || counter.value < 1) throw new Error("Invoice number could not be generated");
  const number = `AT-INV-${String(counter.value).padStart(6, "0")}`;
  return isReserved && await isReserved(number) ? allocateInvoiceNumber(session, isReserved) : number;
}

export function getBookingInvoiceNumber(booking: { invoiceNumber?: string; legacyInvoiceNumber?: string; invoiceOverrides?: Record<string, string>; _id?: unknown; id?: string; paymentCapturedAt?: Date | string | null; updatedAt?: Date | string; createdAt?: Date | string }) {
  if (booking.invoiceNumber) return booking.invoiceNumber;
  if (booking.legacyInvoiceNumber !== undefined) return booking.legacyInvoiceNumber;
  if (booking.invoiceOverrides?.invoiceNumber !== undefined) return booking.invoiceOverrides.invoiceNumber;
  const date = new Date(booking.paymentCapturedAt || booking.updatedAt || booking.createdAt || new Date());
  const year = date.getFullYear();
  const id = String(booking._id || booking.id || "");
  const digits = parseInt(id.replace(/\D/g, "").slice(-5), 10);
  const hex = parseInt(id.slice(-5), 16);
  const sequence = Number.isFinite(digits) ? digits : Number.isFinite(hex) ? hex : 1;
  return `AT-${Number.isFinite(year) ? year : new Date().getFullYear()}-${String(sequence % 10000).padStart(4, "0")}`;
}
