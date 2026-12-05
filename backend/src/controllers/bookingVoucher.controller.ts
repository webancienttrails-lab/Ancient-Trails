import mongoose from "mongoose";
import type { Request, Response } from "express";
import { z } from "zod";
import { Booking, type BookingDocument } from "../models/booking.model";
import { Destination } from "../models/destination.model";
import { BookingVoucher, BookingVoucherRevision, type BookingVoucherContent } from "../models/bookingVoucher.model";
import { bookingTourModel, bookingDepartureModel } from "../services/booking/booking-tour-scope";
import { formatBooking, formatPublicTour, formatPublicDeparture, formatPublicDestination,
  getAuthenticatedTravellerPaidBookingById } from "./booking.controller";
import { HttpError } from "../utils/httpError";
import { verifyAuthToken } from "../utils/jwt";

const lines = z.array(z.string().trim().min(1).max(1000)).max(100);
export const voucherContentSchema = z.object({
  inclusions: lines, exclusions: lines, termsAndConditions: lines,
  specialInstructions: z.string().trim().max(5000), additionalRemarks: z.string().trim().max(5000),
}).strict();
const updateSchema = z.object({ revision: z.number().int().min(0), content: voucherContentSchema }).strict();

export function defaultBookingVoucherContent(tour: { inclusions?: string[]; exclusions?: string[] } | null, booking: BookingDocument): BookingVoucherContent {
  return {
    inclusions: tour?.inclusions?.length ? [...tour.inclusions] : [
      "Accommodation in selected hotels as per booking.",
      "Meals, sightseeing and transfers included in the tour package.",
      ...(booking.airFlightCharges ? ["Flight / Train Charges shown separately in the final booking amount."] : []),
      "Tour assistance from the Ancient Trails team.", "Applicable taxes as shown in the payment summary.",
    ],
    exclusions: tour?.exclusions?.length ? [...tour.exclusions] : [
      "Personal expenses such as laundry, telephone, shopping and beverages.",
      "Any increase in Flight / Train Charges, airport taxes or government levies after booking.",
      "Visa, permits or entrance fees unless mentioned in inclusions.",
      "Expenses caused by delays, accidents, illness or itinerary changes.",
      "Anything not specifically mentioned in the inclusions.",
    ],
    termsAndConditions: [
      "Carry valid government ID proof for every traveller.",
      "Report at the communicated location and time before departure.",
      "Airline and railway schedules, baggage allowances and route changes are governed by carrier rules.",
      "Any extra expenses due to delay, accident, illness or personal choices are payable by the traveller.",
      "Anything not specifically mentioned in inclusions remains excluded.",
    ], specialInstructions: "", additionalRemarks: "",
  };
}

async function adminBooking(request: Request) {
  if (!mongoose.isValidObjectId(request.params.id)) throw new HttpError(400, "Invalid booking ID");
  const booking = await Booking.findById(request.params.id);
  if (!booking) throw new HttpError(404, "Booking not found");
  return booking;
}

async function voucherData(booking: BookingDocument, includeHistory: boolean) {
  const [tour, departure, saved] = await Promise.all([
    bookingTourModel(booking.tourScope).findOne({ tourId: booking.tourId }),
    booking.departureId ? bookingDepartureModel(booking.tourScope).findOne({ departureId: booking.departureId }) : null,
    BookingVoucher.findOne({ bookingId: booking._id }).lean(),
  ]);
  const destinationId = departure?.destinationId || tour?.destinationId;
  const destination = destinationId ? await Destination.findOne({ destinationId }) : null;
  const formattedBooking = formatBooking(booking, tour);
  const voucherNumber = formattedBooking.bookingReference || `ATB-${booking._id.toString().slice(-8).toUpperCase()}`;
  const history = includeHistory ? await BookingVoucherRevision.find({ bookingId: booking._id })
    .sort({ revision: -1 }).limit(100).select({ _id: 0, revision: 1, content: 1, changedBy: 1, changedAt: 1 }).lean() : undefined;
  return {
    source: {
      booking: formattedBooking, departure: formatPublicDeparture(departure),
      destination: formatPublicDestination(destination),
      tour: tour ? { ...formatPublicTour(tour), inclusions: tour.inclusions, exclusions: tour.exclusions,
        flightDetails: tour.flightDetails, accommodationDetails: tour.accommodationDetails } : null,
    },
    voucher: { voucherNumber: saved?.voucherNumber || voucherNumber, revision: saved?.revision || 0,
      content: saved?.content || defaultBookingVoucherContent(tour, booking), updatedAt: saved?.updatedAt || null },
    ...(includeHistory ? { history } : {}),
  };
}

