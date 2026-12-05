import { resolveDestinationMapContent } from "../services/destination-map.service";
import { mkdirSync } from "node:fs";
import path from "node:path";

import type { Request, Response } from "express";
import multer from "multer";
import { z } from "zod";
import { destinationPageContentSchema, getDestinationPageContent } from "../services/destination-page-content";

import {
  Destination,
  DestinationType,
  type DestinationDocument,
} from "../models/destination.model";
import { HttpError } from "../utils/httpError";
import { TourIdCounter } from "../models/tourIdCounter.model";

// Reuse the sequence store with an independent key for destinations.
const destinationCounterKey = "Destination";
const destinationIdPattern = /^(?:AT-)?(?:DEST|DST|DESTINATION)-?([0-9]+)$/i;

function formatDestinationId(value: number) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error("Destination ID could not be generated");
  return `DEST${String(value).padStart(3, "0")}`;
}

async function highestDestinationNumber() {
  let highest = 0;
  const destinations = Destination.find({ destinationId: destinationIdPattern }).select("destinationId").lean().cursor();
  for await (const destination of destinations) {
    const number = Number(destination.destinationId.match(destinationIdPattern)?.[1]);
    if (Number.isSafeInteger(number)) highest = Math.max(highest, number);
  }
  return highest;
}

export async function previewNextDestinationId() {
  const [highest, counter] = await Promise.all([highestDestinationNumber(), TourIdCounter.findById(destinationCounterKey).lean()]);
  return formatDestinationId(Math.max(highest, counter?.value || 0) + 1);
}

export async function allocateDestinationId() {
  const highest = await highestDestinationNumber();
  const filter = { _id: destinationCounterKey };
  try {
    await TourIdCounter.updateOne(filter, { $max: { value: highest } }, { upsert: true });
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    await TourIdCounter.updateOne(filter, { $max: { value: highest } });
  }
  const counter = await TourIdCounter.findOneAndUpdate(filter, { $inc: { value: 1 } }, { returnDocument: "after" });
  if (!counter) throw new Error("Destination ID could not be generated");
  return formatDestinationId(counter.value);
}

const textField = (max: number) => z.string().trim().max(max).default("");
const requiredTextField = (fieldName: string, max: number) =>
  z.string().trim().min(1, `${fieldName} is required`).max(max);
const destinationUploadDirectory = path.resolve(
  process.cwd(),
  process.env.UPLOAD_PATH || "./storage",
  "destinations"
);
const imageMimeExtensions: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
};

mkdirSync(destinationUploadDirectory, { recursive: true });

