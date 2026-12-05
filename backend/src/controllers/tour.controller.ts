import { queueTourUpdate } from "../services/notifications/notification-events.service";
import { allocateTourId, previewNextTourId } from "../services/tour-id.service";
import { CustomiseTour, CustomiseTourDeparture, CustomiseTourItinerary } from "../models/customiseTour.model";

function isCustomiseTourRequest(request: Request) {
  return request.baseUrl?.endsWith("/customise") || false;
}

function getScopedTourModels(request: Request) {
  return isCustomiseTourRequest(request)
    ? { Tour: CustomiseTour, TourDeparture: CustomiseTourDeparture, TourItinerary: CustomiseTourItinerary }
    : { Tour, TourDeparture, TourItinerary };
}
import { mkdirSync } from "node:fs";
import path from "node:path";

import type { Request, Response } from "express";
import multer from "multer";
import { z } from "zod";

import { Booking } from "../models/booking.model";
import { BookingPaymentSession } from "../models/bookingPaymentSession.model";
import { Destination } from "../models/destination.model";
import { Tour, type TourDocument } from "../models/tour.model";
import {
  TourDeparture,
  type TourDepartureDocument,
} from "../models/tourDeparture.model";
import {
  TourItinerary,
  type TourItineraryDocument,
} from "../models/tourItinerary.model";
import {
  departureStatuses,
  depositAppliesToValues,
  depositTypes,
} from "../services/departure/departure.types";
import { validateDepartureSchedule } from "../services/departure/departure.validation";
import { travelDay, validateDepartureOffer } from "../services/departure/departure-offer.validation";
import { HttpError } from "../utils/httpError";

const defaultTourTypeOptions = ["Domestic", "International"];
const defaultTourFormatOptions = ["Long Trails", "Short Trails"];
const legacyTourFormatAliases: Record<string, string> = {
  "Heritage Tours": "Long Trails",
};

const textField = (max: number) => z.string().trim().max(max).default("");
function normalizeTourFormat(value = "") {
  const trimmedValue = value.trim();

  return legacyTourFormatAliases[trimmedValue] || trimmedValue;
}

const tourFormatField = textField(80).transform((value, context) => {
  const normalizedValue = normalizeTourFormat(value);

  if (
    normalizedValue &&
    !defaultTourFormatOptions.includes(normalizedValue)
  ) {
    context.addIssue({
      code: "custom",
      message: "Tour format must be Long Trails or Short Trails",
    });

    return z.NEVER;
  }

  return normalizedValue;
});
const codePattern = /^[A-Za-z0-9_-]+$/;
const requiredTextField = (fieldName: string, max: number) =>
  z.string().trim().min(1, `${fieldName} is required`).max(max);
const requiredCodeField = (fieldName: string, max: number) =>
  requiredTextField(fieldName, max)
    .regex(
      codePattern,
      `${fieldName} can contain letters, numbers, hyphens, and underscores only`
    )
    .transform((value) => value.toUpperCase());
const optionalCodeField = (fieldName: string, max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(
      /^[A-Za-z0-9_-]*$/,
      `${fieldName} can contain letters, numbers, hyphens, and underscores only`
    )
    .default("")
    .transform((value) => value.toUpperCase());
const nonNegativeNumberField = (fieldName: string, max: number) =>
  z.coerce.number().min(0, `${fieldName} cannot be negative`).max(max).default(0);
const requiredDateField = (fieldName: string) =>
  z
    .string()
    .trim()
    .min(1, `${fieldName} is required`)
    .refine(
      (value) => !Number.isNaN(new Date(value).getTime()),
      `${fieldName} must be a valid date`
    )
    .transform((value) => new Date(value));
const optionalDateField = (fieldName: string) =>
  z
    .union([z.string(), z.date(), z.null(), z.undefined()])
    .transform((value, context) => {
      if (value === null || value === undefined || value === "") {
        return null;
      }

      const date = value instanceof Date ? value : new Date(value.trim());

      if (Number.isNaN(date.getTime())) {
        context.addIssue({
          code: "custom",
          message: `${fieldName} must be a valid date`,
        });

        return z.NEVER;
      }

      return date;
    });
const tourUploadDirectory = path.resolve(
  process.cwd(),
  process.env.UPLOAD_PATH || "./storage",
  "tours"
);
const imageMimeExtensions: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
};
const videoMimeExtensions: Record<string, string> = {
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
};
const tourUploadMimeExtensions: Record<string, string> = {
  ...imageMimeExtensions,
  ...videoMimeExtensions,
};

mkdirSync(tourUploadDirectory, { recursive: true });

