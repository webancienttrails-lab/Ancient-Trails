import {
  sessionFetch,
  apiBaseUrl,
  apiRequest,
  ApiError,
  type ApiResponse,
} from "@/lib/api";
import { getAdminSession } from "@/lib/admin-auth";

export type DestinationType = "Domestic" | "International";

export type AdminDestination = {
  pageContent?: import("./destination-page-content").DestinationPageContent;
  id: string;
  destinationId: string;
  destinationName: string;
  destinationType: DestinationType;
  countryRegion: string;
  region: string;
  state: string;
  city: string;
  primaryHeritageFocus: string;
  bestTimeToVisit: string;
  unescoSite: boolean;
  keyLandmarks: string[];
  keyLandmarkImages: string[];
  recommendedDurationDays: number;
  shortDescription: string;
  fact: string;
  weather: string;
  elevation: string;
  temperature: string;
  season: string;
  dressCode: string;
  footwear: string;
  permits: string;
  idRequirement: string;
  restrictions: string;
  thumbnailImage: string;
  bannerImage: string;
  galleryImages: string[];
  createdAt: string;
  updatedAt: string;
};

export type DestinationPayload = {
  pageContent?: import("./destination-page-content").DestinationPageContent;
  destinationId: string;
  destinationName: string;
  destinationType: DestinationType;
  countryRegion: string;
  region: string;
  state: string;
  city: string;
  primaryHeritageFocus: string;
  bestTimeToVisit: string;
  unescoSite: boolean;
  keyLandmarks: string[];
  keyLandmarkImages: string[];
  recommendedDurationDays: number;
  shortDescription: string;
  fact: string;
  weather: string;
  elevation: string;
  temperature: string;
  season: string;
  dressCode: string;
  footwear: string;
  permits: string;
  idRequirement: string;
  restrictions: string;
  thumbnailImage: string;
  bannerImage: string;
  galleryImages: string[];
};

type DestinationImageUploadPayload = {
  thumbnailImage?: File;
  bannerImage?: File;
  galleryImages?: File[];
};

export type DestinationImageUploadResponse = {
  thumbnailImage: string;
  bannerImage: string;
  galleryImages: string[];
};

export function getDestinationMediaUrl(source: string): string {
  const trimmedSource = source.trim();

  if (!trimmedSource) {
    return "";
  }

  if (/^(https?:|data:|blob:)/i.test(trimmedSource)) {
    return trimmedSource;
  }

  if (trimmedSource.startsWith("/uploads/")) {
    return `${apiBaseUrl}${trimmedSource}`;
  }

  return trimmedSource;
}

function getAdminHeaders(): HeadersInit {
  const session = getAdminSession();

  if (!session?.sessionId) {
    throw new ApiError(401, "Please sign in to continue");
  }

  return {
    "X-Session-Id": session.sessionId,
  };
}

async function readUploadResponse<TData>(
  response: Response
): Promise<ApiResponse<TData>> {
  const contentType = response.headers.get("content-type") || "";
  const body = contentType.includes("application/json")
    ? ((await response.json()) as Partial<ApiResponse<TData>> | null)
    : null;

  if (!response.ok) {
    throw new ApiError(
      response.status,
      body?.message || "Upload failed",
      body?.details
    );
  }

  if (!body) {
    throw new ApiError(response.status, "Invalid API response");
  }

  return body as ApiResponse<TData>;
}

export async function listAdminDestinations() {
  return apiRequest<{ destinations: AdminDestination[]; nextDestinationId: string }>(
    "/api/admin/destinations",
    {
      headers: getAdminHeaders(),
    }
  );
}

export async function createAdminDestination(payload: DestinationPayload) {
  return apiRequest<{ destination: AdminDestination }>(
    "/api/admin/destinations",
    {
      method: "POST",
      headers: getAdminHeaders(),
      body: JSON.stringify(payload),
    }
  );
}

export async function updateAdminDestination(
  destinationId: string,
  payload: DestinationPayload
) {
  return apiRequest<{ destination: AdminDestination }>(
    `/api/admin/destinations/${destinationId}`,
    {
      method: "PATCH",
      headers: getAdminHeaders(),
      body: JSON.stringify(payload),
    }
  );
}

export async function uploadDestinationImages(
  payload: DestinationImageUploadPayload
) {
  const formData = new FormData();

  if (payload.thumbnailImage) {
    formData.append("thumbnailImage", payload.thumbnailImage);
  }

  if (payload.bannerImage) {
    formData.append("bannerImage", payload.bannerImage);
  }

  payload.galleryImages?.forEach((image) => {
    formData.append("galleryImages", image);
  });

  return readUploadResponse<DestinationImageUploadResponse>(
    await sessionFetch(`${apiBaseUrl}/api/admin/destinations/upload`, {
      method: "POST",
      headers: getAdminHeaders(),
      body: formData,
      credentials: "include",
    })
  );
}
