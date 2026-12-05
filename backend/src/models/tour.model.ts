import {
  model,
  models,
  Schema,
  type HydratedDocument,
  type Model,
} from "mongoose";

export interface ITour {
  tourId: string;
  tourName: string;
  tourType: string;
  tourFormat: string;
  destinationId: string;
  destinationIds: string[];
  durationDn: string;
  category: string;
  isBestseller: boolean;
  difficulty: string;
  bestSeason: string;
  description: string;
  inclusions: string[];
  exclusions: string[];
  flightDetails: string[];
  accommodationDetails: string[];
  reportingAndDropping: string[];
  paymentPolicy: TourPaymentPolicyRow[];
  cancellationPolicy: TourCancellationPolicyRow[];
  needToKnow: TourNeedToKnowGroup[];
  expertId: string;
  notes: string;
  thumbnailImage: string;
  bannerImage: string;
  galleryImages: string[];
  video: string;
  travelRouteVideo: string;
  exCity: string;
  createdAt: Date;
  updatedAt: Date;
}

export type TourPaymentPolicyRow = {
  condition: string;
  payment: string;
};

export type TourCancellationPolicyRow = {
  days: string;
  charge: string;
};

export type TourNeedToKnowGroup = {
  heading: string;
  items: string[];
};

export type TourDocument = HydratedDocument<ITour>;

const trimmedString = {
  type: String,
  trim: true,
  default: "",
};

const requiredTrimmedString = {
  type: String,
  required: true,
  trim: true,
};

const trimmedStringList = {
  type: [String],
  default: [],
  set: (values: string[]) =>
    Array.from(new Set(values.map((value) => value.trim()).filter(Boolean))),
};

const codeStringList = {
  type: [String],
  default: [],
  set: (values: string[] = []) =>
    Array.from(
      new Set(
        values
          .map((value) => value.trim().toUpperCase())
          .filter(Boolean)
      )
    ),
};

const paymentPolicyRowSchema = new Schema<TourPaymentPolicyRow>(
  {
    condition: { type: String, trim: true, default: "", maxlength: 300 },
    payment: { type: String, trim: true, default: "", maxlength: 300 },
  },
  { _id: false }
);
const cancellationPolicyRowSchema = new Schema<TourCancellationPolicyRow>(
  {
    days: { type: String, trim: true, default: "", maxlength: 120 },
    charge: { type: String, trim: true, default: "", maxlength: 120 },
  },
  { _id: false }
);
const needToKnowGroupSchema = new Schema<TourNeedToKnowGroup>(
  {
    heading: { type: String, trim: true, default: "", maxlength: 140 },
    items: { type: [String], default: [] },
  },
  { _id: false }
);

const tourSchema = new Schema<ITour>(
  {
    tourId: {
      ...requiredTrimmedString,
      immutable: true,
      uppercase: true,
      maxlength: 40,
    },
    tourName: {
      ...requiredTrimmedString,
      maxlength: 140,
    },
    tourType: {
      ...requiredTrimmedString,
      maxlength: 80,
    },
    tourFormat: {
      ...trimmedString,
      maxlength: 80,
    },
    destinationId: {
      ...requiredTrimmedString,
      uppercase: true,
      maxlength: 40,
    },
    destinationIds: codeStringList,
    durationDn: {
      ...requiredTrimmedString,
      maxlength: 40,
    },
    category: {
      ...trimmedString,
      maxlength: 100,
    },
    isBestseller: {
      type: Boolean,
      default: false,
    },
    difficulty: {
      ...trimmedString,
      maxlength: 80,
    },
    bestSeason: {
      ...trimmedString,
      maxlength: 120,
    },
    description: {
      ...trimmedString,
      maxlength: 3000,
    },
    inclusions: trimmedStringList,
    exclusions: trimmedStringList,
    flightDetails: trimmedStringList,
    accommodationDetails: trimmedStringList,
    reportingAndDropping: trimmedStringList,
    paymentPolicy: { type: [paymentPolicyRowSchema], default: [] },
    cancellationPolicy: { type: [cancellationPolicyRowSchema], default: [] },
    needToKnow: { type: [needToKnowGroupSchema], default: [] },
    expertId: {
      ...trimmedString,
      uppercase: true,
      maxlength: 40,
    },
    notes: {
      ...trimmedString,
      maxlength: 1000,
    },
    thumbnailImage: {
      ...trimmedString,
      maxlength: 500,
    },
    bannerImage: {
      ...trimmedString,
      maxlength: 500,
    },
    galleryImages: trimmedStringList,
    video: {
      ...trimmedString,
      maxlength: 500,
    },
    travelRouteVideo: { ...trimmedString, maxlength: 500 },
    exCity: { ...trimmedString, maxlength: 120 },
  },
  {
    timestamps: true,
  }
);

tourSchema.index({ tourId: 1 }, { unique: true });
tourSchema.index({
  tourName: "text",
  tourType: "text",
  tourFormat: "text",
  destinationId: "text",
  destinationIds: "text",
  category: "text",
  difficulty: "text",
  expertId: "text",
});
tourSchema.index({ destinationId: 1 });
tourSchema.index({ destinationIds: 1 });
tourSchema.index({ expertId: 1 });

tourSchema.pre("validate", function syncDestinationIds() {
  const destinationIds = Array.from(
    new Set(
      [this.destinationId, ...(this.destinationIds || [])]
        .map((destinationId) => destinationId.trim().toUpperCase())
        .filter(Boolean)
    )
  );

  this.destinationIds = destinationIds;

  if (destinationIds[0]) {
    this.destinationId = destinationIds[0];
  }
});

tourSchema.virtual("destination", {
  ref: "Destination",
  localField: "destinationId",
  foreignField: "destinationId",
  justOne: true,
});

tourSchema.virtual("departures", {
  ref: "TourDeparture",
  localField: "tourId",
  foreignField: "tourId",
});

tourSchema.virtual("itinerary", {
  ref: "TourItinerary",
  localField: "tourId",
  foreignField: "tourId",
  justOne: true,
});

tourSchema.virtual("bookings", {
  ref: "Booking",
  localField: "tourId",
  foreignField: "tourId",
});

tourSchema.set("toJSON", { virtuals: true });
tourSchema.set("toObject", { virtuals: true });

export const Tour =
  (models.Tour as Model<ITour> | undefined) || model<ITour>("Tour", tourSchema);