function createSafeFileName(file: Express.Multer.File): string {
  const baseName =
    path
      .basename(file.originalname, path.extname(file.originalname))
      .replace(/[^a-z0-9_-]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "tour";
  const extension =
    tourUploadMimeExtensions[file.mimetype] ||
    path.extname(file.originalname).toLowerCase() ||
    ".jpg";
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  return `${baseName}-${suffix}${extension}`;
}

function getUploadUrl(file: Express.Multer.File): string {
  return `/uploads/tours/${file.filename}`;
}

export const tourMediaUpload = multer({
  storage: multer.diskStorage({
    destination: (_request, _file, callback) => {
      callback(null, tourUploadDirectory);
    },
    filename: (_request, file, callback) => {
      callback(null, createSafeFileName(file));
    },
  }),
  fileFilter: (_request, file, callback) => {
    const allowedMimeExtensions =
      file.fieldname === "video" ? videoMimeExtensions : imageMimeExtensions;

    if (file.mimetype in allowedMimeExtensions) {
      callback(null, true);
      return;
    }

    const message =
      file.fieldname === "video"
        ? "Only MP4, MOV, and WebM videos are allowed"
        : "Only JPG, PNG, WebP, and GIF images are allowed";

    callback(new HttpError(400, message));
  },
  limits: {
    fileSize: 50 * 1024 * 1024,
  },
});

const stringListSchema = z
  .array(z.string().trim().min(1).max(300))
  .max(50)
  .default([])
  .transform((values) => Array.from(new Set(values)));
const mediaListSchema = z
  .array(z.string().trim().min(1).max(500))
  .default([])
  .transform((values) => Array.from(new Set(values)));
const paymentPolicySchema = z.array(
  z.object({
    condition: textField(300),
    payment: textField(300),
  })
).max(50).default([]);
const cancellationPolicySchema = z.array(
  z.object({
    days: textField(120),
    charge: textField(120),
  })
).max(50).default([]);
const needToKnowSchema = z.array(
  z.object({
    heading: textField(140),
    items: stringListSchema,
  })
).max(50).default([]);
const destinationIdsSchema = z
  .preprocess((value) => {
    if (Array.isArray(value)) {
      return value.filter(
        (item) => typeof item !== "string" || item.trim().length > 0
      );
    }

    if (typeof value === "string") {
      return value
        .split(/[\n,]/)
        .map((item) => item.trim())
        .filter(Boolean);
    }

    return [];
  }, z.array(requiredCodeField("Destination ID", 40)).max(50))
  .default([])
  .transform((values) => Array.from(new Set(values)));

const tourPayloadSchema = z
  .object({
    tourId: optionalCodeField("Tour ID", 40),
    tourName: requiredTextField("Tour name", 140),
    tourType: requiredTextField("Tour type", 80),
    tourFormat: tourFormatField,
    destinationId: optionalCodeField("Destination ID", 40),
    destinationIds: destinationIdsSchema,
    durationDn: requiredTextField("Duration (D/N)", 40),
    category: textField(100),
    isBestseller: z.boolean().default(false),
    difficulty: textField(80),
    bestSeason: textField(120),
    description: textField(3000),
    inclusions: stringListSchema,
    exclusions: stringListSchema,
    flightDetails: stringListSchema,
    accommodationDetails: stringListSchema,
    reportingAndDropping: stringListSchema,
    paymentPolicy: paymentPolicySchema,
    cancellationPolicy: cancellationPolicySchema,
    needToKnow: needToKnowSchema,
    expertId: optionalCodeField("Expert ID", 40),
    notes: textField(1000),
    thumbnailImage: textField(500),
    bannerImage: textField(500),
    galleryImages: mediaListSchema,
    video: textField(500),
    travelRouteVideo: textField(500).refine((value) => {
      if (!value) return true;
      try {
        const url = new URL(value);
        const host = url.hostname.replace(/^www\./, "");
        if (!["https:", "http:"].includes(url.protocol)) return false;
        const videoId = host === "youtu.be"
          ? url.pathname.split("/")[1]
          : ["youtube.com", "m.youtube.com", "youtube-nocookie.com"].includes(host)
            ? url.pathname === "/watch" ? url.searchParams.get("v")
              : /^\/(embed|shorts|live)\//.test(url.pathname) ? url.pathname.split("/")[2] : ""
            : "";
        return /^[A-Za-z0-9_-]{11}$/.test(videoId || "");
      } catch { return false; }
    }, "Enter a valid YouTube video link"),
    exCity: textField(120),
  })
  .transform((payload, context) => {
    const destinationIds = Array.from(
      new Set([payload.destinationId, ...payload.destinationIds].filter(Boolean))
    );

    if (destinationIds.length === 0) {
      context.addIssue({
        code: "custom",
        path: ["destinationIds"],
        message: "At least one destination is required",
      });

      return z.NEVER;
    }

    return {
      ...payload,
      destinationId: destinationIds[0],
      destinationIds,
    };
  });

const childPricingRulePayloadSchema = z
  .object({
    minAge: z.coerce.number().int().min(0).max(120),
    maxAge: z.coerce.number().int().min(0).max(120),
    allowExtraBed: z.coerce.boolean().default(true),
    allowWithoutExtraBed: z.coerce.boolean().default(true),
  })
  .superRefine((rule, context) => {
    if (rule.maxAge < rule.minAge) {
      context.addIssue({
        code: "custom",
        path: ["maxAge"],
        message: "Maximum age must be greater than or equal to minimum age",
      });
    }
  });

const roomPolicyPayloadSchema = z
  .object({
    allowChildBedSharing: z.coerce.boolean().default(true),
    maxChildrenWithoutExtraBedPerRoom: z.coerce
      .number()
      .int()
      .min(0)
      .max(10)
      .default(1),
    allowExtraBed: z.coerce.boolean().default(true),
    allowChildSingleRoom: z.coerce.boolean().default(false),
  })
  .default({
    allowChildBedSharing: true,
    maxChildrenWithoutExtraBedPerRoom: 1,
    allowExtraBed: true,
    allowChildSingleRoom: false,
  });

const tourDeparturePayloadSchema = z
  .object({
    departureId: requiredTextField("Departure ID", 40)
      .regex(
        /^[A-Za-z0-9_-]+$/,
        "Departure ID can contain letters, numbers, hyphens, and underscores only"
      )
      .transform((value) => value.toUpperCase()),
    tourId: requiredCodeField("Tour ID", 40),
    destinationId: optionalCodeField("Destination ID", 40),
    departureDate: optionalDateField("Departure date"),
    returnDate: optionalDateField("Return date"),
    totalSeats: nonNegativeNumberField("Total seats", 100000).optional(),
    seatsAvailable: nonNegativeNumberField("Seats available", 100000),
    priceAdult: nonNegativeNumberField("Adult price", 100000000),
    priceExtraBed: nonNegativeNumberField("Extra bed price", 100000000),
    priceChildWithoutExtraBed: nonNegativeNumberField(
      "Child without extra bed price",
      100000000
    ),
    singleOccupancy: nonNegativeNumberField(
      "Single occupancy price",
      100000000
    ),
    depositType: z.enum(depositTypes).default("fixed"),
    depositValue: nonNegativeNumberField("Deposit value", 100000000),
    depositAppliesTo: z.enum(depositAppliesToValues).default("per_person"),
    balanceDueDaysBefore: nonNegativeNumberField(
      "Balance due days before",
      3650
    ),
    earlyBirdOffer: z
      .union([z.string(), z.null(), z.undefined()])
      .transform((value) => {
        const offer = typeof value === "string" ? value.trim() : "";

        return offer && offer.toUpperCase() !== "NIL" ? offer : null;
      }),
    bookingDeadline: optionalDateField("Booking deadline"),
    status: z.enum(departureStatuses).default("scheduled"),
    childPricingRules: z.array(childPricingRulePayloadSchema).default([]),
    roomPolicy: roomPolicyPayloadSchema,
  })
  .superRefine((payload, context) => {
    const validation = validateDepartureSchedule(payload);

    validation.errors.forEach((message) => {
      context.addIssue({
        code: "custom",
        path: ["departureDate"],
        message,
      });
    });
  });

type TourDeparturePayloadInput = z.infer<typeof tourDeparturePayloadSchema>;

const tourItineraryDayPayloadSchema = z.object({
  dayNumber: z.coerce.number().int().min(1).max(365),
  title: requiredTextField("Day title", 140),
  summary: textField(1000),
  placesVisited: stringListSchema,
  hotels: textField(240),
  walkingDifficulty: textField(240),
  meals: textField(400),
});

const tourItineraryPayloadSchema = z.object({
  tourId: requiredCodeField("Tour ID", 40),
  itinerarySummary: requiredTextField("Itinerary summary", 3000),
  days: z.array(tourItineraryDayPayloadSchema).min(1).max(365),
});

function parseRequestBody<TSchema extends z.ZodType>(
  schema: TSchema,
  body: unknown
): z.infer<TSchema> {
  const result = schema.safeParse(body);

  if (!result.success) {
    throw new HttpError(
      400,
      "Validation failed",
      result.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      }))
    );
  }

  return result.data;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: number }).code === 11000
  );
}

