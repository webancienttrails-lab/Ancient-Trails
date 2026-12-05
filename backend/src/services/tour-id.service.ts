import type { Model } from "mongoose";
import type { ITour } from "../models/tour.model";
import { TourIdCounter } from "../models/tourIdCounter.model";

function getIdSettings(tourModel: Model<ITour>) {
  const prefix = tourModel.modelName === "CustomiseTour" ? "CUSTOM" : "TOUR";
  return { prefix, filter: { _id: tourModel.modelName } };
}

function formatTourId(prefix: string, value: number) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error("Tour ID could not be generated");
  }
  return `${prefix}${String(value).padStart(3, "0")}`;
}

async function getHighestTourNumber(tourModel: Model<ITour>, prefix: string) {
  let highest = 0;
  // Include earlier AT-TOUR-001 and TOUR1 variants when continuing the sequence.
  const pattern = new RegExp(`^(?:AT-)?${prefix}-?([0-9]+)$`, "i");
  const tours = tourModel.find({ tourId: pattern }).select("tourId").lean().cursor();
  for await (const tour of tours) {
    const number = Number(tour.tourId.match(pattern)?.[1]);
    if (Number.isSafeInteger(number)) highest = Math.max(highest, number);
  }
  return highest;
}

export async function previewNextTourId(tourModel: Model<ITour>) {
  const { prefix, filter } = getIdSettings(tourModel);
  const [highest, counter] = await Promise.all([
    getHighestTourNumber(tourModel, prefix), TourIdCounter.findById(filter._id).lean(),
  ]);
  return formatTourId(prefix, Math.max(highest, counter?.value || 0) + 1);
}

export async function allocateTourId(tourModel: Model<ITour>) {
  const { prefix, filter } = getIdSettings(tourModel);
  const highest = await getHighestTourNumber(tourModel, prefix);
  try {
    await TourIdCounter.updateOne(filter, { $max: { value: highest } }, { upsert: true });
  } catch (error) {
    // Concurrent first saves can both try to initialize the same counter.
    if (!error || typeof error !== "object" || !("code" in error) || error.code !== 11000) throw error;
    await TourIdCounter.updateOne(filter, { $max: { value: highest } });
  }
  const counter = await TourIdCounter.findOneAndUpdate(filter, { $inc: { value: 1 } }, { returnDocument: "after" });
  if (!counter) throw new Error("Tour ID could not be generated");
  return formatTourId(prefix, counter.value);
}
