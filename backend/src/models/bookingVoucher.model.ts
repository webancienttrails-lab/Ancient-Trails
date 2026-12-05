import { model, models, Schema, type Model, type Types } from "mongoose";

export interface BookingVoucherContent {
  inclusions: string[];
  exclusions: string[];
  termsAndConditions: string[];
  specialInstructions: string;
  additionalRemarks: string;
}

export interface IBookingVoucher {
  bookingId: Types.ObjectId;
  voucherNumber: string;
  revision: number;
  content: BookingVoucherContent;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface IBookingVoucherRevision {
  _id: string;
  bookingId: Types.ObjectId;
  voucherNumber: string;
  revision: number;
  content: BookingVoucherContent;
  changedBy: string;
  changedAt: Date;
}

const contentSchema = new Schema<BookingVoucherContent>({
  inclusions: { type: [String], required: true },
  exclusions: { type: [String], required: true },
  termsAndConditions: { type: [String], required: true },
  specialInstructions: { type: String, default: "", maxlength: 5000 },
  additionalRemarks: { type: String, default: "", maxlength: 5000 },
}, { _id: false });

const schema = new Schema<IBookingVoucher>({
  bookingId: { type: Schema.Types.ObjectId, ref: "Booking", required: true, unique: true, immutable: true },
  voucherNumber: { type: String, required: true, immutable: true },
  revision: { type: Number, required: true, min: 1 },
  content: { type: contentSchema, required: true },
  updatedBy: { type: String, required: true },
}, { timestamps: true });

const historySchema = new Schema<IBookingVoucherRevision>({
  _id: { type: String, required: true, immutable: true },
  bookingId: { type: Schema.Types.ObjectId, ref: "Booking", required: true, immutable: true },
  voucherNumber: { type: String, required: true, immutable: true },
  revision: { type: Number, required: true, min: 0, immutable: true },
  content: { type: contentSchema, required: true, immutable: true },
  changedBy: { type: String, required: true, immutable: true },
  changedAt: { type: Date, required: true, immutable: true },
});
historySchema.index({ bookingId: 1, revision: 1 }, { unique: true });

export const BookingVoucher = (models.BookingVoucher as Model<IBookingVoucher> | undefined)
  || model<IBookingVoucher>("BookingVoucher", schema);
export const BookingVoucherRevision = (models.BookingVoucherRevision as Model<IBookingVoucherRevision> | undefined)
  || model<IBookingVoucherRevision>("BookingVoucherRevision", historySchema);