function isCastError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: string }).name === "CastError"
  );
}

function normalizeDestinationIds(...sources: Array<string | string[] | undefined>) {
  return Array.from(
    new Set(
      sources
        .flatMap((source) => (Array.isArray(source) ? source : [source]))
        .map((destinationId) => destinationId?.trim().toUpperCase() || "")
        .filter(Boolean)
    )
  );
}

function getTourDestinationIds(tour: Pick<TourDocument, "destinationId" | "destinationIds">) {
  return normalizeDestinationIds(tour.destinationId, tour.destinationIds);
}

function formatTour(tour: TourDocument) {
  const destinationIds = getTourDestinationIds(tour);

  return {
    id: tour._id.toString(),
    tourId: tour.tourId,
    tourName: tour.tourName,
    tourType: tour.tourType,
    tourFormat: normalizeTourFormat(tour.tourFormat || ""),
    destinationId: destinationIds[0] || tour.destinationId,
    destinationIds,
    durationDn: tour.durationDn,
    category: tour.category,
    isBestseller: tour.isBestseller || false,
    difficulty: tour.difficulty,
    bestSeason: tour.bestSeason,
    description: tour.description,
    inclusions: tour.inclusions,
    exclusions: tour.exclusions,
    flightDetails: tour.flightDetails || [],
    accommodationDetails: tour.accommodationDetails || [],
    reportingAndDropping: tour.reportingAndDropping || [],
    paymentPolicy: tour.paymentPolicy || [],
    cancellationPolicy: tour.cancellationPolicy || [],
    needToKnow: tour.needToKnow || [],
    expertId: tour.expertId,
    notes: tour.notes,
    thumbnailImage: tour.thumbnailImage || "",
    bannerImage: tour.bannerImage,
    galleryImages: tour.galleryImages,
    video: tour.video,
    travelRouteVideo: tour.travelRouteVideo || "",
    exCity: tour.exCity || "",
    createdAt: tour.createdAt,
    updatedAt: tour.updatedAt,
  };
}

