import {
  model,
  models,
  Schema,
  type HydratedDocument,
  type Model,
} from "mongoose";

import type { PricingSnapshot } from "../services/booking/booking.snapshot";
import { Tour } from "./tour.model";
import { CustomiseTour } from "./customiseTour.model";
import { allocateBookingReference } from "../services/booking/booking-reference.service";
import { allocateInvoiceNumber, getBookingInvoiceNumber } from "../services/booking/invoice-number.service";
import { assertReviewCheckoutEditable, bookingReviewVersion, reviewContentChanged } from "../services/booking/booking-review-policy";

export interface BookingReviewRecord {
  enabled: boolean;
  tokenHash?: string;
  encryptedToken?: string;
  expiresAt?: Date | null;
  revokedAt?: Date | null;
  generatedAt?: Date | null;
  termsAccepted: boolean;
  acceptedAt?: Date | null;
  termsVersion?: string;
  acceptedBookingVersion?: string;
  confirmedAt?: Date | null;
  whatsappStatus: "not_sent" | "sending" | "sent" | "failed";
  whatsappSentAt?: Date | null;
  whatsappAttemptedAt?: Date | null;
  whatsappRequestId?: string;
  whatsappError?: string;
  paymentOrderId?: string;
  checkoutExpiresAt?: Date | null;
  acceptanceHistory?: Array<{ acceptedAt: Date; termsVersion: string; bookingVersion: string }>;
}

export interface IBookingGuestDetails {
  title: string;
  firstName: string;
  lastName: string;
  countryCode: string;
  mobileNumber: string;
  email: string;
  emergencyContactName?: string;
  emergencyContactMobileNumber?: string;
  dateOfBirth: Date;
  gender: string;
  address: string;
  pincode?: string;
  isNri?: boolean;
  panNumber?: string;
}

export interface IBookingChildDetails {
  age: number;
}

export interface IBookingAccommodationDetails {
  singleOccupancyOneRoom: number;
  singleOccupancyTwoRooms: number;
  doubleOccupancy: number;
  twinOccupancy: number;
  tripleOccupancy: number;
}

export interface IBookingKycDocument {
  id: string;
  documentType:
    | "aadhaar_card"
    | "driving_license"
    | "voter_id"
    | "passport"
    | "pan_card"
    | "visa"
    | "oci";
  documentLabel: string;
  fileName: string;
  fileUrl: string;
  mimeType: string;
  uploadedBy: "traveller" | "admin";
  uploadedAt: Date;
}

export interface IBookingTraveller {
  id: string;
  type: "adult" | "child";
  title?: string;
  firstName?: string;
  lastName?: string;
  countryCode?: string;
  mobileNumber?: string;
  email?: string;
  emergencyContactName?: string;
  emergencyContactMobileNumber?: string;
  dateOfBirth?: Date;
  gender?: string;
  address?: string;
  pincode?: string;
  isNri?: boolean;
  panNumber?: string;
  ageOnDeparture?: number;
  kycDocuments?: IBookingKycDocument[];
}

export interface BookingHotelDetail {
  destination: string;
  hotel: string;
  category: string;
  nights: number;
}

export interface BookingFlightDetail {
  transportType?: "flight" | "train";
  from: string;
  to: string;
  airline: string;
  seats: number;
  dateTime: string;
}

export interface BookingGuestCancellation {
  id: string; travellerIds: string[]; reason: string; requestedBy: "Customer" | "Admin" | "Tour Operator";
  status: "cancelled"; cancelledAt: Date; refundMode: "razorpay" | "offline";
  refundAmount: number; refundStatus: "pending" | "paid" | "failed" | "not_required";
  refundMethod: string; refundReference: string; remarks: string;
  refundUpdates?: Array<{ refundStatus: string; reference: string; remarks: string; changedAt: Date }>;
  refundAttempts?: Array<{ refundId: string; paymentId: string; amountPaise: number; status: string; attemptedAt: Date }>;
  refundSegments?: Array<{ paymentId: string; amountPaise: number; receipt: string; refundId?: string; status: string }>;
}

