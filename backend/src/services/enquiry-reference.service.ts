import { mongo } from "mongoose";
import { Enquiry } from "../models/enquiry.model";
import { EnquiryReferenceCounter } from "../models/enquiryReferenceCounter.model";

const counterFilter = { _id: "enquiry" };
let preparation: Promise<void> | undefined;

export async function allocateEnquiryReference(enquiry?: { subject?: string; message?: string; tourId?: string; tourName?: string }): Promise<string> {
  const category = /^customi[sz]ed? tour (request|enquiry)\b/i.test(enquiry?.subject?.trim() || "") ? "customise"
    : enquiry?.tourId?.trim() || enquiry?.tourName?.trim() || /^(?:Tour enquiry\s*-|Specialised tour enquiry:)/i.test(enquiry?.subject || "") || /^Tour(?: ID)?:\s*\S+/im.test(enquiry?.message || "") ? "group" : "normal";
  const prefix = category === "group" ? "GEN" : category === "customise" ? "CEN" : "EN";
  const filter = category === "normal" ? counterFilter : { _id: `enquiry:${category}` };
  let counter;
  try {
    counter = await EnquiryReferenceCounter.findOneAndUpdate(
      filter, { $inc: { value: 1 } }, { returnDocument: "after", upsert: true }
    );
  } catch (error) {
    if (!(error instanceof mongo.MongoServerError) || error.code !== 11000) throw error;
    counter = await EnquiryReferenceCounter.findOneAndUpdate(
      filter, { $inc: { value: 1 } }, { returnDocument: "after" }
    );
  }
  if (!counter || !Number.isSafeInteger(counter.value) || counter.value < 1) {
    throw new Error("Enquiry reference could not be generated");
  }
  return `${prefix}${String(counter.value).padStart(4, "0")}`;
}

async function backfillReferences(): Promise<void> {
  // Preserve assigned references and resume above the highest stored number.
  let highest = 0;
  const assigned = Enquiry.find({ enquiryReference: /^EN[0-9]+$/ })
    .select("enquiryReference").lean().cursor();
  for await (const enquiry of assigned) {
    highest = Math.max(highest, Number(enquiry.enquiryReference!.slice(2)));
  }
  try {
    await EnquiryReferenceCounter.updateOne(counterFilter, { $max: { value: highest } }, { upsert: true });
  } catch (error) {
    if (!(error instanceof mongo.MongoServerError) || error.code !== 11000) throw error;
    await EnquiryReferenceCounter.updateOne(counterFilter, { $max: { value: highest } });
  }

  const missing = { $or: [
    { enquiryReference: { $exists: false } },
    { enquiryReference: null },
    { enquiryReference: "" },
  ] };
  const enquiries = Enquiry.find(missing).sort({ createdAt: 1, _id: 1 }).select("_id subject message tourId tourName").lean().cursor();
  for await (const enquiry of enquiries) {
    const enquiryReference = await allocateEnquiryReference(enquiry);
    // A concurrent worker may already have assigned this record.
    await Enquiry.updateOne({ _id: enquiry._id, ...missing }, { $set: { enquiryReference } }, { timestamps: false });
  }
}

export function ensureEnquiryReferences(): Promise<void> {
  if (!preparation) {
    preparation = backfillReferences().catch((error: unknown) => {
      preparation = undefined;
      throw error;
    });
  }
  return preparation;
}