type DepartureSeatCounts = {
  filledSeats: number;
  reservedSeats: number;
};

function normalizeSeatCount(value: number | undefined) {
  return Math.max(0, Math.trunc(value || 0));
}

function formatTourDeparture(
  departure: TourDepartureDocument,
  seatCounts?: DepartureSeatCounts
) {
  const normalizedFilledSeats = normalizeSeatCount(seatCounts?.filledSeats);
  const normalizedReservedSeats = Math.max(
    normalizedFilledSeats,
    normalizeSeatCount(seatCounts?.reservedSeats)
  );
  const totalSeats = Math.max(
    normalizeSeatCount(departure.totalSeats),
    normalizedFilledSeats,
    departure.seatsAvailable + normalizedReservedSeats
  );
  const seatsAvailable = Math.max(0, departure.seatsAvailable);

  return {
    id: departure._id.toString(),
    departureId: departure.departureId,
    tourId: departure.tourId,
    destinationId: departure.destinationId || "",
    departureDate: departure.departureDate,
    returnDate: departure.returnDate,
    seatsAvailable,
    filledSeats: normalizedFilledSeats,
    totalSeats,
    priceAdult: departure.priceAdult,
    priceExtraBed: departure.priceExtraBed,
    priceChildWithoutExtraBed: departure.priceChildWithoutExtraBed,
    singleOccupancy: departure.singleOccupancy,
    depositType: departure.depositType,
    depositValue: departure.depositValue,
    depositAppliesTo: departure.depositAppliesTo,
    balanceDueDaysBefore: departure.balanceDueDaysBefore,
    earlyBirdOffer: departure.earlyBirdOffer,
    bookingDeadline: departure.bookingDeadline,
    status: departure.status,
    childPricingRules: departure.childPricingRules.map((rule) => ({
      minAge: rule.minAge,
      maxAge: rule.maxAge,
      allowExtraBed: rule.allowExtraBed,
      allowWithoutExtraBed: rule.allowWithoutExtraBed,
    })),
    roomPolicy: {
      allowChildBedSharing:
        departure.roomPolicy?.allowChildBedSharing ?? true,
      maxChildrenWithoutExtraBedPerRoom:
        departure.roomPolicy?.maxChildrenWithoutExtraBedPerRoom ?? 1,
      allowExtraBed: departure.roomPolicy?.allowExtraBed ?? true,
      allowChildSingleRoom:
        departure.roomPolicy?.allowChildSingleRoom ?? false,
    },
    createdAt: departure.createdAt,
    updatedAt: departure.updatedAt,
  };
}

async function getSeatCountsByDepartureId(departureIds: string[]) {
  if (departureIds.length === 0) {
    return new Map<string, DepartureSeatCounts>();
  }

  const now = new Date();
  const bookingSeatCounts = await Booking.aggregate<{
    _id: string;
    filledSeats: number;
    reservedSeats: number;
  }>([
    {
      $match: {
        $or: [
          { departureId: { $in: departureIds } },
          { "pricingSnapshot.departureId": { $in: departureIds } },
        ],
      },
    },
    {
      $project: {
        departureId: {
          $cond: [
            {
              $gt: [
                {
                  $strLenCP: {
                    $ifNull: ["$departureId", ""],
                  },
                },
                0,
              ],
            },
            "$departureId",
            "$pricingSnapshot.departureId",
          ],
        },
        totalGuest: 1,
        heldSeatCount: 1,
        isPaid: {
          $and: [
            { $eq: ["$paymentStatus", "paid"] },
            { $gt: ["$amountPaid", 0] },
            { $not: [{ $in: ["$bookingStatus", ["cancelled", "expired"]] }] },
          ],
        },
        isActiveHold: {
          $and: [
            { $ne: ["$paymentStatus", "paid"] },
            { $eq: ["$bookingStatus", "payment_pending"] },
            { $gt: ["$heldSeatCount", 0] },
            { $gt: ["$holdExpiresAt", now] },
          ],
        },
      },
    },
    {
      $match: {
        departureId: { $in: departureIds },
      },
    },
    {
      $group: {
        _id: "$departureId",
        filledSeats: {
          $sum: {
            $cond: ["$isPaid", "$totalGuest", 0],
          },
        },
        reservedSeats: {
          $sum: {
            $cond: [
              "$isPaid",
              "$totalGuest",
              {
                $cond: ["$isActiveHold", "$heldSeatCount", 0],
              },
            ],
          },
        },
      },
    },
  ]);
  const orphanPaymentSessionSeatCounts = await BookingPaymentSession.aggregate<{
    _id: string;
    reservedSeats: number;
  }>([
    {
      $match: {
        status: "pending",
        "bookingDraft.departureId": { $in: departureIds },
      },
    },
    {
      $lookup: {
        from: "bookings",
        let: {
          bookingId: "$bookingId",
          orderId: "$razorpayOrderId",
        },
        pipeline: [
          {
            $match: {
              $expr: {
                $or: [
                  { $eq: ["$_id", "$$bookingId"] },
                  { $eq: ["$paymentOrderId", "$$orderId"] },
                ],
              },
            },
          },
          {
            $limit: 1,
          },
        ],
        as: "booking",
      },
    },
    {
      $match: {
        booking: { $eq: [] },
      },
    },
    {
      $group: {
        _id: "$bookingDraft.departureId",
        reservedSeats: { $sum: "$bookingDraft.totalGuest" },
      },
    },
  ]);

  const seatCountsByDepartureId = new Map<string, DepartureSeatCounts>();

  bookingSeatCounts.forEach((item) => {
    seatCountsByDepartureId.set(item._id, {
      filledSeats: normalizeSeatCount(item.filledSeats),
      reservedSeats: normalizeSeatCount(item.reservedSeats),
    });
  });

  orphanPaymentSessionSeatCounts.forEach((item) => {
    const currentCounts = seatCountsByDepartureId.get(item._id) || {
      filledSeats: 0,
      reservedSeats: 0,
    };

    seatCountsByDepartureId.set(item._id, {
      ...currentCounts,
      reservedSeats:
        currentCounts.reservedSeats + normalizeSeatCount(item.reservedSeats),
    });
  });

  return seatCountsByDepartureId;
}

