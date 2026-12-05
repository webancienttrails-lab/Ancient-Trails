import type { Request, Response } from "express";
import { z } from "zod";

import {
  Enquiry,
  EnquirySource,
  EnquiryStatus,
  type EnquiryDocument,
} from "../models/enquiry.model";
import { sendTourEnquiryAlertEmail } from "../services/booking-confirmation-email.service";
import { allocateEnquiryReference, ensureEnquiryReferences } from "../services/enquiry-reference.service";
import { HttpError } from "../utils/httpError";

const enquirySchema = z.object({
  name: z.string().trim().min(1).max(160),
  gender: z.enum(["", "Female", "Male", "Non-binary", "Other", "Prefer not to say"]).optional().default(""),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().min(1).max(24),
  countryCode: z.string().trim().regex(/^(?:\+[1-9]\d{0,2})?$/, "Enter a valid country code").optional(),
  referredBy: z.string().trim().max(160).optional(),
  subject: z.string().trim().min(1).max(200),
  message: z.string().trim().max(3000).default(""),
  tourId: z.string().trim().max(80).optional(),
  tourName: z.string().trim().max(160).optional(),
  socialMediaReferral: z.string().trim().max(160).optional(),
  source: z.nativeEnum(EnquirySource),
  status: z.nativeEnum(EnquiryStatus),
});

const publicTourEnquirySchema = z.object({
  city: z.string().trim().max(120).default(""),
  gender: z.enum(["", "Female", "Male", "Non-binary", "Other", "Prefer not to say"]).optional().default(""),
  email: z.string().trim().email().max(254),
  guests: z.string().trim().max(80).default(""),
  message: z.string().trim().min(1).max(3000),
  name: z.string().trim().min(1).max(160),
  phone: z.string().trim().min(1).max(24),
  tourId: z.string().trim().max(80).default(""),
  tourName: z.string().trim().min(1).max(160),
  travelDate: z.string().trim().max(60).default(""),
});

function parsePayload(body: unknown) {
  const result = enquirySchema.safeParse(body);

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

  const payload = result.data;
  if (payload.source === EnquirySource.REFERRAL && !payload.referredBy) throw new HttpError(400, "Whose Reference is required for referral enquiries");
  if (payload.countryCode) {
    const digits = payload.phone.replace(/[\s()-]/g, "");
    const phone = digits.startsWith("+") ? digits : payload.countryCode + digits;
    if (!/^\+[1-9]\d{6,14}$/.test(phone) || !phone.startsWith(payload.countryCode)) throw new HttpError(400, "Enter a valid phone number matching the country code");
    payload.phone = phone;
  }
  return payload;
}

