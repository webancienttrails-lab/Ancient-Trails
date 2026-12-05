import { model, models, Schema, type Model } from "mongoose";

interface ITourIdCounter {
  _id: string;
  value: number;
}

const schema = new Schema<ITourIdCounter>({
  _id: { type: String, required: true },
  value: { type: Number, required: true, default: 0 },
}, { versionKey: false });

export const TourIdCounter =
  (models.TourIdCounter as Model<ITourIdCounter> | undefined) ||
  model<ITourIdCounter>("TourIdCounter", schema);