function createSafeFileName(file: Express.Multer.File): string {
  const baseName =
    path
      .basename(file.originalname, path.extname(file.originalname))
      .replace(/[^a-z0-9_-]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "destination";
  const extension =
    imageMimeExtensions[file.mimetype] ||
    path.extname(file.originalname).toLowerCase() ||
    ".jpg";
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  return `${baseName}-${suffix}${extension}`;
}

function getUploadUrl(file: Express.Multer.File): string {
  return `/uploads/destinations/${file.filename}`;
}

export const destinationImageUpload = multer({
  storage: multer.diskStorage({
    destination: (_request, _file, callback) => {
      callback(null, destinationUploadDirectory);
    },
    filename: (_request, file, callback) => {
      callback(null, createSafeFileName(file));
    },
  }),
  fileFilter: (_request, file, callback) => {
    if (file.mimetype in imageMimeExtensions) {
      callback(null, true);
      return;
    }

    callback(new HttpError(400, "Only JPG, PNG, WebP, and GIF images are allowed"));
  },
  limits: {
    fileSize: 5 * 1024 * 1024,
  },
});

const stringListSchema = z
  .array(z.string().trim().min(1).max(300))
  .max(30)
  .default([]);
const imageListSchema = z
  .array(z.string().trim().min(1).max(500))
  .default([])
  .transform((values) => Array.from(new Set(values)));
const landmarkImageListSchema = z
  .array(z.string().trim().max(500))
  .max(30)
  .default([])
  .transform((values) => {
    const trimmedValues = values.map((value) => value.trim());

    while (
      trimmedValues.length > 0 &&
      trimmedValues[trimmedValues.length - 1] === ""
    ) {
      trimmedValues.pop();
    }

    return trimmedValues;
  });

const destinationPayloadSchema = z.object({
  pageContent: destinationPageContentSchema.optional(),
  destinationId: z.string().trim().max(40)
    .regex(
      /^[A-Za-z0-9_-]*$/,
      "Destination ID can contain letters, numbers, hyphens, and underscores only"
    )
    .transform((value) => value.toUpperCase()).optional(),
  destinationName: requiredTextField("Destination name", 120),
  destinationType: z.enum([
    DestinationType.DOMESTIC,
    DestinationType.INTERNATIONAL,
  ]),
  countryRegion: requiredTextField("Country", 120),
  region: textField(120),
  state: textField(100),
  city: textField(100),
  primaryHeritageFocus: textField(160),
  bestTimeToVisit: textField(120),
  unescoSite: z.boolean().default(false),
  keyLandmarks: stringListSchema,
  keyLandmarkImages: landmarkImageListSchema,
  recommendedDurationDays: z.coerce
    .number()
    .int()
    .min(1)
    .max(365)
    .default(1),
  shortDescription: textField(800),
  fact: textField(500),
  weather: textField(120),
  elevation: textField(120),
  temperature: textField(120),
  season: textField(120),
  dressCode: textField(240),
  footwear: textField(240),
  permits: textField(240),
  idRequirement: textField(240),
  restrictions: textField(400),
  thumbnailImage: textField(500),
  bannerImage: textField(500),
  galleryImages: imageListSchema,
  photos: imageListSchema.optional(),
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

async function formatDestination(destination: DestinationDocument) {
  return {
    pageContent: await resolveDestinationMapContent(getDestinationPageContent(destination)),
    id: destination._id.toString(),
    destinationId: destination.destinationId,
    destinationName: destination.destinationName,
    destinationType: destination.destinationType,
    countryRegion: destination.countryRegion,
    region: destination.region || "",
    state: destination.state,
    city: destination.city,
    primaryHeritageFocus: destination.primaryHeritageFocus,
    bestTimeToVisit: destination.bestTimeToVisit || "",
    unescoSite: destination.unescoSite,
    keyLandmarks: destination.keyLandmarks,
    keyLandmarkImages: destination.keyLandmarkImages || [],
    recommendedDurationDays: destination.recommendedDurationDays,
    shortDescription: destination.shortDescription,
    fact: destination.fact || "",
    weather: destination.weather || "",
    elevation: destination.elevation || "",
    temperature: destination.temperature || "",
    season: destination.season || "",
    dressCode: destination.dressCode,
    footwear: destination.footwear,
    permits: destination.permits,
    idRequirement: destination.idRequirement,
    restrictions: destination.restrictions,
    thumbnailImage: destination.thumbnailImage || "",
    bannerImage: destination.bannerImage || destination.photos?.[0] || "",
    galleryImages:
      destination.galleryImages?.length > 0
        ? destination.galleryImages
        : destination.photos || [],
    createdAt: destination.createdAt,
    updatedAt: destination.updatedAt,
  };
}

export async function listDestinations(
  request: Request,
  response: Response
): Promise<void> {
  const search = typeof request.query.search === "string" ? request.query.search.trim() : "";
  const destinationType =
    typeof request.query.destinationType === "string"
      ? request.query.destinationType
      : "";

  const filters: Record<string, unknown> = {};

  if (search) {
    filters.$or = [
      { destinationId: new RegExp(search, "i") },
      { destinationName: new RegExp(search, "i") },
      { countryRegion: new RegExp(search, "i") },
      { region: new RegExp(search, "i") },
      { state: new RegExp(search, "i") },
      { city: new RegExp(search, "i") },
    ];
  }

  if (
    destinationType === DestinationType.DOMESTIC ||
    destinationType === DestinationType.INTERNATIONAL
  ) {
    filters.destinationType = destinationType;
  }

  const isAdminList = request.baseUrl?.startsWith("/api/admin/") || false;
  const query = Destination.find(filters).sort(isAdminList ? { destinationId: 1 } : { createdAt: -1 });
  if (isAdminList) query.collation({ locale: "en", numericOrdering: true });
  const destinations = await query.limit(200);

  response.status(200).json({
    success: true,
    message: "Destinations fetched successfully",
    data: {
      destinations: await Promise.all(destinations.map(formatDestination)),
      ...(isAdminList ? { nextDestinationId: await previewNextDestinationId() } : {}),
    },
  });
}

export async function createDestination(
  request: Request,
  response: Response
): Promise<void> {
  const payload = parseRequestBody(destinationPayloadSchema, request.body);
  const { photos: legacyPhotos = [], ...destinationFields } = payload;
  const destinationPayload = {
    ...destinationFields,
    bannerImage: destinationFields.bannerImage || legacyPhotos[0] || "",
    galleryImages:
      destinationFields.galleryImages.length > 0
        ? destinationFields.galleryImages
        : legacyPhotos.slice(destinationFields.bannerImage ? 0 : 1),
  };

  try {
    destinationPayload.destinationId = await allocateDestinationId();
    const destination = await Destination.create(destinationPayload);

    response.status(201).json({
      success: true,
      message: "Destination created successfully",
      data: {
        destination: await formatDestination(destination),
      },
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new HttpError(409, "Destination ID already exists");
    }

    throw error;
  }
}

export async function updateDestination(
  request: Request,
  response: Response
): Promise<void> {
  const payload = parseRequestBody(destinationPayloadSchema, request.body);
  const { photos: legacyPhotos = [], ...destinationFields } = payload;
  const destinationPayload = {
    ...destinationFields,
    bannerImage: destinationFields.bannerImage || legacyPhotos[0] || "",
    galleryImages:
      destinationFields.galleryImages.length > 0
        ? destinationFields.galleryImages
        : legacyPhotos.slice(destinationFields.bannerImage ? 0 : 1),
  };

  try {
    const existingDestination = await Destination.findById(request.params.id);
    if (!existingDestination) throw new HttpError(404, "Destination not found");
    if (payload.destinationId && payload.destinationId !== existingDestination.destinationId) {
      throw new HttpError(400, "Destination ID cannot be changed");
    }
    destinationPayload.destinationId = existingDestination.destinationId;
    const destination = await Destination.findByIdAndUpdate(
      request.params.id,
      destinationPayload,
      {
        returnDocument: "after",
        runValidators: true,
      }
    );

    if (!destination) {
      throw new HttpError(404, "Destination not found");
    }

    response.status(200).json({
      success: true,
      message: "Destination updated successfully",
      data: {
        destination: await formatDestination(destination),
      },
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new HttpError(409, "Destination ID already exists");
    }

    if (isCastError(error)) {
      throw new HttpError(400, "Invalid destination ID");
    }

    throw error;
  }
}

export async function uploadDestinationImages(
  request: Request,
  response: Response
): Promise<void> {
  const files = request.files as
    | {
        thumbnailImage?: Express.Multer.File[];
        bannerImage?: Express.Multer.File[];
        galleryImages?: Express.Multer.File[];
      }
    | undefined;
  const thumbnailImage = files?.thumbnailImage?.[0]
    ? getUploadUrl(files.thumbnailImage[0])
    : "";
  const bannerImage = files?.bannerImage?.[0]
    ? getUploadUrl(files.bannerImage[0])
    : "";
  const galleryImages = (files?.galleryImages || []).map(getUploadUrl);

  if (!thumbnailImage && !bannerImage && galleryImages.length === 0) {
    throw new HttpError(400, "Please select at least one image to upload");
  }

  response.status(201).json({
    success: true,
    message: "Images uploaded successfully",
    data: {
      thumbnailImage,
      bannerImage,
      galleryImages,
    },
  });
}