function formatTourItinerary(itinerary: TourItineraryDocument) {
  return {
    id: itinerary._id.toString(),
    tourId: itinerary.tourId,
    itinerarySummary: itinerary.itinerarySummary,
    days: itinerary.days.map((day) => ({
      dayNumber: day.dayNumber,
      title: day.title,
      summary: day.summary,
      placesVisited: day.placesVisited,
      hotels: day.hotels,
      walkingDifficulty: day.walkingDifficulty,
      meals: day.meals,
    })),
    createdAt: itinerary.createdAt,
    updatedAt: itinerary.updatedAt,
  };
}

async function assertDestinationsExist(destinationIds: string[]): Promise<void> {
  const normalizedDestinationIds = normalizeDestinationIds(destinationIds);

  if (normalizedDestinationIds.length === 0) {
    throw new HttpError(400, "At least one destination is required");
  }

  const destinations = await Destination.find({
    destinationId: { $in: normalizedDestinationIds },
  })
    .select({ destinationId: 1 })
    .lean();
  const existingDestinationIds = new Set(
    destinations.map((destination) => destination.destinationId)
  );
  const missingDestinationIds = normalizedDestinationIds.filter(
    (destinationId) => !existingDestinationIds.has(destinationId)
  );

  if (missingDestinationIds.length > 0) {
    throw new HttpError(
      400,
      `Destination ID ${missingDestinationIds.join(", ")} does not exist`
    );
  }
}

async function getLinkedTour(tourId: string, tourModel = Tour): Promise<TourDocument> {
  const tour = await tourModel.findOne({ tourId });

  if (!tour) {
    throw new HttpError(400, `Tour ID ${tourId} does not exist`);
  }

  return tour;
}

async function createLinkedDeparturePayload(
  payload: TourDeparturePayloadInput,
  tourModel = Tour
): Promise<TourDeparturePayloadInput & { destinationId: string }> {
  const { tourId, destinationId } = payload;
  const tour = await getLinkedTour(tourId, tourModel);
  const issues = validateDepartureOffer(payload, tour.durationDn);
  if (issues.length) throw new HttpError(400, issues[0].message, issues);
  const linkedDestinationIds = getTourDestinationIds(tour);
  const linkedDestinationId = destinationId || linkedDestinationIds[0] || "";

  await assertDestinationsExist(linkedDestinationIds);

  if (destinationId && !linkedDestinationIds.includes(destinationId)) {
    throw new HttpError(
      400,
      `Destination ID ${destinationId} is not linked to Tour ID ${tourId}`
    );
  }

  return {
    ...payload,
    destinationId: linkedDestinationId,
    totalSeats: Math.max(
      normalizeSeatCount(payload.totalSeats),
      normalizeSeatCount(payload.seatsAvailable)
    ),
  };
}

function sameStringSet(left: string[], right: string[]) {
  if (left.length !== right.length) {
    return false;
  }

  const rightSet = new Set(right);

  return left.every((value) => rightSet.has(value));
}