export async function getAdminBookingVoucher(request: Request, response: Response) {
  const booking = await adminBooking(request);
  response.setHeader("Cache-Control", "private, no-store");
  response.json({ success: true, message: "Booking voucher fetched", data: await voucherData(booking, true) });
}

export async function getTravellerBookingVoucher(request: Request, response: Response) {
  if (!mongoose.isValidObjectId(request.params.id)) throw new HttpError(400, "Invalid booking ID");
  const booking = await getAuthenticatedTravellerPaidBookingById(request);
  const total = booking.grandTotal || booking.amountPaid || booking.depositAmount || 0;
  const paid = booking.amountPaid || 0;
  if ((booking.balanceAmount ?? Math.max(0, total - paid)) > 0 || paid < total) {
    throw new HttpError(403, "The booking voucher is available after full payment");
  }
  response.setHeader("Cache-Control", "private, no-store");
  response.json({ success: true, message: "Booking voucher fetched", data: await voucherData(booking, false) });
}

export async function updateAdminBookingVoucher(request: Request, response: Response) {
  const parsed = updateSchema.safeParse(request.body);
  if (!parsed.success) throw new HttpError(400, "Invalid voucher content", parsed.error.issues);
  const booking = await adminBooking(request);
  const before = await voucherData(booking, false);
  const adminId = verifyAuthToken(request.headers.authorization?.split(" ")[1] || "").userId;
  const { revision, content } = parsed.data;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const current = await BookingVoucher.findOne({ bookingId: booking._id }).session(session).lean();
      if ((current?.revision || 0) !== revision) throw new HttpError(409, "This voucher changed. Reload it before saving.");
      if (current && JSON.stringify(current.content) === JSON.stringify(content)) return;
      const now = new Date();
      const voucherNumber = current?.voucherNumber || before.voucher.voucherNumber;
      if (current) {
        const result = await BookingVoucher.updateOne({ bookingId: booking._id, revision },
          { $set: { content, updatedBy: adminId }, $inc: { revision: 1 } }, { session, runValidators: true });
        if (result.matchedCount !== 1) throw new HttpError(409, "This voucher changed. Reload it before saving.");
      } else {
        await BookingVoucher.create([{ _id: booking._id, bookingId: booking._id, voucherNumber, revision: 1, content, updatedBy: adminId }], { session });
      }
      const history = [{ _id: `${booking._id}:${revision + 1}`, bookingId: booking._id, voucherNumber, revision: revision + 1, content, changedAt: now, changedBy: adminId }];
      if (!current && JSON.stringify(before.voucher.content) !== JSON.stringify(content)) history.unshift({
        _id: `${booking._id}:0`, bookingId: booking._id, voucherNumber, revision: 0, content: before.voucher.content, changedAt: now, changedBy: adminId,
      });
      await BookingVoucherRevision.create(history, { session });
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === 11000) {
      throw new HttpError(409, "This voucher was saved elsewhere. Reload it before saving.");
    }
    throw error;
  } finally { await session.endSession(); }
  response.json({ success: true, message: "Booking voucher saved", data: await voucherData(booking, true) });
}
