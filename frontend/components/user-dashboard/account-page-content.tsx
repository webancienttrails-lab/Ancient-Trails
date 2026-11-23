"use client";

import Image from "next/image";
import {
  CalendarDays,
  Camera,
  CheckCircle2,
  ExternalLink,
  IdCard,
  Loader2,
  Mail,
  Phone,
  ShieldCheck,
  Trash2,
  Upload,
  UserRound,
} from "lucide-react";
import {
  type ChangeEvent,
  type FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import {
  Calendar,
  formatCalendarDateLabel,
} from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { DashboardTopBar } from "@/components/user-dashboard/dashboard-top-bar";
import { UserAvatar, UserSidebar } from "@/components/user-dashboard/user-sidebar";
import {
  getTravellerSession,
  requestTravellerProfileMobileChangeOtp,
  saveTravellerSession,
  updateTravellerProfile,
  type TravellerUser,
} from "@/lib/auth";
import {
  getStoredProfilePhoto,
  removeStoredProfilePhoto,
  saveStoredProfilePhoto,
} from "@/lib/profile-photo";
import type { BookingKycDocument } from "@/lib/booking-payment";
import {
  getBookingKycDocumentUrl,
  getUserBookingReference,
  listTravellerBookings,
  removeTravellerBookingKycDocument,
  uploadTravellerBookingKycDocument,
  type UserBooking,
} from "@/lib/user-bookings";
import { cn } from "@/lib/utils";

type ProfileGender = "" | "Male" | "Female";
type NationalitySelection = "" | "Indian" | "Other";
type KycDocumentType = BookingKycDocument["documentType"];

type AccountKycTraveller = {
  isNri?: boolean;
  firstName?: string;
  id: string;
  kycDocuments?: BookingKycDocument[];
  lastName?: string;
  title?: string;
  type: "adult" | "child";
};

const domesticKycDocumentOptions: Array<{
  label: string;
  value: KycDocumentType;
}> = [
  { label: "Driving License", value: "driving_license" },
  { label: "Voter ID", value: "voter_id" },
  { label: "PAN Card", value: "pan_card" },
];

const internationalKycDocumentOptions: Array<{
  label: string;
  value: KycDocumentType;
}> = [
  { label: "PAN Card", value: "pan_card" },
];

const nriKycDocumentOptions: Array<{ label: string; value: KycDocumentType }> = [
  { label: "PAN Card (required)", value: "pan_card" },
  { label: "Visa (required)", value: "visa" },
  { label: "OCI Document (optional)", value: "oci" },
];

type ProfileFormState = {
  firstName: string;
  lastName: string;
  email: string;
  mobileNumber: string;
  gender: ProfileGender;
  nationality: NationalitySelection;
  otherNationality: string;
  dateOfBirth: string;
};

const emptyProfileForm: ProfileFormState = {
  firstName: "",
  lastName: "",
  email: "",
  mobileNumber: "",
  gender: "",
  nationality: "",
  otherNationality: "",
  dateOfBirth: "",
};

function getTravellerInitials(user: TravellerUser | null) {
  if (!user) {
    return "TR";
  }

  const parts = [user.firstName, user.lastName]
    .map((part) => part?.trim())
    .filter(Boolean);

  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`;
  }

  return (parts[0] || user.email || "TR").slice(0, 2);
}

function getGuestName(guest?: {
  firstName?: string;
  lastName?: string;
  title?: string;
}) {
  return [guest?.title, guest?.firstName, guest?.lastName]
    .map((value) => value?.trim() || "")
    .filter(Boolean)
    .join(" ");
}

function getBookingTravellers(booking: UserBooking): AccountKycTraveller[] {
  return booking.booking.travellers.length > 0
    ? booking.booking.travellers.map((traveller) => ({
        isNri: traveller.isNri,
        firstName: traveller.firstName,
        id: traveller.id,
        kycDocuments: traveller.kycDocuments || [],
        lastName: traveller.lastName,
        title: traveller.title,
        type: traveller.type,
      }))
    : booking.booking.guestDetails.map((guest, index) => ({
        firstName: guest.firstName,
        id: `guest-${index + 1}`,
        kycDocuments: [],
        lastName: guest.lastName,
        title: guest.title,
        type:
          index < booking.booking.adultCount
            ? ("adult" as const)
            : ("child" as const),
      }));
}

function isInternationalBooking(booking: UserBooking) {
  const tourType = booking.tour?.tourType?.trim().toLowerCase();
  if (tourType === "international") return true;
  if (tourType === "domestic") return false;
  const countryRegion = booking.destination?.countryRegion.trim().toLowerCase() || "";

  return Boolean(countryRegion && countryRegion !== "india");
}

function getProfileGender(gender?: string): ProfileGender {
  return gender === "Male" || gender === "Female" ? gender : "";
}

function getProfileNationality(nationality?: string) {
  const trimmedNationality = nationality?.trim() || "";

  if (!trimmedNationality) {
    return {
      nationality: "" as NationalitySelection,
      otherNationality: "",
    };
  }

  if (trimmedNationality === "Indian") {
    return {
      nationality: "Indian" as NationalitySelection,
      otherNationality: "",
    };
  }

  return {
    nationality: "Other" as NationalitySelection,
    otherNationality: trimmedNationality === "Other" ? "" : trimmedNationality,
  };
}

function getProfileFormFromUser(user: TravellerUser | null): ProfileFormState {
  if (!user) {
    return emptyProfileForm;
  }

  const nationality = getProfileNationality(user.nationality);

  return {
    ...emptyProfileForm,
    firstName: user.firstName || "",
    lastName: user.lastName || "",
    email: user.email || "",
    mobileNumber: getDisplayMobileNumber(user.mobileNumber),
    gender: getProfileGender(user.gender),
    ...nationality,
    dateOfBirth: user.dateOfBirth || "",
  };
}

function getNationalityValue(profileForm: ProfileFormState) {
  return profileForm.nationality === "Other"
    ? profileForm.otherNationality.trim()
    : profileForm.nationality;
}

function getDisplayMobileNumber(value?: string) {
  let digits = (value || "").replace(/\D/g, "");

  if (digits.length === 12 && digits.startsWith("91")) {
    digits = digits.slice(2);
  }

  if (digits.length > 10 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }

  return digits.slice(0, 15);
}

function normalizeMobileDraft(value: string) {
  const digits = getDisplayMobileNumber(value);

  return digits.length === 10 ? `91${digits}` : digits;
}

function hasValidEmailShape(email: string) {
  const trimmedEmail = email.trim().toLowerCase();
  const [localPart, domain, extra] = trimmedEmail.split("@");

  return Boolean(
    localPart &&
      domain &&
      !extra &&
      localPart.length >= 4 &&
      !localPart.startsWith(".") &&
      !localPart.endsWith(".") &&
      !localPart.includes("..") &&
      /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedEmail)
  );
}

function getEmailWarningMessage(email: string) {
  const trimmedEmail = email.trim().toLowerCase();
  const [localPart] = trimmedEmail.split("@");

  if (!trimmedEmail) {
    return "Email address is required.";
  }

  if (!hasValidEmailShape(trimmedEmail)) {
    return localPart && localPart.length < 4
      ? "Please enter your complete email address."
      : "Please enter a valid email address.";
  }

  return "";
}

function getMobileWarningMessage(mobileNumber: string) {
  const digits = getDisplayMobileNumber(mobileNumber);

  if (!digits) {
    return "Phone number is required.";
  }

  if (digits.length < 10 || digits.length > 15) {
    return "Phone number must include country code and contain 10 to 15 digits.";
  }

  return "";
}

function getComparableProfileForm(profileForm: ProfileFormState) {
  return {
    firstName: profileForm.firstName.trim(),
    lastName: profileForm.lastName.trim(),
    email: profileForm.email.trim().toLowerCase(),
    mobileNumber: normalizeMobileDraft(profileForm.mobileNumber),
    gender: profileForm.gender,
    nationality: getNationalityValue(profileForm).trim(),
    dateOfBirth: profileForm.dateOfBirth.trim(),
  };
}

function areProfileFormsEqual(
  currentForm: ProfileFormState,
  savedForm: ProfileFormState
) {
  const current = getComparableProfileForm(currentForm);
  const saved = getComparableProfileForm(savedForm);

  return Object.keys(current).every((key) => {
    const profileKey = key as keyof typeof current;

    return current[profileKey] === saved[profileKey];
  });
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }

  return "Something went wrong. Please try again.";
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <label className="font-sans text-[12px] font-medium text-secondary/70">
      {children}
    </label>
  );
}

function TextInput({
  value,
  onChange,
  type = "text",
  icon,
  placeholder,
  autoComplete,
}: {
  value: string;
  onChange: (value: string) => void;
  type?: string;
  icon?: React.ReactNode;
  placeholder?: string;
  autoComplete?: string;
}) {
  return (
    <div className="relative mt-2">
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        className="h-11 w-full rounded-[6px] border border-border bg-white px-4 font-sans text-[13px] font-medium text-secondary outline-none transition-colors focus:border-primary focus:ring-3 focus:ring-primary/15"
      />
      {icon ? (
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-secondary/55">
          {icon}
        </span>
      ) : null}
    </div>
  );
}

function BookingKycTravellerCard({
  documentOptions,
  isUploading,
  onUpload,
  onRemove,
  traveller,
  travellerIndex,
}: {
  documentOptions: Array<{ label: string; value: KycDocumentType }>;
  isUploading: boolean;
  onRemove: (payload: { travellerId: string; documentId: string }) => Promise<void>;
  onUpload: (payload: {
    documentType: KycDocumentType;
    file: File;
    travellerId: string;
  }) => Promise<void>;
  traveller: AccountKycTraveller;
  travellerIndex: number;
}) {
  const [documentType, setDocumentType] = useState<KycDocumentType>(
    documentOptions[0]?.value || "driving_license"
  );
  const selectedDocumentType = documentOptions.some((option) => option.value === documentType)
    ? documentType
    : documentOptions[0]?.value || "driving_license";
  const [feedback, setFeedback] = useState("");
  const [selectedFileName, setSelectedFileName] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const travellerName =
    getGuestName(traveller) || `Traveller ${travellerIndex + 1}`;
  const documents = traveller.kycDocuments || [];

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const fileName = event.target.files?.[0]?.name || "";
    setSelectedFileName(fileName);
    setFeedback(
      fileName ? "File selected. Click Upload to save this document." : ""
    );
  }

  function handleRemoveSelectedFile() {
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }

    setSelectedFileName("");
    setFeedback("");
  }

  async function handleUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fileInput = form.elements.namedItem("kycFile") as HTMLInputElement | null;
    const file = fileInput?.files?.[0];

    if (!file) {
      setFeedback("Choose a file before uploading.");
      return;
    }

    try {
      setFeedback("");
      await onUpload({
        documentType: selectedDocumentType,
        file,
        travellerId: traveller.id,
      });
      form.reset();
      setSelectedFileName("");
      setFeedback("Document uploaded.");
    } catch (error) {
      setFeedback(getErrorMessage(error));
    }
  }

  return (
    <article className="min-w-0 max-w-full rounded-[7px] border border-border bg-background p-3 sm:p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 className="truncate font-heading text-[15px] font-bold leading-tight text-secondary">
            {travellerName}
          </h3>
          <p className="mt-1 font-sans text-[11px] font-semibold text-secondary/55">
            {traveller.type === "child" ? "Child traveller" : "Adult traveller"}
          </p>
        </div>
        <span className="w-fit rounded-full bg-[#fff4e8] px-3 py-1 font-sans text-[10px] font-bold text-brand-text">
          {documents.length > 0 ? `${documents.length} Uploaded` : "Not Uploaded"}
        </span>
      </div>

      <div className="mt-3 grid min-w-0 grid-cols-1 gap-2">
        {documents.length > 0 ? (
          documents.map((document) => (
            <div key={document.id} className="flex min-w-0 items-center gap-3">
            <a
              href={getBookingKycDocumentUrl(document.fileUrl)}
              target="_blank"
              rel="noreferrer"
              className="content-fit-button flex min-w-0 items-center justify-between gap-3 rounded-[6px] border border-button-outline bg-white px-3 py-2 font-sans text-[11px] font-bold text-button-outline transition-colors hover:border-button-outline hover:text-button-outline"
            >
              <span className="min-w-0 truncate">
                {document.documentLabel}
                <span className="font-medium text-secondary/45">
                  {" "}
                  - {document.uploadedBy}
                </span>
              </span>
              <ExternalLink className="size-3.5 shrink-0" strokeWidth={1.8} />
            </a>
            <button
              type="button"
              disabled={isUploading}
              aria-label={`Remove ${document.documentLabel} for ${travellerName}`}
              onClick={async () => {
                try {
                  setFeedback("");
                  await onRemove({ travellerId: traveller.id, documentId: document.id });
                  setFeedback("Document removed. You can upload a new document.");
                } catch (error) {
                  setFeedback(getErrorMessage(error));
                }
              }}
              className="flex shrink-0 items-center gap-1.5 font-sans text-[11px] font-bold text-button-outline disabled:opacity-50"
            >
              <Trash2 className="size-3.5" strokeWidth={1.8} />
              Remove
            </button>
            </div>
          ))
        ) : (
          <p className="rounded-[6px] border border-dashed border-primary/20 bg-white px-3 py-2 font-sans text-[11px] font-semibold text-secondary/55">
            No KYC document uploaded yet.
          </p>
        )}
      </div>

      <form onSubmit={handleUpload} className="mt-3 grid min-w-0 grid-cols-1 gap-2 lg:grid-cols-[180px_minmax(0,1fr)_auto]">
        <select
          value={selectedDocumentType}
          onChange={(event) => setDocumentType(event.target.value as KycDocumentType)}
          className="h-10 w-full min-w-0 max-w-full rounded-[6px] border border-border bg-white px-3 font-sans text-[12px] font-semibold text-secondary outline-none focus:border-primary focus:ring-3 focus:ring-primary/15"
        >
          {documentOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <input
          name="kycFile"
          ref={fileInputRef}
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
          onChange={handleFileChange}
          className="h-10 w-full min-w-0 max-w-full rounded-[6px] border border-border bg-white px-3 py-2 font-sans text-[11px] font-semibold text-secondary file:mr-2 file:rounded-[5px] file:border-0 file:bg-brand-button-dark file:px-3 file:py-1 file:text-[10px] file:font-bold file:text-white"
        />
        <Button
          type="submit"
          disabled={isUploading}
          className="h-10 gap-2 px-5 text-[13px] font-normal"
        >
          <Upload className="size-4" strokeWidth={1.8} />
          {isUploading ? "Uploading" : "Upload"}
        </Button>
      </form>
      {feedback ? (
        <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p
            className={cn(
              "font-sans text-[11px] font-semibold",
              selectedFileName ? "text-brand-text" : "text-secondary/55"
            )}
          >
            {feedback}
          </p>
          {selectedFileName ? (
            <button
              type="button"
              onClick={handleRemoveSelectedFile}
              className="flex w-fit items-center gap-1.5 font-sans text-[11px] font-bold text-button-outline transition-colors hover:text-button-outline"
            >
              <Trash2 className="size-3.5" strokeWidth={1.8} />
              Remove
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

function BookingKycSection({
  bookings,
  isLoading,
  isUploading,
  onSelectBooking,
  onUpload,
  onRemove,
  selectedBooking,
}: {
  bookings: UserBooking[];
  isLoading: boolean;
  isUploading: boolean;
  onRemove: (payload: { travellerId: string; documentId: string }) => Promise<void>;
  onSelectBooking: (bookingId: string) => void;
  onUpload: (payload: {
    documentType: KycDocumentType;
    file: File;
    travellerId: string;
  }) => Promise<void>;
  selectedBooking: UserBooking | null;
}) {
  const travellers = selectedBooking ? getBookingTravellers(selectedBooking) : [];
  const documentOptions =
    selectedBooking && isInternationalBooking(selectedBooking)
      ? internationalKycDocumentOptions
      : domesticKycDocumentOptions;

  return (
    <section className="mt-4 rounded-[8px] border border-border bg-white p-4 shadow-[0_14px_34px_rgba(50,50,50,0.035)] sm:mt-6 sm:p-6">
      <div className="flex items-start gap-3">
        <IdCard className="mt-0.5 size-5 text-brand-text" strokeWidth={1.8} />
        <div>
          <h2 className="font-heading text-[17px] font-bold text-secondary">
            KYC Documents
          </h2>
          <p className="mt-1 font-sans text-[12px] text-secondary/70">
            Upload identity related documents for each traveller in a booking.
          </p>
        </div>
      </div>

      {isLoading ? (
        <div className="mt-5 rounded-[7px] border border-border bg-background px-4 py-8 text-center">
          <Loader2 className="mx-auto size-5 animate-spin text-brand-text" strokeWidth={2} />
          <p className="mt-2 font-sans text-[12px] font-semibold text-secondary/60">
            Loading your bookings...
          </p>
        </div>
      ) : null}

      {!isLoading && bookings.length === 0 ? (
        <div className="mt-5 rounded-[7px] border border-dashed border-primary/25 bg-primary/5 px-4 py-8 text-center">
          <p className="font-sans text-[13px] font-bold text-secondary">
            No bookings found
          </p>
          <p className="mt-1 font-sans text-[12px] leading-[1.5] text-secondary/62">
            KYC uploads will appear here after you book a tour.
          </p>
        </div>
      ) : null}

      {!isLoading && bookings.length > 0 ? (
        <>
          <div className="mt-5">
            <FieldLabel>Select Booking</FieldLabel>
            <select
              value={selectedBooking?.booking.id || ""}
              onChange={(event) => onSelectBooking(event.target.value)}
              className="mt-2 h-11 w-full min-w-0 max-w-full rounded-[6px] border border-border bg-white px-4 font-sans text-[13px] font-semibold text-secondary outline-none transition-colors focus:border-primary focus:ring-3 focus:ring-primary/15"
            >
              {bookings.map((booking) => (
                <option key={booking.booking.id} value={booking.booking.id}>
                  {getUserBookingReference(booking)} -{" "}
                  {booking.tour?.tourName || booking.booking.tourId}
                </option>
              ))}
            </select>
          </div>

          <div className="mt-5 grid min-w-0 grid-cols-1 gap-3">
            {travellers.map((traveller, index) => (
              <BookingKycTravellerCard
                key={`${selectedBooking?.booking.id}:${traveller.id || index}`}
                documentOptions={selectedBooking && isInternationalBooking(selectedBooking) && traveller.isNri
                  ? nriKycDocumentOptions
                  : documentOptions}
                isUploading={isUploading}
                onUpload={onUpload}
                onRemove={onRemove}
                traveller={traveller}
                travellerIndex={index}
              />
            ))}
          </div>

          <p className="mt-4 rounded-[7px] border border-primary/15 bg-primary/5 px-3 py-2 font-sans text-[11px] font-semibold leading-[1.5] text-secondary/62">
            Once documents are uploaded for every traveller in this booking, the
            Ancient Trails admin team will be notified by email.
          </p>
        </>
      ) : null}
    </section>
  );
}

export function AccountPageContent() {
  const toast = useToast();
  const [travellerUser, setTravellerUser] = useState<TravellerUser | null>(null);
  const [profileForm, setProfileForm] =
    useState<ProfileFormState>(emptyProfileForm);
  const [profilePhoto, setProfilePhoto] = useState("");
  const [photoFileName, setPhotoFileName] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);
  const [isMobileOtpOpen, setIsMobileOtpOpen] = useState(false);
  const [isRequestingMobileOtp, setIsRequestingMobileOtp] = useState(false);
  const [isVerifyingMobileOtp, setIsVerifyingMobileOtp] = useState(false);
  const [mobileOtp, setMobileOtp] = useState("");
  const [mobileOtpTarget, setMobileOtpTarget] = useState("");
  const [mobileOtpCooldownSeconds, setMobileOtpCooldownSeconds] = useState(0);
  const [kycBookings, setKycBookings] = useState<UserBooking[]>([]);
  const [selectedKycBookingId, setSelectedKycBookingId] = useState("");
  const [isKycLoading, setIsKycLoading] = useState(true);
  const [isKycUploading, setIsKycUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mobileOtpAutoVerifyTimeoutRef = useRef<number | null>(null);

  const savedProfileForm = useMemo(
    () => getProfileFormFromUser(travellerUser),
    [travellerUser]
  );
  const initials = useMemo(
    () => getTravellerInitials(travellerUser),
    [travellerUser]
  );
  const isProfileDirty = useMemo(
    () => !areProfileFormsEqual(profileForm, savedProfileForm),
    [profileForm, savedProfileForm]
  );
  const emailWarningMessage = useMemo(
    () => getEmailWarningMessage(profileForm.email),
    [profileForm.email]
  );
  const mobileWarningMessage = useMemo(
    () => getMobileWarningMessage(profileForm.mobileNumber),
    [profileForm.mobileNumber]
  );
  const isEmailChanged =
    getComparableProfileForm(profileForm).email !==
    getComparableProfileForm(savedProfileForm).email;
  const isMobileNumberChanged =
    getComparableProfileForm(profileForm).mobileNumber !==
    getComparableProfileForm(savedProfileForm).mobileNumber;
  const isAddingInitialMobileNumber =
    isMobileNumberChanged && !getComparableProfileForm(savedProfileForm).mobileNumber;
  const selectedKycBooking = useMemo(
    () =>
      kycBookings.find((booking) => booking.booking.id === selectedKycBookingId) ||
      kycBookings[0] ||
      null,
    [kycBookings, selectedKycBookingId]
  );

  useEffect(() => {
    const frameId = window.requestAnimationFrame(() => {
      const session = getTravellerSession();
      const user = session?.user ?? null;

      setTravellerUser(user);
      setProfileForm(getProfileFormFromUser(user));

      if (user) {
        setProfilePhoto(getStoredProfilePhoto(user.id));
      } else {
        setProfilePhoto("");
      }
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, []);

  useEffect(() => {
    let isMounted = true;

    async function loadKycBookings() {
      setIsKycLoading(true);

      try {
        const response = await listTravellerBookings();

        if (!isMounted) {
          return;
        }

        const bookings = response.data.bookings;

        setKycBookings(bookings);
        setSelectedKycBookingId((current) => current || bookings[0]?.booking.id || "");
      } catch (error) {
        if (isMounted) {
          setKycBookings([]);
          toast.error("KYC bookings unavailable", getErrorMessage(error));
        }
      } finally {
        if (isMounted) {
          setIsKycLoading(false);
        }
      }
    }

    loadKycBookings();

    return () => {
      isMounted = false;
    };
  }, [toast]);

  useEffect(() => {
    return () => {
      if (mobileOtpAutoVerifyTimeoutRef.current) {
        window.clearTimeout(mobileOtpAutoVerifyTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (mobileOtpCooldownSeconds <= 0) {
      return;
    }

    const timerId = window.setInterval(() => {
      setMobileOtpCooldownSeconds((seconds) => Math.max(seconds - 1, 0));
    }, 1000);

    return () => {
      window.clearInterval(timerId);
    };
  }, [mobileOtpCooldownSeconds]);

  const updateProfileForm = <TKey extends keyof ProfileFormState>(
    key: TKey,
    value: ProfileFormState[TKey]
  ) => {
    setProfileForm((current) => ({
      ...current,
      [key]: value,
    }));
  };

  const updateNationality = (value: string | null) => {
    const nationality =
      value === "Indian" || value === "Other" ? value : "";

    setProfileForm((current) => ({
      ...current,
      nationality,
      otherNationality: nationality === "Other" ? current.otherNationality : "",
    }));
  };

  const updateMobileNumber = (value: string) => {
    const mobileNumber = getDisplayMobileNumber(value);

    setProfileForm((current) => ({
      ...current,
      mobileNumber,
    }));

    if (mobileOtpTarget && normalizeMobileDraft(mobileNumber) !== mobileOtpTarget) {
      setIsMobileOtpOpen(false);
      setMobileOtp("");
      setMobileOtpTarget("");
      setMobileOtpCooldownSeconds(0);
    }
  };

  const resetProfileForm = () => {
    setProfileForm(getProfileFormFromUser(travellerUser));
    setStatusMessage("");
    setErrorMessage("");
    setIsMobileOtpOpen(false);
    setMobileOtp("");
    setMobileOtpTarget("");
    setMobileOtpCooldownSeconds(0);

    toast.info("Changes reset", "Your account form has been restored.");
  };

  const handlePhotoChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    if (!file.type.startsWith("image/")) {
      const message = "Please choose an image file.";

      setErrorMessage(message);
      toast.error("Photo upload failed", message);
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      const message = "Profile photo must be smaller than 2 MB.";

      setErrorMessage(message);
      toast.error("Photo upload failed", message);
      return;
    }

    const reader = new FileReader();

    reader.onload = () => {
      const photoData = typeof reader.result === "string" ? reader.result : "";

      setProfilePhoto(photoData);
      setPhotoFileName(file.name);
      setErrorMessage("");
      toast.success("Photo updated", "Your profile photo is now visible in the header.");

      if (travellerUser && photoData) {
        saveStoredProfilePhoto(travellerUser.id, photoData);
      }
    };

    reader.readAsDataURL(file);
  };

  const removeProfilePhoto = () => {
    setProfilePhoto("");
    setPhotoFileName("");

    if (travellerUser) {
      removeStoredProfilePhoto(travellerUser.id);
    }

    toast.info("Photo removed", "Your profile avatar has been reset.");
  };

  const handleKycUpload = async (payload: {
    documentType: KycDocumentType;
    file: File;
    travellerId: string;
  }) => {
    if (!selectedKycBooking || isKycUploading) {
      return;
    }

    setIsKycUploading(true);

    try {
      const response = await uploadTravellerBookingKycDocument({
        bookingId: selectedKycBooking.booking.id,
        ...payload,
      });

      setKycBookings((current) =>
        current.map((booking) =>
          booking.booking.id === response.data.booking.id
            ? {
                ...booking,
                booking: response.data.booking,
              }
            : booking
        )
      );
      toast.success(
        "KYC document uploaded",
        "Your document has been saved with this booking."
      );
    } catch (error) {
      const message = getErrorMessage(error);

      toast.error("KYC upload failed", message);
      throw error;
    } finally {
      setIsKycUploading(false);
    }
  };

  const handleKycRemove = async (payload: { travellerId: string; documentId: string }) => {
    if (!selectedKycBooking || isKycUploading) return;
    setIsKycUploading(true);
    try {
      const response = await removeTravellerBookingKycDocument({
        bookingId: selectedKycBooking.booking.id,
        ...payload,
      });
      setKycBookings((current) => current.map((item) => item.booking.id === response.data.booking.id
        ? { ...item, booking: response.data.booking }
        : item));
      toast.success("KYC document removed", "You can now upload a new document.");
    } catch (error) {
      toast.error("Unable to remove document", getErrorMessage(error));
      throw error;
    } finally {
      setIsKycUploading(false);
    }
  };

  const validateProfileDraft = () => {
    const nationalityValue = getNationalityValue(profileForm);
    const emailMessage = getEmailWarningMessage(profileForm.email);

    if (emailMessage) {
      setErrorMessage(emailMessage);
      toast.error("Email required", emailMessage);
      return null;
    }

    const mobileMessage = getMobileWarningMessage(profileForm.mobileNumber);

    if (mobileMessage) {
      setErrorMessage(mobileMessage);
      toast.error("Phone number required", mobileMessage);
      return null;
    }

    if (profileForm.nationality === "Other" && !nationalityValue) {
      const message = "Please enter your country name.";

      setErrorMessage(message);
      toast.error("Country name required", message);
      return null;
    }

    return nationalityValue;
  };

  const saveProfileChanges = async (mobileNumberOtp?: string) => {
    const nationalityValue = validateProfileDraft();

    if (nationalityValue === null) {
      return;
    }

    const isOtpSave = Boolean(mobileNumberOtp);

    if (isOtpSave) {
      setIsVerifyingMobileOtp(true);
    } else {
      setIsSaving(true);
    }

    try {
      const response = await updateTravellerProfile({
        firstName: profileForm.firstName,
        lastName: profileForm.lastName,
        email: profileForm.email,
        mobileNumber: profileForm.mobileNumber,
        mobileNumberOtp,
        gender: profileForm.gender,
        nationality: nationalityValue,
        dateOfBirth: profileForm.dateOfBirth,
      });

      saveTravellerSession(response.data);
      setTravellerUser(response.data.user);
      setProfileForm(getProfileFormFromUser(response.data.user));
      setIsMobileOtpOpen(false);
      setMobileOtp("");
      setMobileOtpTarget("");
      setMobileOtpCooldownSeconds(0);
      setStatusMessage(response.message);
      toast.success("Profile saved", response.message);
    } catch (error) {
      const message = getErrorMessage(error);

      setErrorMessage(message);
      toast.error("Profile save failed", message);
    } finally {
      if (isOtpSave) {
        setIsVerifyingMobileOtp(false);
      } else {
        setIsSaving(false);
      }
    }
  };

  const requestMobileChangeOtpFor = async (mobileNumber: string) => {
    setStatusMessage("");
    setErrorMessage("");
    setIsRequestingMobileOtp(true);

    try {
      const response = await requestTravellerProfileMobileChangeOtp(
        mobileNumber
      );

      setMobileOtp("");
      setMobileOtpTarget(response.data.mobileNumber);
      setIsMobileOtpOpen(true);
      setMobileOtpCooldownSeconds(60);
      toast.success("OTP sent", response.message);
    } catch (error) {
      const message = getErrorMessage(error);

      setErrorMessage(message);
      toast.error("Could not send OTP", message);
    } finally {
      setIsRequestingMobileOtp(false);
    }
  };

  const requestMobileChangeOtp = async () => {
    await requestMobileChangeOtpFor(profileForm.mobileNumber);
  };

  const verifyMobileOtpAndSave = async (otpValue: string) => {
    const trimmedOtp = otpValue.trim();

    setStatusMessage("");
    setErrorMessage("");

    if (!/^\d{6}$/.test(trimmedOtp)) {
      const message = "OTP must be 6 digits.";

      setErrorMessage(message);
      toast.error("Invalid OTP", message);
      return;
    }

    if (mobileOtpTarget !== normalizeMobileDraft(profileForm.mobileNumber)) {
      const message = "Mobile number changed. Please request a new OTP.";

      setErrorMessage(message);
      toast.error("Request OTP again", message);
      setIsMobileOtpOpen(false);
      setMobileOtp("");
      setMobileOtpTarget("");
      return;
    }

    await saveProfileChanges(trimmedOtp);
  };

  const handleMobileOtpChange = (value: string) => {
    const otpValue = value.replace(/\D/g, "").slice(0, 6);

    setMobileOtp(otpValue);

    if (mobileOtpAutoVerifyTimeoutRef.current) {
      window.clearTimeout(mobileOtpAutoVerifyTimeoutRef.current);
    }

    if (
      !isMobileOtpOpen ||
      isVerifyingMobileOtp ||
      !/^\d{6}$/.test(otpValue)
    ) {
      return;
    }

    mobileOtpAutoVerifyTimeoutRef.current = window.setTimeout(() => {
      void verifyMobileOtpAndSave(otpValue);
    }, 650);
  };

  const handleSaveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setStatusMessage("");
    setErrorMessage("");

    if (!isProfileDirty) {
      toast.info("No changes", "Edit your account details before saving.");
      return;
    }

    if (validateProfileDraft() === null) {
      return;
    }

    if (isMobileNumberChanged && !isAddingInitialMobileNumber) {
      if (!isMobileOtpOpen) {
        await requestMobileChangeOtp();
        return;
      }

      await verifyMobileOtpAndSave(mobileOtp);
      return;
    }

    await saveProfileChanges();
  };

  return (
    <>
      <main id="main-content" tabIndex={-1} className="min-h-screen overflow-x-hidden bg-background text-secondary lg:overflow-x-visible">
      <div className="grid min-h-screen lg:grid-cols-[280px_minmax(0,1fr)]">
        <UserSidebar activeLabel="My Account" />

        <section className="min-w-0">
          <DashboardTopBar />

          <div className="mx-auto w-full max-w-[1220px] px-3 py-5 sm:px-6 sm:py-8 lg:px-8 lg:py-10">
            <section className="relative overflow-hidden pb-5 sm:pb-8">

              <div className="relative">
                <h1 className="font-heading text-[30px] font-bold leading-none text-secondary sm:text-[34px]">
                  My Account
                </h1>
                <p className="mt-3 font-sans text-[13px] font-medium text-secondary/70">
                  Manage your personal information and account details.
                </p>
              </div>
            </section>

            <section className="rounded-[8px] border border-border bg-white p-4 shadow-[0_14px_34px_rgba(50,50,50,0.035)] sm:p-6">
              <h2 className="border-l-2 border-primary pl-3 font-heading text-[17px] font-bold text-secondary">
                Personal Information
              </h2>

              <form
                className="mt-5 grid gap-5 sm:mt-6 sm:gap-8 xl:grid-cols-[minmax(0,680px)_280px]"
                onSubmit={handleSaveProfile}
              >
                <div className="space-y-5 sm:space-y-6">
                  {statusMessage ? (
                    <div className="flex items-start gap-3 rounded-[7px] border border-[#bfe5ca] bg-[#f0fbf3] px-4 py-3 font-sans text-[12px] font-semibold leading-[1.45] text-[#2f7d3b]">
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
                      {statusMessage}
                    </div>
                  ) : null}

                  {errorMessage ? (
                    <div className="rounded-[7px] border border-[#f1c4bb] bg-[#fff4f1] px-4 py-3 font-sans text-[12px] font-semibold leading-[1.45] text-[#b33620]">
                      {errorMessage}
                    </div>
                  ) : null}

                  <div className="rounded-[8px] border border-border/80 bg-white p-4 sm:p-5">
                    <h3 className="font-heading text-[15px] font-bold text-secondary">
                      Basic Details
                    </h3>
                    <div className="mt-4 grid gap-5 sm:grid-cols-2">
                      <div>
                        <FieldLabel>First Name*</FieldLabel>
                        <TextInput
                          value={profileForm.firstName}
                          onChange={(value) => updateProfileForm("firstName", value)}
                          placeholder="First name"
                          autoComplete="given-name"
                          icon={<UserRound className="size-4" strokeWidth={1.8} />}
                        />
                      </div>

                      <div>
                        <FieldLabel>Last Name*</FieldLabel>
                        <TextInput
                          value={profileForm.lastName}
                          onChange={(value) => updateProfileForm("lastName", value)}
                          placeholder="Last name"
                          autoComplete="family-name"
                          icon={<UserRound className="size-4" strokeWidth={1.8} />}
                        />
                      </div>

                      <div>
                        <FieldLabel>Email Address*</FieldLabel>
                        <TextInput
                          type="email"
                          value={profileForm.email}
                          onChange={(value) => updateProfileForm("email", value)}
                          placeholder="Email address"
                          autoComplete="email"
                          icon={<Mail className="size-4" strokeWidth={1.8} />}
                        />
                        {isEmailChanged && emailWarningMessage ? (
                          <p className="mt-2 font-sans text-[11px] font-semibold leading-[1.45] text-[#b33620]">
                            {emailWarningMessage}
                          </p>
                        ) : null}
                        {isEmailChanged && !emailWarningMessage ? (
                          <p className="mt-2 flex items-center gap-1.5 font-sans text-[11px] font-semibold leading-[1.45] text-[#2f8f46]">
                            <CheckCircle2 className="size-3.5" strokeWidth={2} />
                            Email looks valid and will be checked before saving.
                          </p>
                        ) : null}
                      </div>

                      <div>
                        <FieldLabel>Phone Number*</FieldLabel>
                        <div className="mt-2 flex h-11 items-center gap-3 rounded-[6px] border border-border bg-white px-4 text-secondary/48 transition-colors focus-within:border-primary focus-within:ring-3 focus-within:ring-primary/15">
                          <Phone className="size-4" strokeWidth={1.8} />
                          <input
                            type="tel"
                            inputMode="numeric"
                            autoComplete="tel"
                            value={profileForm.mobileNumber}
                            onChange={(event) => updateMobileNumber(event.target.value)}
                            maxLength={15}
                            placeholder="Phone number with country code"
                            className="h-full min-w-0 flex-1 bg-transparent font-sans text-[13px] font-medium text-secondary outline-none placeholder:text-secondary/42"
                          />
                        </div>
                        {isMobileNumberChanged && mobileWarningMessage ? (
                          <p className="mt-2 font-sans text-[11px] font-semibold leading-[1.45] text-[#b33620]">
                            {mobileWarningMessage}
                          </p>
                        ) : null}
                      </div>

                      {isMobileNumberChanged && !isAddingInitialMobileNumber ? (
                        <div className="rounded-[7px] border border-primary/20 bg-primary/5 p-4 sm:col-span-2 sm:p-5">
                          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
                            <div className="min-w-0 flex-1">
                              <FieldLabel>
                                {isMobileOtpOpen
                                  ? "OTP for New Phone Number*"
                                  : "Phone Verification"}
                              </FieldLabel>
                              {isMobileOtpOpen ? (
                                <>
                                  <div className="mt-2 flex h-11 items-center gap-3 rounded-[6px] border border-border bg-white px-4 text-secondary/48 transition-colors focus-within:border-primary focus-within:ring-3 focus-within:ring-primary/15">
                                    <ShieldCheck className="size-4" strokeWidth={1.8} />
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      autoComplete="one-time-code"
                                      value={mobileOtp}
                                      onChange={(event) =>
                                        handleMobileOtpChange(event.target.value)
                                      }
                                      placeholder="Enter OTP"
                                      className="h-full min-w-0 flex-1 bg-transparent font-sans text-[13px] font-medium text-secondary outline-none placeholder:text-secondary/42"
                                    />
                                  </div>
                                </>
                              ) : (
                                <p className="mt-2 font-sans text-[12px] font-medium leading-[1.45] text-secondary/68">
                                  Verify this new number with OTP before saving.
                                </p>
                              )}
                            </div>

                            <Button
                              type="button"
                              variant="outline"
                              disabled={
                                isVerifyingMobileOtp ||
                                isRequestingMobileOtp ||
                                mobileOtpCooldownSeconds > 0 ||
                                Boolean(mobileWarningMessage) ||
                                (isEmailChanged && Boolean(emailWarningMessage))
                              }
                              onClick={requestMobileChangeOtp}
                              className="h-11 w-full justify-center px-5 text-[13px] font-normal sm:mt-[26px] sm:w-[190px]"
                            >
                              {isVerifyingMobileOtp
                                ? "Verifying..."
                                : isRequestingMobileOtp
                                  ? "Sending..."
                                  : isMobileOtpOpen && mobileOtpCooldownSeconds > 0
                                    ? `Resend OTP in ${mobileOtpCooldownSeconds}s`
                                    : isMobileOtpOpen
                                      ? "Resend OTP"
                                      : "Send OTP"}
                              {isRequestingMobileOtp || isVerifyingMobileOtp ? (
                                <Loader2 className="size-4 animate-spin" strokeWidth={2.2} />
                              ) : null}
                            </Button>

                            {isMobileOtpOpen ? (
                              <p className="font-sans text-[11px] font-medium leading-[1.45] text-secondary/62 sm:col-span-2">
                                Enter the 6-digit OTP. Code valid for 5 minutes. Your new number will save automatically.
                              </p>
                            ) : null}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="rounded-[8px] border border-border/80 bg-white p-4 sm:p-5">
                    <h3 className="font-heading text-[15px] font-bold text-secondary">
                      Traveller Details
                    </h3>
                    <div className="mt-4 grid gap-5 sm:grid-cols-2">
                      <div>
                        <FieldLabel>Gender</FieldLabel>
                        <div className="mt-2 grid grid-cols-2 gap-3">
                          {(["Male", "Female"] as const).map((gender) => (
                            <Button
                              key={gender}
                              type="button"
                              variant="outline"
                              onClick={() => updateProfileForm("gender", gender)}
                              className={`h-11 px-5 text-[13px] font-medium ${
                                profileForm.gender === gender
                                  ? "border-button-outline text-button-outline"
                                  : "border-button-outline text-button-outline hover:border-button-outline hover:text-white"
                              }`}
                            >
                              {gender}
                            </Button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <FieldLabel>Nationality*</FieldLabel>
                        <Select
                          value={profileForm.nationality || null}
                          onValueChange={updateNationality}
                        >
                          <SelectTrigger className="mt-2">
                            <SelectValue placeholder="Select nationality" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="Indian">Indian</SelectItem>
                            <SelectItem value="Other">Other</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      {profileForm.nationality === "Other" ? (
                        <div>
                          <FieldLabel>Country Name*</FieldLabel>
                          <TextInput
                            value={profileForm.otherNationality}
                            onChange={(value) =>
                              updateProfileForm("otherNationality", value)
                            }
                            placeholder="Enter country name"
                            autoComplete="country-name"
                          />
                        </div>
                      ) : null}

                      <div>
                        <FieldLabel>Date of Birth*</FieldLabel>
                        <Popover
                          open={isDatePickerOpen}
                          onOpenChange={setIsDatePickerOpen}
                        >
                          <PopoverTrigger
                            type="button"
                            className="mt-2 flex h-11 w-full items-center justify-between gap-3 rounded-[6px] border border-border bg-white px-4 font-sans text-[13px] font-medium text-secondary outline-none transition-colors hover:border-primary/70 focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/15 data-[popup-open]:border-primary data-[popup-open]:ring-3 data-[popup-open]:ring-primary/15"
                          >
                            <span
                              className={
                                profileForm.dateOfBirth
                                  ? "truncate"
                                  : "truncate text-secondary/45"
                              }
                            >
                              {formatCalendarDateLabel(profileForm.dateOfBirth) ||
                                "Select date of birth"}
                            </span>
                            <CalendarDays className="size-4 shrink-0 text-secondary/55" strokeWidth={1.8} />
                          </PopoverTrigger>
                          <PopoverContent className="w-auto p-2">
                            <Calendar
                              value={profileForm.dateOfBirth}
                              onChange={(value) => {
                                updateProfileForm("dateOfBirth", value);
                                setIsDatePickerOpen(false);
                              }}
                            />
                          </PopoverContent>
                        </Popover>
                      </div>
                    </div>
                  </div>

                  {isProfileDirty ? (
                    <div className="flex flex-wrap gap-3 pt-1">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={resetProfileForm}
                        className="min-w-[110px] px-6 font-normal"
                      >
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        disabled={
                          isSaving ||
                          isRequestingMobileOtp ||
                          isVerifyingMobileOtp ||
                          (isMobileNumberChanged && Boolean(mobileWarningMessage)) ||
                          (isEmailChanged && Boolean(emailWarningMessage))
                        }
                        className="min-w-[145px] px-6 font-normal"
                      >
                        {isVerifyingMobileOtp
                          ? "Verifying..."
                          : isSaving
                            ? "Saving..."
                            : isRequestingMobileOtp
                              ? "Sending OTP..."
                                : isMobileNumberChanged && !isAddingInitialMobileNumber
                                  ? isMobileOtpOpen
                                    ? "Verify & Save"
                                    : "Send OTP"
                                : "Save Changes"}
                        {isSaving || isRequestingMobileOtp || isVerifyingMobileOtp ? (
                          <Loader2 className="size-4 animate-spin" strokeWidth={2.2} />
                        ) : null}
                      </Button>
                    </div>
                  ) : null}
                </div>

                <aside className="order-first rounded-[8px] border border-border bg-primary/5 p-5 sm:order-none">
                  <p className="font-heading text-[16px] font-bold text-secondary">
                    Profile Photo
                  </p>
                  <div className="mt-5 flex flex-col items-center text-center">
                    <div className="relative grid size-[124px] place-items-center rounded-full bg-primary/10">
                      <div className="grid size-[88px] place-items-center overflow-hidden rounded-full">
                        {profilePhoto ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={profilePhoto}
                            alt="Profile preview"
                            className="size-full object-cover"
                          />
                        ) : (
                          <UserAvatar size="lg" initials={initials} />
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="absolute bottom-2 right-2 z-10 grid size-9 place-items-center rounded-full border-[3px] border-[#fff8f0] bg-primary text-white shadow-[0_8px_18px_rgba(50,50,50,0.16)] transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-primary/25"
                        aria-label="Upload profile photo"
                      >
                        <Camera className="size-4" strokeWidth={2.2} />
                      </button>
                    </div>

                    <p className="mt-3 max-w-[200px] font-sans text-[12px] leading-[1.4] text-secondary/65">
                      Choose a clear photo for your traveller profile.
                    </p>
                    {photoFileName ? (
                      <p className="mt-2 max-w-[210px] truncate font-sans text-[11px] font-medium text-secondary/60">
                        {photoFileName}
                      </p>
                    ) : null}

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handlePhotoChange}
                    />

                    <div className="mt-5 grid w-full gap-3">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => fileInputRef.current?.click()}
                        className="w-full justify-center gap-2 px-4 font-normal"
                      >
                        <Camera className="size-4" strokeWidth={1.8} />
                        Upload Photo
                      </Button>
                      {profilePhoto ? (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={removeProfilePhoto}
                          className="w-full justify-center gap-2 border-button-outline px-4 font-normal text-button-outline hover:border-button-outline hover:text-white"
                        >
                          <Trash2 className="size-4" strokeWidth={1.8} />
                          Remove Photo
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </aside>
              </form>
            </section>

            <BookingKycSection
              bookings={kycBookings}
              isLoading={isKycLoading}
              isUploading={isKycUploading}
              onSelectBooking={setSelectedKycBookingId}
              onUpload={handleKycUpload}
              onRemove={handleKycRemove}
              selectedBooking={selectedKycBooking}
            />
          </div>
        </section>
      </div>
      </main>

    </>
  );
}