export async function listTours(
  request: Request,
  response: Response
): Promise<void> {
  const { Tour } = getScopedTourModels(request);
  const search =
    typeof request.query.search === "string" ? request.query.search.trim() : "";
  const destinationId =
    typeof request.query.destinationId === "string"
      ? request.query.destinationId.trim().toUpperCase()
      : "";
  const filterClauses: Record<string, unknown>[] = [];

  if (search) {
    filterClauses.push({
      $or: [
        { tourId: new RegExp(search, "i") },
        { tourName: new RegExp(search, "i") },
        { tourType: new RegExp(search, "i") },
        { destinationId: new RegExp(search, "i") },
        { destinationIds: new RegExp(search, "i") },
        { category: new RegExp(search, "i") },
        { difficulty: new RegExp(search, "i") },
        { bestSeason: new RegExp(search, "i") },
        { expertId: new RegExp(search, "i") },
      ],
    });
  }

  if (destinationId) {
    filterClauses.push({
      $or: [{ destinationId }, { destinationIds: destinationId }],
    });
  }

  const filters =
    filterClauses.length > 0 ? { $and: filterClauses } : {};

  const isAdminList = (request.baseUrl || "").includes("/admin/");
  const query = Tour.find(filters);
  if (isAdminList) query.sort({ tourId: 1 }).collation({ locale: "en", numericOrdering: true });
  else query.sort({ createdAt: -1 });
  const tours = await query.limit(200);
  const tourTypeOptions = defaultTourTypeOptions;
  const tourFormatOptions = defaultTourFormatOptions;

  response.status(200).json({
    success: true,
    message: "Tours fetched successfully",
    data: {
      tours: tours.map(formatTour),
      tourTypeOptions,
      tourFormatOptions,
      ...(isAdminList ? { nextTourId: await previewNextTourId(Tour) } : {}),
    },
  });
}