function parsePublicTourEnquiryPayload(body: unknown) {
  const result = publicTourEnquirySchema.safeParse(body);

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

function formatEnquiry(enquiry: EnquiryDocument) {
  return {
    id: enquiry._id.toString(),
    enquiryReference: enquiry.enquiryReference,
    name: enquiry.name,
    gender: enquiry.gender || "",
    email: enquiry.email,
    phone: enquiry.phone,
    countryCode: enquiry.countryCode || "",
    referredBy: enquiry.referredBy || "",
    subject: enquiry.subject,
    message: enquiry.message,
    tourId: enquiry.tourId || "",
    tourName: enquiry.tourName || "",
    replies: enquiry.replies || [],
    isBlacklisted: Boolean(enquiry.isBlacklisted),
    blacklistedAt: enquiry.blacklistedAt || null,
    socialMediaReferral: enquiry.socialMediaReferral || "",
    source: enquiry.source,
    status: enquiry.status,
    createdAt: enquiry.createdAt,
    updatedAt: enquiry.updatedAt,
  };
}

export async function listEnquiries(
  request: Request,
  response: Response
): Promise<void> {
  await ensureEnquiryReferences();
  const search = typeof request.query.search === "string" ? request.query.search.trim() : "";
  const filters: Record<string, unknown> = {};

  if (search) {
    filters.$or = [
      { enquiryReference: new RegExp(search, "i") },
      { name: new RegExp(search, "i") },
      { gender: new RegExp(search, "i") },
      { email: new RegExp(search, "i") },
      { phone: new RegExp(search, "i") },
      { subject: new RegExp(search, "i") },
      { message: new RegExp(search, "i") },
    ];
  }

  const enquiries = await Enquiry.find(filters).sort({ createdAt: -1 }).limit(500);

  response.json({
    success: true,
    message: "Enquiries fetched successfully",
    data: { enquiries: enquiries.map(formatEnquiry) },
  });
}

export async function getEnquiry(request: Request, response: Response): Promise<void> {
  if (!/^[a-f\d]{24}$/i.test(String(request.params.id))) throw new HttpError(400, "Invalid enquiry ID");
  const enquiry = await Enquiry.findById(request.params.id);
  if (!enquiry) throw new HttpError(404, "Enquiry not found");
  response.json({ success: true, message: "Enquiry fetched successfully", data: { enquiry: formatEnquiry(enquiry) } });
}

export async function createEnquiry(
  request: Request,
  response: Response
): Promise<void> {
  const payload = parsePayload(request.body);
  await ensureEnquiryReferences();
  const enquiry = await Enquiry.create({ ...payload, enquiryReference: await allocateEnquiryReference(payload) });

  response.status(201).json({
    success: true,
    message: "Enquiry created successfully",
    data: { enquiry: formatEnquiry(enquiry) },
  });
}

export async function createPublicCallbackEnquiry(
  request: Request,
  response: Response
): Promise<void> {
  const result = z.object({
    name: z.string().trim().min(1).max(160),
    gender: z.enum(["", "Female", "Male", "Non-binary", "Other", "Prefer not to say"]).optional().default(""),
    phone: z.string().trim().regex(/^\+[1-9]\d{6,14}$/, "Enter a valid phone number"),
  }).strict().safeParse(request.body);

  if (!result.success) {
    throw new HttpError(400, "Please check your name and mobile number", result.error.issues.map(issue => ({
      path: issue.path.join("."), message: issue.message,
    })));
  }

  await ensureEnquiryReferences();
  const enquiry = await Enquiry.create({
    ...result.data,
    email: "",
    subject: "Get Quote - callback request",
    message: "Please call me to discuss a travel quote.",
    enquiryReference: await allocateEnquiryReference(),
    source: EnquirySource.WEBSITE,
    status: EnquiryStatus.NEW,
  });
  response.status(201).json({
    success: true,
    message: "Your callback request has been sent successfully",
    data: { enquiry: formatEnquiry(enquiry) },
  });
}

export async function createPublicContactEnquiry(
  request: Request,
  response: Response
): Promise<void> {
  const result = enquirySchema.pick({
    name: true, gender: true, email: true, phone: true, subject: true, message: true,
  }).extend({
    name: z.string().trim().min(1, "Full Name is required.").max(160),
    message: z.string().trim().min(1, "Your Message is required.").max(3000),
    phone: z.string().trim().regex(/^\+[1-9]\d{6,14}$/, "Enter a valid phone number"),
  }).strict().safeParse(request.body);

  if (!result.success) {
    throw new HttpError(400, "Please check your contact details and message", result.error.issues.map((issue) => ({
      path: issue.path.join("."), message: issue.message,
    })));
  }

  await ensureEnquiryReferences();
  const enquiry = await Enquiry.create({
    ...result.data,
    enquiryReference: await allocateEnquiryReference(result.data),
    source: EnquirySource.WEBSITE,
    status: EnquiryStatus.NEW,
  });
  response.status(201).json({
    success: true,
    message: "Your message has been sent successfully",
    data: { enquiry: formatEnquiry(enquiry) },
  });
}

export async function createPublicTourEnquiry(
  request: Request,
  response: Response
): Promise<void> {
  const payload = parsePublicTourEnquiryPayload(request.body);
  const detailLines = [
    payload.message,
    "",
    `Tour: ${payload.tourName}`,
    payload.tourId ? `Tour ID: ${payload.tourId}` : "",
    payload.city ? `Current City: ${payload.city}` : "",
    payload.guests ? `Guests: ${payload.guests}` : "",
    payload.travelDate ? `Travel Date: ${payload.travelDate}` : "",
  ].filter(Boolean);
  await ensureEnquiryReferences();
  const enquiry = await Enquiry.create({
    enquiryReference: await allocateEnquiryReference({ subject: `Tour enquiry - ${payload.tourName}`, tourName: payload.tourName }),
    name: payload.name,
    gender: payload.gender,
    email: payload.email,
    phone: payload.phone,
    subject: `Tour enquiry - ${payload.tourName}`,
    message: detailLines.join("\n"),
    source: EnquirySource.WEBSITE,
    status: EnquiryStatus.NEW,
  });

  void sendTourEnquiryAlertEmail({
    city: payload.city,
    email: payload.email,
    guests: payload.guests,
    message: payload.message,
    name: payload.name,
    phone: payload.phone,
    submittedAt: enquiry.createdAt,
    tourId: payload.tourId,
    tourName: payload.tourName,
    travelDate: payload.travelDate,
  }).catch((error: unknown) => {
    console.error(
      `[enquiry-email] Failed to send tour enquiry alert for ${enquiry._id.toString()}:`,
      error
    );
  });

  response.status(201).json({
    success: true,
    message: "Enquiry created successfully",
    data: { enquiry: formatEnquiry(enquiry) },
  });
}

export async function updateEnquiry(
  request: Request,
  response: Response
): Promise<void> {
  await ensureEnquiryReferences();
  const enquiry = await Enquiry.findByIdAndUpdate(
    request.params.id,
    parsePayload(request.body),
    { returnDocument: "after", runValidators: true }
  );

  if (!enquiry) {
    throw new HttpError(404, "Enquiry not found");
  }

  response.json({
    success: true,
    message: "Enquiry updated successfully",
    data: { enquiry: formatEnquiry(enquiry) },
  });
}

export async function updateEnquiryStatus(request: Request, response: Response): Promise<void> {
  const result = z.object({ status: z.nativeEnum(EnquiryStatus) }).strict().safeParse(request.body);
  if (!result.success) throw new HttpError(400, "Invalid enquiry status");
  await ensureEnquiryReferences();
  const enquiry = await Enquiry.findByIdAndUpdate(
    request.params.id, { $set: { status: result.data.status } }, { returnDocument: "after", runValidators: true }
  );
  if (!enquiry) throw new HttpError(404, "Enquiry not found");
  response.json({
    success: true,
    message: "Enquiry status updated successfully",
    data: { enquiry: formatEnquiry(enquiry) },
  });
}

export async function addEnquiryReply(request: Request, response: Response): Promise<void> {
  const result = z.object({ message: z.string().trim().min(1).max(3000) }).strict().safeParse(request.body);
  if (!result.success) throw new HttpError(400, "Reply message is required");
  const enquiry = await Enquiry.findByIdAndUpdate(request.params.id, {
    $push: { replies: { message: result.data.message, sentAt: new Date() } },
    $set: { status: EnquiryStatus.REPLIED },
  }, { returnDocument: "after", runValidators: true });
  if (!enquiry) throw new HttpError(404, "Enquiry not found");
  response.json({ success: true, message: "Reply saved successfully", data: { enquiry: formatEnquiry(enquiry) } });
}

export async function setEnquiryBlacklist(request: Request, response: Response): Promise<void> {
  const result = z.object({ isBlacklisted: z.boolean() }).strict().safeParse(request.body);
  if (!result.success) throw new HttpError(400, "Invalid blacklist value");
  const enquiry = await Enquiry.findByIdAndUpdate(request.params.id, {
    $set: {
      isBlacklisted: result.data.isBlacklisted,
      blacklistedAt: result.data.isBlacklisted ? new Date() : null,
    },
  }, { returnDocument: "after", runValidators: true });
  if (!enquiry) throw new HttpError(404, "Enquiry not found");
  response.json({
    success: true,
    message: result.data.isBlacklisted ? "Enquiry blacklisted" : "Enquiry removed from blacklist",
    data: { enquiry: formatEnquiry(enquiry) },
  });
}