export interface IBooking {
  bookingReview?: BookingReviewRecord;
  cancelledTravellerIds?: string[];
  cancellationHistory?: BookingGuestCancellation[];
  invoiceDiscount?: { type: "fixed" | "percentage"; value: number; amount: number; originalSubtotal: number };
  invoiceBilling?: { companyName: string; gstin: string; billingAddress: string; state: string; stateCode: string; placeOfSupply: string; gstTreatment: "intra_state" | "inter_state" };
  invoiceHistory?: Array<{ changedAt: Date; discountAmount: number; previousTotal: number; total: number; billingGstin: string }>;
  hotelDetails?: BookingHotelDetail[];
  flightDetails?: BookingFlightDetail[];
  cancellation?: {
    reason: string;
    chargePercentage: number;
    requestedBy: "Customer" | "Admin" | "Tour Operator";
    notes: string;
    cancelledAt: Date;
  };
  emergencyContactName?: string;
  emergencyContactMobileNumber?: string;
  bookingReference?: string;
  invoiceNumber?: string;
  legacyInvoiceNumber?: string;
  invoiceIssuedAt?: Date;
  invoiceSequenceEligible?: boolean;
  pendingBookingKey?: string;
  bookingStatus?:
    | "draft"
    | "payment_pending"
    | "payment_processing"
    | "confirmed"
    | "expired"
    | "cancelled";
  tourScope?: "master" | "customise";
  sourceEnquiryCategory?: "normal" | "group" | "customise";
  invoiceOverrides?: Record<string, string>;
  offlinePaymentHistory?: Array<{ id: string; amount: number; method: string; paidAt: Date | null;
    source?: "admin_received"; transactionReference?: string; payerName?: string; bankName?: string; notes?: string;
    recordedBy?: string; recordedAt?: Date; requestKey?: string }>;
  tourId: string;
  departureId?: string;
  selectedAccommodationOptionId?: string;
  paymentOption?: "advance" | "full";
  totalGuest: number;
  adultCount: number;
  childCount: number;
  childDetails: IBookingChildDetails[];
  guestDetails: IBookingGuestDetails[];
  travellers: IBookingTraveller[];
  accommodationDetails: IBookingAccommodationDetails;
  pricingSnapshot?: PricingSnapshot;
  subtotal?: number;
  gstPercentage?: number;
  gstAmount?: number;
  packageTotal?: number;
  tcsApplicable?: boolean;
  tcsPercentage?: number;
  tcsAmount?: number;
  tcsExemptionVerified?: boolean;
  tcsExemptionVerifiedBy?: string;
  tcsExemptionVerifiedAt?: Date | null;
  grandTotal?: number;
  airFlightCharges?: number;
  airfareIncludedInTotal?: boolean;
  airfareExcluded?: boolean;
  airfareAddedAt?: Date | null;
  paymentLifecyclePending?: boolean;
  notificationOwnerId?: string;
  collectionLockToken?: string;
  collectionLockUntil?: Date | null;
  airfareHistory?: Array<{ previousAmount: number; amount: number; changedBy: string; changedAt: Date; previousIncludedInTotal?: boolean; includedInTotal?: boolean; previousTotal?: number; total?: number; reason?: string }>;
  collectionHistory?: Array<{ paymentId: string; amount: number; airfareAmount: number; paidAt: Date }>;
  depositAmount?: number;
  balanceAmount?: number;
  balanceDueDate?: Date | null;
  paymentMode?: "online" | "offline" | "bank_transfer";
  bankTransferToken?: string;
  offlineSubmissionToken?: string;
  offlineAdminEmailStatus?: "pending" | "sending" | "sent" | "failed";
  offlineAdminWhatsappStatus?: "pending" | "sending" | "sent" | "failed";
  offlineAdminEmailAttemptedAt?: Date | null;
  offlineAdminWhatsappAttemptedAt?: Date | null;
  offlineAdminEmailError?: string;
  offlineAdminWhatsappError?: string;
  paymentStatus?: "pending" | "paid" | "failed" | "refunded";
  paymentMethod?: "cash" | "cheque" | "neft" | "imps" | "rtgs" | "upi" | "netbanking" | "card" | "wallet" | "emi" | "razorpay" | "bank_transfer";
  paymentProvider?: "razorpay";
  paymentOrderId?: string;
  paymentId?: string;
  paymentSignature?: string;
  paymentCurrency?: string;
  amountPaid?: number;
  paymentCapturedAt?: Date | null;
  heldSeatCount?: number;
  holdExpiresAt?: Date | null;
  recoveryExpiresAt?: Date | null;
  recoveryToken?: string;
  recoveryEmailStatus?: "pending" | "sending" | "sent" | "failed" | "disabled";
  recoveryEmailAttemptedAt?: Date | null;
  recoveryEmailSentAt?: Date | null;
  recoveryEmailError?: string;
  whatsappMarketingConsent?: boolean;
  whatsappTransactionalConsent?: boolean;
  whatsappTransactionalConsentAt?: Date | null;
  whatsappTransactionalConsentSource?: string | null;
  paymentDetailsWhatsapp?: {
    status: "sending" | "sent" | "failed" | "skipped";
    messageId?: string;
    attemptedAt?: Date;
    automaticAttemptedAt?: Date;
    sentAt?: Date | null;
    error?: string;
    failures?: Array<{ attemptedAt: Date; error: string }>;
  };
  whatsappFeedbackStatus?: "not_sent" | "sending" | "sent" | "failed";
  whatsappFeedbackLastSentAt?: Date | null;
  whatsappFeedbackLastAttemptAt?: Date | null;
  whatsappFeedbackRecipient?: string;
  whatsappFeedbackRequestId?: string;
  whatsappFeedbackError?: string;
  whatsappRecoveryStatus?:
    | "pending"
    | "sending"
    | "sent"
    | "failed"
    | "disabled";
  whatsappRecoveryAttemptedAt?: Date | null;
  whatsappRecoverySentAt?: Date | null;
  whatsappRecoveryRecipient?: string;
  whatsappRecoveryRequestId?: string;
  whatsappRecoveryError?: string;
  recoveryReminderCount?: number;
  recoveryLastReminderSentAt?: Date | null;
  confirmationToken?: string;
  archivedAt?: Date | null;
  emailBookingConfirmationStatus?:
    | "pending"
    | "sending"
    | "sent"
    | "failed";
  emailBookingConfirmationAttemptedAt?: Date | null;
  emailBookingConfirmationSentAt?: Date | null;
  emailBookingConfirmationRecipient?: string;
  emailBookingConfirmationMessageId?: string;
  emailBookingConfirmationError?: string;
  whatsappBookingConfirmationStatus?:
    | "pending"
    | "sending"
    | "sent"
    | "failed";
  whatsappBookingConfirmationAttemptedAt?: Date | null;
  whatsappBookingConfirmationSentAt?: Date | null;
  whatsappBookingConfirmationRecipient?: string;
  whatsappBookingConfirmationRequestId?: string;
  whatsappBookingConfirmationError?: string;
  kycCompletionEmailAttemptedAt?: Date | null;
  kycCompletionEmailSentAt?: Date | null;
  kycCompletionEmailError?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type BookingDocument = HydratedDocument<IBooking>;

const trimmedString = {
  type: String,
  trim: true,
  default: "",
};

const optionalUniqueTrimmedString = {
  type: String,
  trim: true,
  default: undefined,
  set(value: unknown) {
    if (typeof value !== "string") {
      return value;
    }

    const trimmedValue = value.trim();
    return trimmedValue.length > 0 ? trimmedValue : undefined;
  },
};

const requiredTrimmedString = {
  type: String,
  required: true,
  trim: true,
};

const nonNegativeNumber = {
  type: Number,
  min: 0,
  default: 0,
};

const guestDetailsSchema = new Schema<IBookingGuestDetails>(
  {
    title: {
      ...requiredTrimmedString,
      maxlength: 20,
    },
    firstName: {
      ...requiredTrimmedString,
      maxlength: 80,
    },
    lastName: {
      ...requiredTrimmedString,
      maxlength: 80,
    },
    countryCode: {
      ...requiredTrimmedString,
      maxlength: 8,
    },
    mobileNumber: {
      ...trimmedString,
      maxlength: 20,
    },
    email: {
      ...trimmedString,
      lowercase: true,
      maxlength: 160,
    },
    emergencyContactName: {
      ...trimmedString,
      maxlength: 120,
    },
    emergencyContactMobileNumber: {
      ...trimmedString,
      maxlength: 20,
    },
    dateOfBirth: {
      type: Date,
      required: true,
    },
    gender: {
      ...requiredTrimmedString,
      maxlength: 40,
    },
    address: {
      ...requiredTrimmedString,
      maxlength: 500,
    },
    pincode: {
      ...trimmedString,
      match: /^(?:[0-9]{6})?$/,
      maxlength: 6,
    },
    isNri: { type: Boolean, default: false },
    panNumber: {
      ...trimmedString,
      maxlength: 20,
    },
  },
  {
    _id: false,
  }
);

const childDetailsSchema = new Schema<IBookingChildDetails>(
  {
    age: {
      type: Number,
      required: true,
      min: 0,
      max: 17,
    },
  },
  {
    _id: false,
  }
);

const kycDocumentSchema = new Schema<IBookingKycDocument>(
  {
    id: {
      ...requiredTrimmedString,
      maxlength: 80,
    },
    documentType: {
      type: String,
      enum: [
        "aadhaar_card",
        "driving_license",
        "voter_id",
        "passport",
        "pan_card",
        "visa",
        "oci",
      ],
      required: true,
    },
    documentLabel: {
      ...requiredTrimmedString,
      maxlength: 80,
    },
    fileName: {
      ...requiredTrimmedString,
      maxlength: 180,
    },
    fileUrl: {
      ...requiredTrimmedString,
      maxlength: 500,
    },
    mimeType: {
      ...requiredTrimmedString,
      maxlength: 120,
    },
    uploadedBy: {
      type: String,
      enum: ["traveller", "admin"],
      required: true,
    },
    uploadedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    _id: false,
  }
);

const travellerSchema = new Schema<IBookingTraveller>(
  {
    id: {
      ...requiredTrimmedString,
      maxlength: 80,
    },
    type: {
      type: String,
      enum: ["adult", "child"],
      required: true,
    },
    title: {
      ...trimmedString,
      maxlength: 20,
    },
    firstName: {
      ...trimmedString,
      maxlength: 80,
    },
    lastName: {
      ...trimmedString,
      maxlength: 80,
    },
    countryCode: {
      ...trimmedString,
      maxlength: 8,
    },
    mobileNumber: {
      ...trimmedString,
      maxlength: 20,
    },
    email: {
      ...trimmedString,
      lowercase: true,
      maxlength: 160,
    },
    emergencyContactName: {
      ...trimmedString,
      maxlength: 120,
    },
    emergencyContactMobileNumber: {
      ...trimmedString,
      maxlength: 20,
    },
    dateOfBirth: {
      type: Date,
      default: null,
    },
    gender: {
      ...trimmedString,
      maxlength: 40,
    },
    address: {
      ...trimmedString,
      maxlength: 500,
    },
    pincode: {
      ...trimmedString,
      match: /^(?:[0-9]{6})?$/,
      maxlength: 6,
    },
    isNri: { type: Boolean, default: false },
    panNumber: {
      ...trimmedString,
      maxlength: 20,
    },
    ageOnDeparture: {
      ...nonNegativeNumber,
      max: 120,
    },
    kycDocuments: {
      type: [kycDocumentSchema],
      default: [],
    },
  },
  {
    _id: false,
  }
);

const accommodationDetailsSchema = new Schema<IBookingAccommodationDetails>(
  {
    singleOccupancyOneRoom: {
      ...nonNegativeNumber,
    },
    singleOccupancyTwoRooms: {
      ...nonNegativeNumber,
    },
    doubleOccupancy: {
      ...nonNegativeNumber,
    },
    twinOccupancy: {
      ...nonNegativeNumber,
    },
    tripleOccupancy: {
      ...nonNegativeNumber,
    },
  },
  {
    _id: false,
  }
);

const bookingSchema = new Schema<IBooking>(
  {
    bookingReview: {
      type: new Schema<BookingReviewRecord>({
        enabled: { type: Boolean, default: true },
        tokenHash: { type: String, select: false },
        encryptedToken: { type: String, select: false },
        expiresAt: Date, revokedAt: Date, generatedAt: Date,
        termsAccepted: { type: Boolean, default: false },
        acceptedAt: Date, termsVersion: String, acceptedBookingVersion: String, confirmedAt: Date,
        whatsappStatus: { type: String, enum: ["not_sent", "sending", "sent", "failed"], default: "not_sent" },
        whatsappSentAt: Date, whatsappAttemptedAt: Date, whatsappRequestId: String, whatsappError: String,
        paymentOrderId: String, checkoutExpiresAt: Date,
        acceptanceHistory: { type: [{ _id: false, acceptedAt: Date, termsVersion: String, bookingVersion: String }], default: [] },
      }, { _id: false }),
      default: undefined,
    },
    cancellation: {
      type: new Schema({
        reason: { type: String, trim: true, required: true, maxlength: 1000 },
        chargePercentage: { type: Number, required: true, min: 0, max: 100 },
        requestedBy: { type: String, enum: ["Customer", "Admin", "Tour Operator"], required: true },
        notes: { type: String, trim: true, default: "", maxlength: 2000 },
        cancelledAt: { type: Date, required: true },
      }, { _id: false }),
      default: undefined,
    },
    emergencyContactName: {
      ...trimmedString,
      maxlength: 120,
    },
    emergencyContactMobileNumber: {
      ...trimmedString,
      maxlength: 20,
    },
    tourScope: { type: String, enum: ["master", "customise"], default: "master" },
    sourceEnquiryCategory: { type: String, enum: ["normal", "group", "customise"] },
    invoiceOverrides: { type: Schema.Types.Mixed, default: undefined },
    invoiceNumber: { type: String, trim: true, immutable: (booking: IBooking) => Boolean(booking.invoiceNumber) },
    legacyInvoiceNumber: { type: String },
    invoiceIssuedAt: { type: Date },
    invoiceSequenceEligible: { type: Boolean },
    cancelledTravellerIds: { type: [String], default: undefined },
    cancellationHistory: { type: [new Schema<BookingGuestCancellation>({
      id: { type: String, required: true }, travellerIds: [String], reason: String,
      requestedBy: { type: String, enum: ["Customer", "Admin", "Tour Operator"] }, status: { type: String, enum: ["cancelled"] }, cancelledAt: Date,
      refundMode: { type: String, enum: ["razorpay", "offline"] }, refundAmount: { type: Number, min: 0 },
      refundStatus: { type: String, enum: ["pending", "paid", "failed", "not_required"] }, refundMethod: String, refundReference: String, remarks: String,
      refundUpdates: { type: [{ _id: false, refundStatus: String, reference: String, remarks: String, changedAt: Date }], default: [] },
      refundAttempts: { type: [{ _id: false, refundId: String, paymentId: String, amountPaise: Number, status: String, attemptedAt: Date }], default: [] },
      refundSegments: { type: [{ _id: false, paymentId: String, amountPaise: Number, receipt: String, refundId: String, status: String }], default: [] },
    }, { _id: false })], default: undefined },
    invoiceDiscount: { type: new Schema({ type: { type: String, enum: ["fixed", "percentage"] }, value: Number, amount: Number, originalSubtotal: Number }, { _id: false }), default: undefined },
    invoiceBilling: { type: new Schema({ companyName: String, gstin: String, billingAddress: String, state: String, stateCode: String, placeOfSupply: String, gstTreatment: { type: String, enum: ["intra_state", "inter_state"] } }, { _id: false }), default: undefined },
    invoiceHistory: { type: [{ _id: false, changedAt: Date, discountAmount: Number, previousTotal: Number, total: Number, billingGstin: String }], default: undefined },
    offlinePaymentHistory: { type: [{ _id: false, id: { type: String, required: true }, amount: { type: Number, required: true, min: 0 }, method: String, paidAt: { type: Date, default: null },
      source: { type: String, enum: ["admin_received"] }, transactionReference: String, payerName: String, bankName: String,
      notes: String, recordedBy: String, recordedAt: Date, requestKey: String }], default: undefined },
    tourId: {
      ...requiredTrimmedString,
      uppercase: true,
      maxlength: 40,
    },
    bookingReference: {
      ...trimmedString,
      uppercase: true,
      maxlength: 40,
    },
    pendingBookingKey: {
      ...optionalUniqueTrimmedString,
      maxlength: 128,
    },
    bookingStatus: {
      type: String,
      enum: [
        "draft",
        "payment_pending",
        "payment_processing",
        "confirmed",
        "expired",
        "cancelled",
      ],
      default: "payment_pending",
    },
    departureId: {
      ...trimmedString,
      uppercase: true,
      maxlength: 40,
    },
    selectedAccommodationOptionId: {
      ...trimmedString,
      maxlength: 200,
    },
    paymentOption: {
      type: String,
      enum: ["advance", "full"],
      default: "advance",
    },
    totalGuest: {
      ...nonNegativeNumber,
      min: 1,
      required: true,
    },
    adultCount: {
      ...nonNegativeNumber,
      required: true,
    },
    childCount: {
      ...nonNegativeNumber,
      required: true,
    },
    childDetails: {
      type: [childDetailsSchema],
      default: [],
    },
    guestDetails: {
      type: [guestDetailsSchema],
      default: [],
      validate: {
        validator(values: IBookingGuestDetails[]) {
          return values.length > 0;
        },
        message: "At least one guest detail is required",
      },
    },
    travellers: {
      type: [travellerSchema],
      default: [],
    },
    accommodationDetails: {
      type: accommodationDetailsSchema,
      required: true,
      default: {},
    },
    hotelDetails: {
      type: [new Schema<BookingHotelDetail>({
        destination: { type: String, trim: true, required: true, maxlength: 200 },
        hotel: { type: String, trim: true, required: true, maxlength: 200 },
        category: { type: String, trim: true, required: true, maxlength: 160 },
        nights: { type: Number, required: true, min: 1, max: 365 },
      }, { _id: false })],
      default: [],
    },
    flightDetails: {
      type: [new Schema<BookingFlightDetail>({
        transportType: { type: String, enum: ["flight", "train"], default: undefined },
        from: { type: String, trim: true, required: true, maxlength: 200 },
        to: { type: String, trim: true, required: true, maxlength: 200 },
        airline: { type: String, trim: true, required: true, maxlength: 300 },
        seats: { type: Number, required: true, min: 1, max: 1000 },
        dateTime: { type: String, required: true, maxlength: 16 },
      }, { _id: false })],
      default: [],
    },
    pricingSnapshot: {
      type: Schema.Types.Mixed,
      default: undefined,
    },
    subtotal: {
      ...nonNegativeNumber,
      max: 1000000000,
    },
    gstPercentage: {
      ...nonNegativeNumber,
      max: 100,
    },
    gstAmount: {
      ...nonNegativeNumber,
      max: 1000000000,
    },
    packageTotal: { type: Number, min: 0 },
    tcsApplicable: { type: Boolean },
    tcsPercentage: { type: Number, min: 0, max: 100 },
    tcsAmount: { type: Number, min: 0 },
    tcsExemptionVerified: { type: Boolean, default: false },
    tcsExemptionVerifiedBy: { type: String },
    tcsExemptionVerifiedAt: { type: Date },
    grandTotal: {
      ...nonNegativeNumber,
      max: 1000000000,
    },
    airfareIncludedInTotal: { type: Boolean, default: false },
    airfareExcluded: { type: Boolean, default: undefined },
    airfareAddedAt: { type: Date, default: null },
    notificationOwnerId: { type: Schema.Types.ObjectId, ref: "User" },
    paymentLifecyclePending: { type: Boolean, default: false },
    collectionLockToken: { type: String, default: "" },
    collectionLockUntil: { type: Date, default: null },
    airfareHistory: { type: [{ _id: false, previousAmount: Number, amount: Number, changedBy: String, changedAt: Date, previousIncludedInTotal: Boolean, includedInTotal: Boolean, previousTotal: Number, total: Number, reason: String }], default: [] },
    collectionHistory: { type: [{ _id: false, paymentId: String, amount: Number, airfareAmount: Number, paidAt: Date }], default: [] },
    airFlightCharges: {
      ...nonNegativeNumber,
      max: 1000000000,
    },
    depositAmount: {
      ...nonNegativeNumber,
      max: 1000000000,
    },
    balanceAmount: {
      ...nonNegativeNumber,
      max: 1000000000,
    },
    balanceDueDate: {
      type: Date,
      default: null,
    },
    paymentMode: { type: String, enum: ["online", "offline", "bank_transfer"], default: "online" },
    bankTransferToken: { type: String, select: false },
    offlineSubmissionToken: { ...trimmedString, maxlength: 128 },
    offlineAdminEmailStatus: { type: String, enum: ["pending", "sending", "sent", "failed"] },
    offlineAdminWhatsappStatus: { type: String, enum: ["pending", "sending", "sent", "failed"] },
    offlineAdminEmailAttemptedAt: Date,
    offlineAdminWhatsappAttemptedAt: Date,
    offlineAdminEmailError: String,
    offlineAdminWhatsappError: String,
    paymentStatus: {
      type: String,
      enum: ["pending", "paid", "failed", "refunded"],
      default: "pending",
    },
    paymentMethod: {
      type: String,
      enum: ["cash", "cheque", "neft", "imps", "rtgs", "upi", "netbanking", "card", "wallet", "emi", "razorpay", "bank_transfer"],
      default: undefined,
    },
    paymentProvider: {
      type: String,
      enum: ["razorpay"],
      default: undefined,
    },
    paymentOrderId: {
      ...trimmedString,
      maxlength: 120,
    },
    paymentId: {
      ...trimmedString,
      maxlength: 120,
    },
    paymentSignature: {
      ...trimmedString,
      maxlength: 256,
    },
    paymentCurrency: {
      ...trimmedString,
      uppercase: true,
      maxlength: 10,
    },
    amountPaid: {
      ...nonNegativeNumber,
      max: 1000000000,
    },
    paymentCapturedAt: {
      type: Date,
      default: null,
    },
    heldSeatCount: {
      ...nonNegativeNumber,
      max: 100000,
    },
    holdExpiresAt: {
      type: Date,
      default: null,
    },
    recoveryExpiresAt: {
      type: Date,
      default: null,
    },
    recoveryToken: {
      ...trimmedString,
      maxlength: 128,
    },
    recoveryEmailStatus: {
      type: String,
      enum: ["pending", "sending", "sent", "failed", "disabled"],
      default: "pending",
    },
    recoveryEmailAttemptedAt: {
      type: Date,
      default: null,
    },
    recoveryEmailSentAt: {
      type: Date,
      default: null,
    },
    recoveryEmailError: {
      ...trimmedString,
      maxlength: 500,
    },
    whatsappMarketingConsent: {
      type: Boolean,
      default: true,
    },
    whatsappTransactionalConsent: { type: Boolean, default: false },
    whatsappTransactionalConsentAt: { type: Date, default: null },
    whatsappTransactionalConsentSource: { type: String, default: null },
    paymentDetailsWhatsapp: {
      type: new Schema({
        status: { type: String, enum: ["sending", "sent", "failed", "skipped"] },
        messageId: String, attemptedAt: Date, automaticAttemptedAt: Date, sentAt: Date, error: String,
        failures: { type: [{ _id: false, attemptedAt: Date, error: String }], default: [] },
      }, { _id: false }), default: undefined,
    },
    whatsappFeedbackStatus: {
      type: String,
      enum: ["not_sent", "sending", "sent", "failed"],
      default: "not_sent",
    },
    whatsappFeedbackLastSentAt: { type: Date, default: null },
    whatsappFeedbackLastAttemptAt: { type: Date, default: null },
    whatsappFeedbackRecipient: { ...trimmedString, maxlength: 20 },
    whatsappFeedbackRequestId: { ...trimmedString, maxlength: 160 },
    whatsappFeedbackError: { ...trimmedString, maxlength: 500 },
    whatsappRecoveryStatus: {
      type: String,
      enum: ["pending", "sending", "sent", "failed", "disabled"],
      default: "pending",
    },
    whatsappRecoveryAttemptedAt: {
      type: Date,
      default: null,
    },
    whatsappRecoverySentAt: {
      type: Date,
      default: null,
    },
    whatsappRecoveryRecipient: {
      ...trimmedString,
      maxlength: 20,
    },
    whatsappRecoveryRequestId: {
      ...trimmedString,
      maxlength: 160,
    },
    whatsappRecoveryError: {
      ...trimmedString,
      maxlength: 500,
    },
    recoveryReminderCount: {
      ...nonNegativeNumber,
      max: 10,
    },
    recoveryLastReminderSentAt: {
      type: Date,
      default: null,
    },
    confirmationToken: {
      ...trimmedString,
      maxlength: 128,
    },
    archivedAt: {
      type: Date,
      default: null,
    },
    emailBookingConfirmationStatus: {
      type: String,
      enum: ["pending", "sending", "sent", "failed"],
      default: "pending",
    },
    emailBookingConfirmationAttemptedAt: {
      type: Date,
      default: null,
    },
    emailBookingConfirmationSentAt: {
      type: Date,
      default: null,
    },
    emailBookingConfirmationRecipient: {
      ...trimmedString,
      lowercase: true,
      maxlength: 160,
    },
    emailBookingConfirmationMessageId: {
      ...trimmedString,
      maxlength: 200,
    },
    emailBookingConfirmationError: {
      ...trimmedString,
      maxlength: 500,
    },
    whatsappBookingConfirmationStatus: {
      type: String,
      enum: ["pending", "sending", "sent", "failed"],
      default: "pending",
    },
    whatsappBookingConfirmationAttemptedAt: {
      type: Date,
      default: null,
    },
    whatsappBookingConfirmationSentAt: {
      type: Date,
      default: null,
    },
    whatsappBookingConfirmationRecipient: {
      ...trimmedString,
      maxlength: 20,
    },
    whatsappBookingConfirmationRequestId: {
      ...trimmedString,
      maxlength: 160,
    },
    whatsappBookingConfirmationError: {
      ...trimmedString,
      maxlength: 500,
    },
    kycCompletionEmailAttemptedAt: {
      type: Date,
      default: null,
    },
    kycCompletionEmailSentAt: {
      type: Date,
      default: null,
    },
    kycCompletionEmailError: {
      ...trimmedString,
      maxlength: 500,
    },
  },
  {
    timestamps: true,
  }
);

bookingSchema.pre("save", function queuePaymentLifecycleDelivery() {
  if (this.bookingStatus !== "confirmed" || this.paymentStatus !== "paid" || this.archivedAt) return;
  if (!this.isNew && !this.isModified("amountPaid") && !this.isModified("grandTotal") && !this.isModified("airFlightCharges")) return;
  const total = this.grandTotal || 0;
  const paid = this.amountPaid || 0;
  const fare = this.airFlightCharges || 0;
  // Price changes alone must not create a new full-payment confirmation.
  const paymentReceived = this.isNew || this.isModified("amountPaid");
  if (total > 0 && paid > 0 && (paymentReceived && paid >= total || this.airfareExcluded && !this.airfareIncludedInTotal && fare > 0 && this.airfareAddedAt && paid >= total - fare)) {
    this.paymentLifecyclePending = true;
  }
});

bookingSchema.pre("save", async function assignBookingReference() {
  if (!this.isNew || this.bookingReference?.trim()) return;
  const session = this.$session() || undefined;
  const tour = await (this.tourScope === "customise" ? CustomiseTour : Tour).findOne({ tourId: this.tourId }).select("tourType").session(session || null);
  if (!tour) throw new Error("Tour not found while generating booking ID");
  this.bookingReference = await allocateBookingReference(tour.tourType, session);
});

bookingSchema.pre("validate", function requireLeadTravellerEmail() {
  if (this.isNew) this.invoiceSequenceEligible = true;
  else if (!this.invoiceSequenceEligible && this.legacyInvoiceNumber === undefined) this.legacyInvoiceNumber = getBookingInvoiceNumber(this);
  this.guestDetails.forEach((guest, index) => {
    if (index < Math.max(1, this.adultCount) && !guest.mobileNumber?.trim()) {
      this.invalidate(`guestDetails.${index}.mobileNumber`, "Adult traveller mobile number is required");
    }
  });
  if (this.guestDetails.length > 0 && !this.guestDetails[0].email?.trim()) {
    this.invalidate("guestDetails.0.email", "Lead traveller email is required");
  }
});

bookingSchema.pre("validate", function normalizePendingBookingKey() {
  if (
    typeof this.pendingBookingKey === "string" &&
    this.pendingBookingKey.trim().length === 0
  ) {
    this.pendingBookingKey = undefined;
  }
});

bookingSchema.index({ tourId: 1 });
bookingSchema.index({ "bookingReview.tokenHash": 1 }, { unique: true, sparse: true });

bookingSchema.pre("save", function invalidateChangedReview() {
  if (!this.bookingReview?.enabled || this.isNew || !reviewContentChanged(this.modifiedPaths())) return;
  if (this.bookingReview.acceptedBookingVersion === bookingReviewVersion(this)) return;
  assertReviewCheckoutEditable(this.bookingReview);
  this.bookingReview.termsAccepted = false;
  this.bookingReview.confirmedAt = null;
});

// Covers admin form, invoice, pricing, and travel-detail query updates as well as saves.
bookingSchema.pre(["findOneAndUpdate", "updateOne"], async function invalidateQueryReview() {
  const update = this.getUpdate() as Record<string, Record<string, unknown>> | null;
  if (!update || Array.isArray(update)) return;
  const values = update.$set || update;
  const keys = Object.entries(update).flatMap(([key, value]) => key.startsWith("$") ? Object.keys(value || {}) : [key]);
  if (!reviewContentChanged(keys)) return;
  const query = this.model.findOne(this.getFilter());
  if (this.getOptions().session) query.session(this.getOptions().session!);
  const current = await query;
  if (!current?.bookingReview?.enabled) return;
  const previousVersion = bookingReviewVersion(current);
  for (const [key, value] of Object.entries(values)) if (!key.startsWith("$")) current.set(key, value);
  for (const key of Object.keys(update.$unset || {})) current.set(key, undefined);
  if (previousVersion === bookingReviewVersion(current) && !keys.some(key => !Object.hasOwn(values, key) && !Object.hasOwn(update.$unset || {}, key))) return;
  assertReviewCheckoutEditable(current.bookingReview);
  // Also fail an edit racing a newly opened customer checkout.
  this.where({ "bookingReview.checkoutExpiresAt": { $not: { $gt: new Date() } } });
  const invalidation = { "bookingReview.termsAccepted": false, "bookingReview.confirmedAt": null };
  if (Object.keys(update).some(key => key.startsWith("$"))) update.$set = { ...update.$set, ...invalidation };
  else this.setUpdate({ $set: { ...update, ...invalidation } });
});
bookingSchema.pre("save", async function assignInvoiceNumber() {
  // Unmarked legacy bookings retain their historical invoice numbers.
  if (!this.invoiceSequenceEligible || this.invoiceNumber || ["draft", "expired", "cancelled"].includes(this.bookingStatus || "") || !(this.grandTotal || this.invoiceDiscount?.originalSubtotal)) return;
  const session = this.$session() || undefined;
  this.invoiceNumber = await allocateInvoiceNumber(session, async number => {
    const query = Booking.exists({ $or: [{ invoiceNumber: number }, { legacyInvoiceNumber: number }, { "invoiceOverrides.invoiceNumber": number }] });
    return Boolean(await (session ? query.session(session) : query));
  });
  this.invoiceIssuedAt = new Date();
});

bookingSchema.index({ bookingReference: 1 }, { sparse: true });
bookingSchema.index({ invoiceNumber: 1 }, { unique: true, partialFilterExpression: { invoiceNumber: { $type: "string" } } });
bookingSchema.index({ pendingBookingKey: 1 }, { unique: true, sparse: true });
bookingSchema.index({ bookingStatus: 1 });
bookingSchema.index({ paymentLifecyclePending: 1, bookingStatus: 1 });
bookingSchema.index({ balanceDueDate: 1, bookingStatus: 1 });
bookingSchema.index({ departureId: 1 });
bookingSchema.index({ "guestDetails.email": 1 });
bookingSchema.index({ paymentOrderId: 1 }, { sparse: true });
bookingSchema.index({ paymentId: 1 }, { sparse: true });
bookingSchema.index({ confirmationToken: 1 }, { sparse: true });
bookingSchema.index({ recoveryToken: 1 }, { sparse: true });
bookingSchema.index({ holdExpiresAt: 1 });
bookingSchema.index({ recoveryExpiresAt: 1 });
bookingSchema.index({ archivedAt: 1 });
bookingSchema.index({ emailBookingConfirmationStatus: 1 });
bookingSchema.index({ whatsappBookingConfirmationStatus: 1 });
bookingSchema.index({ whatsappRecoveryStatus: 1 });
bookingSchema.index({ kycCompletionEmailSentAt: 1 });
bookingSchema.index({
  tourId: "text",
  "guestDetails.firstName": "text",
  "guestDetails.lastName": "text",
  "guestDetails.email": "text",
  "guestDetails.mobileNumber": "text",
});

bookingSchema.virtual("tour", {
  ref: "Tour",
  localField: "tourId",
  foreignField: "tourId",
  justOne: true,
});

bookingSchema.set("toJSON", { virtuals: true });
bookingSchema.set("toObject", { virtuals: true });

// Queue asynchronously; source reconciliation catches a process restart between commit and enqueue.
bookingSchema.post("save", function (doc) {
  if (doc.db.readyState === 1) setImmediate(() => { void import("../services/notifications/notification-events.service.js").then(service => service.queueBookingNotifications(doc.id)).catch(() => {}); });
});
bookingSchema.post("findOneAndUpdate", function (doc) {
  const update = this.getUpdate() as Record<string, any> | null;
  if (!doc || doc.db.readyState !== 1 || !update) return;
  const keys = Object.keys(update.$set || update);
  if (!keys.some(key => ["paymentStatus", "bookingStatus", "amountPaid", "paymentCapturedAt", "cancellation"].includes(key))) return;
  setImmediate(() => { void import("../services/notifications/notification-events.service.js").then(service => service.queueBookingNotifications(String(doc._id))).catch(() => {}); });
});
bookingSchema.index({ updatedAt: 1, _id: 1 });

export const Booking =
  (models.Booking as Model<IBooking> | undefined) ||
  model<IBooking>("Booking", bookingSchema);