export async function createTour(
  request: Request,
  response: Response
): Promise<void> {
  const { Tour } = getScopedTourModels(request);
  const payload = parseRequestBody(tourPayloadSchema, request.body);

  try {
    await assertDestinationsExist(payload.destinationIds);

    payload.tourId = await allocateTourId(Tour);
    const tour = await Tour.create(payload);

    response.status(201).json({
      success: true,
      message: "Tour created successfully",
      data: {
        tour: formatTour(tour),
      },
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new HttpError(409, "Tour ID already exists");
    }

    throw error;
  }
}

export async function updateTour(
  request: Request,
  response: Response
): Promise<void> {
  const { Tour, TourDeparture, TourItinerary } = getScopedTourModels(request);
  const payload = parseRequestBody(tourPayloadSchema, request.body);

  try {
    await assertDestinationsExist(payload.destinationIds);

    const existingTour = await Tour.findById(request.params.id);

    if (!existingTour) {
      throw new HttpError(404, "Tour not found");
    }

    if (payload.tourId && payload.tourId !== existingTour.tourId) {
      throw new HttpError(400, "Tour ID cannot be changed");
    }
    payload.tourId = existingTour.tourId;

    const tour = await Tour.findByIdAndUpdate(request.params.id, payload, {
      returnDocument: "after",
      runValidators: true,
    });

    if (!tour) {
      throw new HttpError(404, "Tour not found");
    }

    if (!isCustomiseTourRequest(request)) queueTourUpdate("tour", existingTour, tour);
    const existingDestinationIds = getTourDestinationIds(existingTour);
    const nextDestinationIds = getTourDestinationIds(tour);

    if (
      existingTour.tourId !== tour.tourId ||
      !sameStringSet(existingDestinationIds, nextDestinationIds)
    ) {
      await Promise.all([
        TourDeparture.updateMany(
          { tourId: existingTour.tourId },
          {
            $set: {
              tourId: tour.tourId,
            },
          }
        ),
        ...(isCustomiseTourRequest(request) ? [] : [Booking.updateMany(
          { tourId: existingTour.tourId },
          {
            $set: {
              tourId: tour.tourId,
            },
          }
        )]),
        TourItinerary.updateMany(
          { tourId: existingTour.tourId },
          {
            $set: {
              tourId: tour.tourId,
            },
          }
        ),
      ]);
      await TourDeparture.updateMany(
        {
          tourId: tour.tourId,
          destinationId: { $nin: nextDestinationIds },
        },
        {
          $set: {
            destinationId: tour.destinationId,
          },
        }
      );
    }

    response.status(200).json({
      success: true,
      message: "Tour updated successfully",
      data: {
        tour: formatTour(tour),
      },
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new HttpError(409, "Tour ID already exists");
    }

    if (isCastError(error)) {
      throw new HttpError(400, "Invalid tour ID");
    }

    throw error;
  }
}

export async function deleteTour(
  request: Request,
  response: Response
): Promise<void> {
  const { Tour } = getScopedTourModels(request);
  try {
    const tour = await Tour.findByIdAndDelete(request.params.id);

    if (!tour) {
      throw new HttpError(404, "Tour not found");
    }

    response.status(200).json({
      success: true,
      message: "Tour deleted successfully",
      data: {
        tour: formatTour(tour),
      },
    });
  } catch (error) {
    if (isCastError(error)) {
      throw new HttpError(400, "Invalid tour ID");
    }

    throw error;
  }
}

export async function uploadTourMedia(
  request: Request,
  response: Response
): Promise<void> {
  const files = request.files as
    | {
        thumbnailImage?: Express.Multer.File[];
        bannerImage?: Express.Multer.File[];
        galleryImages?: Express.Multer.File[];
        video?: Express.Multer.File[];
      }
    | undefined;
  const thumbnailImage = files?.thumbnailImage?.[0]
    ? getUploadUrl(files.thumbnailImage[0])
    : "";
  const bannerImage = files?.bannerImage?.[0]
    ? getUploadUrl(files.bannerImage[0])
    : "";
  const galleryImages = (files?.galleryImages || []).map(getUploadUrl);
  const video = files?.video?.[0] ? getUploadUrl(files.video[0]) : "";

  if (!thumbnailImage && !bannerImage && galleryImages.length === 0 && !video) {
    throw new HttpError(400, "Please select at least one file to upload");
  }

  response.status(201).json({
    success: true,
    message: "Media uploaded successfully",
    data: {
      thumbnailImage,
      bannerImage,
      galleryImages,
      video,
    },
  });
}

export async function listTourItineraries(
  request: Request,
  response: Response
): Promise<void> {
  const { TourItinerary } = getScopedTourModels(request);
  const search =
    typeof request.query.search === "string" ? request.query.search.trim() : "";
  const tourId =
    typeof request.query.tourId === "string"
      ? request.query.tourId.trim().toUpperCase()
      : "";
  const filters: Record<string, unknown> = {};

  if (search) {
    filters.$or = [
      { tourId: new RegExp(search, "i") },
      { itinerarySummary: new RegExp(search, "i") },
      { "days.title": new RegExp(search, "i") },
      { "days.summary": new RegExp(search, "i") },
      { "days.placesVisited": new RegExp(search, "i") },
      { "days.hotels": new RegExp(search, "i") },
      { "days.walkingDifficulty": new RegExp(search, "i") },
      { "days.meals": new RegExp(search, "i") },
    ];
  }

  if (tourId) {
    filters.tourId = tourId;
  }

  const itineraries = await TourItinerary.find(filters)
    .sort({ updatedAt: -1, createdAt: -1 })
    .limit(200);

  response.status(200).json({
    success: true,
    message: "Tour itineraries fetched successfully",
    data: {
      itineraries: itineraries.map(formatTourItinerary),
    },
  });
}

export async function createTourItinerary(
  request: Request,
  response: Response
): Promise<void> {
  const { Tour, TourItinerary } = getScopedTourModels(request);
  const payload = parseRequestBody(tourItineraryPayloadSchema, request.body);

  try {
    await getLinkedTour(payload.tourId, Tour);

    const itinerary = await TourItinerary.create(payload);

    response.status(201).json({
      success: true,
      message: "Tour itinerary created successfully",
      data: {
        itinerary: formatTourItinerary(itinerary),
      },
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new HttpError(409, "Tour itinerary already exists");
    }

    throw error;
  }
}

export async function updateTourItinerary(
  request: Request,
  response: Response
): Promise<void> {
  const { Tour, TourItinerary } = getScopedTourModels(request);
  const payload = parseRequestBody(tourItineraryPayloadSchema, request.body);

  try {
    await getLinkedTour(payload.tourId, Tour);

    const beforeNotificationUpdate = await TourItinerary.findById(request.params.id);
    const itinerary = await TourItinerary.findByIdAndUpdate(
      request.params.id,
      payload,
      {
        returnDocument: "after",
        runValidators: true,
      }
    );

    if (!itinerary) {
      throw new HttpError(404, "Tour itinerary not found");
    }

    if (beforeNotificationUpdate && !isCustomiseTourRequest(request)) queueTourUpdate("itinerary", beforeNotificationUpdate, itinerary);
    response.status(200).json({
      success: true,
      message: "Tour itinerary updated successfully",
      data: {
        itinerary: formatTourItinerary(itinerary),
      },
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new HttpError(409, "Tour itinerary already exists");
    }

    if (isCastError(error)) {
      throw new HttpError(400, "Invalid tour itinerary ID");
    }

    throw error;
  }
}

export async function deleteTourItinerary(
  request: Request,
  response: Response
): Promise<void> {
  const { TourItinerary } = getScopedTourModels(request);
  try {
    const itinerary = await TourItinerary.findByIdAndDelete(request.params.id);

    if (!itinerary) {
      throw new HttpError(404, "Tour itinerary not found");
    }

    response.status(200).json({
      success: true,
      message: "Tour itinerary deleted successfully",
      data: {
        itinerary: formatTourItinerary(itinerary),
      },
    });
  } catch (error) {
    if (isCastError(error)) {
      throw new HttpError(400, "Invalid tour itinerary ID");
    }

    throw error;
  }
}

export async function listTourDepartures(
  request: Request,
  response: Response
): Promise<void> {
  return respondWithTourDepartures(request, response, false);
}

export async function listPublicTourDepartures(
  request: Request,
  response: Response
): Promise<void> {
  return respondWithTourDepartures(request, response, true);
}

async function respondWithTourDepartures(
  request: Request,
  response: Response,
  publicOnly: boolean
): Promise<void> {
  const { Tour, TourDeparture } = getScopedTourModels(request);
  const now = new Date();
  const search =
    typeof request.query.search === "string" ? request.query.search.trim() : "";
  const tourId =
    typeof request.query.tourId === "string"
      ? request.query.tourId.trim().toUpperCase()
      : "";
  const destinationId =
    typeof request.query.destinationId === "string"
      ? request.query.destinationId.trim().toUpperCase()
      : "";
  const filters: Record<string, unknown> = {};

  if (search) {
    filters.$or = [
      { departureId: new RegExp(search, "i") },
      { tourId: new RegExp(search, "i") },
      { destinationId: new RegExp(search, "i") },
      { depositType: new RegExp(search, "i") },
      { earlyBirdOffer: new RegExp(search, "i") },
    ];
  }

  if (tourId) {
    filters.tourId = tourId;
  }

  if (destinationId) {
    filters.destinationId = destinationId;
  }

  if (publicOnly) {
    // Apply the date boundary before the limit so old records cannot crowd out live dates.
    filters.$and = [{ $or: [
      { status: "scheduled", departureDate: { $gte: new Date(`${travelDay(now)}T00:00:00+05:30`) } },
      { status: "coming_soon", departureDate: null, returnDate: null },
    ] }];
  }

  const departures = await TourDeparture.find(filters)
    .sort({ departureDate: 1, createdAt: -1 })
    .limit(300);
  const seatCountsByDepartureId = isCustomiseTourRequest(request) ? new Map() : await getSeatCountsByDepartureId(
    departures.map((departure) => departure.departureId)
  );
  const linkedTours = await Tour.find({ tourId: { $in: departures.map(departure => departure.tourId) } })
    .select({ tourId: 1, durationDn: 1 }).lean();
  const durationByTour = new Map(linkedTours.map(tour => [tour.tourId, tour.durationDn]));
  const visibleDepartures = publicOnly
    ? departures.filter(departure => durationByTour.has(departure.tourId) &&
        (departure.status === "coming_soon"
          ? !departure.departureDate && !departure.returnDate
          : departure.status === "scheduled" && travelDay(departure.departureDate) >= travelDay(now)) &&
        validateDepartureOffer(departure, durationByTour.get(departure.tourId), now).length === 0)
    : departures;

  if (publicOnly) response.setHeader("Cache-Control", "no-store");

  response.status(200).json({
    success: true,
    message: "Tour departures fetched successfully",
    data: {
      departures: visibleDepartures.map((departure) => ({
        ...formatTourDeparture(
          departure,
          seatCountsByDepartureId.get(departure.departureId)
        ),
        validationErrors: validateDepartureOffer(departure, durationByTour.get(departure.tourId), now, !publicOnly),
      })),
    },
  });
}

export async function createTourDeparture(
  request: Request,
  response: Response
): Promise<void> {
  const { Tour, TourDeparture } = getScopedTourModels(request);
  const payload = parseRequestBody(tourDeparturePayloadSchema, isCustomiseTourRequest(request)
    ? { ...request.body, totalSeats: 0, seatsAvailable: 0 } : request.body);

  try {
    const linkedPayload = await createLinkedDeparturePayload(payload, Tour);

    const departure = await TourDeparture.create(linkedPayload);

    response.status(201).json({
      success: true,
      message: "Tour departure created successfully",
      data: {
        departure: formatTourDeparture(departure),
      },
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new HttpError(409, "Departure ID already exists");
    }

    throw error;
  }
}

export async function updateTourDeparture(
  request: Request,
  response: Response
): Promise<void> {
  const { Tour, TourDeparture } = getScopedTourModels(request);
  const payload = parseRequestBody(tourDeparturePayloadSchema, isCustomiseTourRequest(request)
    ? { ...request.body, totalSeats: 0, seatsAvailable: 0 } : request.body);

  try {
    const linkedPayload = await createLinkedDeparturePayload(payload, Tour);

    const beforeNotificationUpdate = await TourDeparture.findById(request.params.id);
    const departure = await TourDeparture.findByIdAndUpdate(
      request.params.id,
      linkedPayload,
      {
        returnDocument: "after",
        runValidators: true,
      }
    );

    if (!departure) {
      throw new HttpError(404, "Tour departure not found");
    }

    if (beforeNotificationUpdate && !isCustomiseTourRequest(request)) queueTourUpdate("departure", beforeNotificationUpdate, departure);
    response.status(200).json({
      success: true,
      message: "Tour departure updated successfully",
      data: {
        departure: formatTourDeparture(departure),
      },
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new HttpError(409, "Departure ID already exists");
    }

    if (isCastError(error)) {
      throw new HttpError(400, "Invalid tour departure ID");
    }

    throw error;
  }
}

export async function deleteTourDeparture(
  request: Request,
  response: Response
): Promise<void> {
  const { TourDeparture } = getScopedTourModels(request);
  try {
    const departure = await TourDeparture.findByIdAndDelete(request.params.id);

    if (!departure) {
      throw new HttpError(404, "Tour departure not found");
    }

    response.status(200).json({
      success: true,
      message: "Tour departure deleted successfully",
      data: {
        departure: formatTourDeparture(departure),
      },
    });
  } catch (error) {
    if (isCastError(error)) {
      throw new HttpError(400, "Invalid tour departure ID");
    }

    throw error;
  }
}
