import { AIRFARE_NOTE } from "./airfare";
import { getBookingTaxBreakdown } from "./booking-tax";
import { addContainedPdfImage } from "./pdf-image";

export type BookingVoucherContent = {
  inclusions: string[];
  exclusions: string[];
  termsAndConditions: string[];
  specialInstructions: string;
  additionalRemarks: string;
};

export type BookingVoucherRecord = {
  voucherNumber: string; revision: number; content: BookingVoucherContent; updatedAt: string | null;
};
export type BookingVoucherRevision = {
  revision: number; content: BookingVoucherContent; changedAt: string; changedBy: string;
};

type VoucherTraveller = {
  id?: string; type?: "adult" | "child"; title?: string; firstName?: string; lastName?: string;
  countryCode?: string; mobileNumber?: string; email?: string; gender?: string;
};

export type BookingVoucherSource = {
  booking: {
    id: string; bookingReference?: string; tourId: string; createdAt?: string | null; updatedAt?: string | null;
    paymentCurrency?: string; paymentCapturedAt?: string | null; totalGuest: number; adultCount: number;
    guestDetails: VoucherTraveller[]; travellers: VoucherTraveller[];
    grandTotal?: number; amountPaid?: number; depositAmount?: number; balanceAmount?: number;
    subtotal?: number; gstPercentage?: number; gstAmount?: number; packageTotal?: number;
    tcsApplicable?: boolean; tcsPercentage?: number; tcsAmount?: number; tcsExemptionVerified?: boolean;
    airFlightCharges?: number; airfareExcluded?: boolean; airfareAddedAt?: string | null;
    airfareIncludedInTotal?: boolean; balanceDueDate?: string | null;
    hotelDetails?: Array<{ destination: string; hotel: string; category: string; nights: number }>;
    flightDetails?: Array<{ transportType?: "flight" | "train"; from: string; to: string; airline: string; seats: number; dateTime: string }>;
    pricingSnapshot?: { departureDate?: string | null; returnDate?: string | null;
      accommodation?: { optionTitle?: string; rooms?: Array<{ id: string; title?: string; bedSummary?: string }> } } | null;
  };
  tour: { tourName: string; durationDn: string; destinationId: string;
    accommodationDetails?: string[]; flightDetails?: string[]; inclusions?: string[]; exclusions?: string[] } | null;
  departure: { departureDate: string | null; returnDate: string | null } | null;
  destination: { destinationName: string; city: string; state: string; countryRegion: string } | null;
};

export const defaultVoucherTerms = [
  "Carry valid government ID proof for every traveller.",
  "Report at the communicated location and time before departure.",
  "Airline and railway schedules, baggage allowances and route changes are governed by carrier rules.",
  "Any extra expenses due to delay, accident, illness or personal choices are payable by the traveller.",
  "Anything not specifically mentioned in inclusions remains excluded.",
];

export function getDefaultBookingVoucherContent(booking: BookingVoucherSource): BookingVoucherContent {
  return { inclusions: getVoucherInclusions(booking), exclusions: getVoucherExclusions(booking),
    termsAndConditions: [...defaultVoucherTerms], specialInstructions: "", additionalRemarks: "" };
}

const dateFormatter = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" });

export function loadVoucherLogoDataUrl(source: string): Promise<string> {
  if (!source || typeof window === "undefined") return Promise.resolve("");
  return new Promise(resolve => {
    const image = new window.Image();
    const timer = setTimeout(() => resolve(""), 8000);
    image.crossOrigin = "anonymous";
    image.onload = () => {
      clearTimeout(timer);
      try {
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d");
        if (!context) { resolve(""); return; }
        context.drawImage(image, 0, 0);
        resolve(canvas.toDataURL("image/png"));
      } catch { resolve(""); }
    };
    image.onerror = () => { clearTimeout(timer); resolve(""); };
    image.src = source;
  });
}


function parseDate(value?: string | null) {
  if (!value) {
    return null;
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(value?: string | null, fallback = "Not set") {
  const date = parseDate(value);

  return date ? dateFormatter.format(date).replace(",", "") : fallback;
}

function formatPdfCurrency(amount?: number, currency = "INR") {
  return `${currency} ${new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: 0,
  }).format(Math.max(0, Math.round(amount || 0)))}`;
}

function formatPdfAmount(amount?: number) {
  return new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: 0,
  }).format(Math.max(0, Math.round(amount || 0)));
}

function getVoucherTourDetails(booking: BookingVoucherSource) {
  return (booking.tour || {}) as NonNullable<BookingVoucherSource["tour"]> & {
    accommodationDetails?: string[];
    exclusions?: string[];
    flightDetails?: string[];
    inclusions?: string[];
  };
}

function getVoucherDateTime(value?: string | null) {
  const date = parseDate(value);

  if (!date) {
    return "-";
  }

  return `${formatDate(value)}, ${date.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

function getVoucherNights(booking: BookingVoucherSource) {
  const departureDate = parseDate(
    booking.departure?.departureDate || booking.booking.pricingSnapshot?.departureDate
  );
  const returnDate = parseDate(
    booking.departure?.returnDate || booking.booking.pricingSnapshot?.returnDate
  );

  if (!departureDate || !returnDate) {
    return "";
  }

  const days = Math.max(
    1,
    Math.round((returnDate.getTime() - departureDate.getTime()) / 86_400_000) + 1
  );

  return `${Math.max(0, days - 1)} Night${days === 2 ? "" : "s"}`;
}

function getVoucherHotelRows(booking: BookingVoucherSource) {
  if (booking.booking.hotelDetails?.length) {
    return booking.booking.hotelDetails.map((detail) => ({
      ...detail, nights: `${detail.nights} Night${detail.nights === 1 ? "" : "s"}`,
    }));
  }
  const rooms = booking.booking.pricingSnapshot?.accommodation?.rooms || [];
  const nights = getVoucherNights(booking) || "-";
  const destination = getUserBookingLocation(booking);
  const tourDetails = getVoucherTourDetails(booking);

  if (tourDetails.accommodationDetails?.length) {
    return tourDetails.accommodationDetails.slice(0, 5).map((hotel, index) => ({
      category: rooms[index]?.bedSummary || "Selected stay",
      destination,
      hotel,
      nights,
    }));
  }

  if (rooms.length > 0) {
    return rooms.slice(0, 5).map((room) => ({
      category: room.bedSummary || "Selected stay",
      destination,
      hotel: room.title || "Accommodation arranged by Ancient Trails",
      nights,
    }));
  }

  return [
    {
      category: "Selected stay",
      destination,
      hotel:
        booking.booking.pricingSnapshot?.accommodation?.optionTitle ||
        "Accommodation arranged by Ancient Trails",
      nights,
    },
  ];
}

function getVoucherFlightRows(booking: BookingVoucherSource) {
  if (booking.booking.flightDetails?.length) {
    return booking.booking.flightDetails.map((detail) => ({
      ...detail, airline: detail.transportType === "train" ? `Train: ${detail.airline}` : detail.airline, seats: String(detail.seats), dateTime: getVoucherDateTime(detail.dateTime),
    }));
  }
  const tourDetails = getVoucherTourDetails(booking);
  const seats = String(booking.booking.totalGuest || 1);
  const departureDate = formatDate(
    booking.departure?.departureDate || booking.booking.pricingSnapshot?.departureDate
  );
  const returnDate = formatDate(
    booking.departure?.returnDate || booking.booking.pricingSnapshot?.returnDate
  );

  if (tourDetails.flightDetails?.length) {
    return tourDetails.flightDetails.slice(0, 5).map((detail, index) => ({
      airline: detail,
      dateTime: index === 0 ? departureDate : returnDate,
      from: index === 0 ? "Departure city" : getUserBookingLocation(booking),
      seats,
      to: index === 0 ? getUserBookingLocation(booking) : "Return city",
    }));
  }

  return [
    {
      airline: booking.booking.airfareExcluded && !booking.booking.airfareAddedAt && !booking.booking.airFlightCharges
        ? "Flight / Train Charges: To Be Added"
        : "Flight / train details will be shared after carrier confirmation",
      dateTime: departureDate,
      from: "Departure city",
      seats,
      to: getUserBookingLocation(booking),
    },
    {
      airline: "Final airline schedule will be shared before departure",
      dateTime: returnDate,
      from: getUserBookingLocation(booking),
      seats,
      to: "Return city",
    },
  ];
}

function getVoucherInclusions(booking: BookingVoucherSource) {
  const tourDetails = getVoucherTourDetails(booking);

  return tourDetails.inclusions?.length
    ? tourDetails.inclusions
    : [
        "Accommodation in selected hotels as per booking.",
        "Meals, sightseeing and transfers included in the tour package.",
        ...(booking.booking.airFlightCharges ? ["Flight / Train Charges shown separately in the final booking amount."] : []),
        "Tour assistance from the Ancient Trails team.",
        "Applicable taxes as shown in the payment summary.",
      ];
}

function getVoucherExclusions(booking: BookingVoucherSource) {
  const tourDetails = getVoucherTourDetails(booking);

  return tourDetails.exclusions?.length
    ? tourDetails.exclusions
    : [
        "Personal expenses such as laundry, telephone, shopping and beverages.",
        "Any increase in Flight / Train Charges, airport taxes or government levies after booking.",
        "Visa, permits or entrance fees unless mentioned in inclusions.",
        "Expenses caused by delays, accidents, illness or itinerary changes.",
        "Anything not specifically mentioned in the inclusions.",
      ];
}

function getTotalAmount(booking: BookingVoucherSource) {
  return (
    booking.booking.grandTotal ||
    booking.booking.amountPaid ||
    booking.booking.depositAmount ||
    0
  );
}

function getTourPackageAmount(booking: BookingVoucherSource) {
  if (booking.booking.airfareIncludedInTotal) return getTotalAmount(booking);
  return Math.max(
    0,
    getTotalAmount(booking) - (booking.booking.airFlightCharges || 0)
  );
}

function getPaidAmount(booking: BookingVoucherSource) {
  if (booking.booking.amountPaid && booking.booking.amountPaid > 0) {
    return booking.booking.amountPaid;
  }

  const totalAmount = getTotalAmount(booking);

  if (typeof booking.booking.balanceAmount === "number" && totalAmount > 0) {
    return Math.max(0, totalAmount - booking.booking.balanceAmount);
  }

  return 0;
}

function getBalanceAmount(booking: BookingVoucherSource) {
  if (typeof booking.booking.balanceAmount === "number") {
    return booking.booking.balanceAmount;
  }

  return Math.max(0, getTotalAmount(booking) - getPaidAmount(booking));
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

function getBookingTravellers(booking: BookingVoucherSource): VoucherTraveller[] {
  return booking.booking.travellers.length > 0
    ? booking.booking.travellers
    : booking.booking.guestDetails.map((guest, index) => ({
        ...guest,
        ageOnDeparture: undefined,
        id: `guest-${index + 1}`,
        kycDocuments: [],
        type:
          index < booking.booking.adultCount
            ? ("adult" as const)
            : ("child" as const),
      }));
}

export function getUserBookingLocation(item: BookingVoucherSource) {
  const destination = item.destination;

  if (!destination) {
    return item.tour?.destinationId || "Destination to be announced";
  }

  return [
    destination.destinationName || destination.city,
    destination.state || destination.countryRegion,
  ]
    .filter(Boolean)
    .join(", ");
}

export function getUserBookingReference(item: BookingVoucherSource) {
  return item.booking.bookingReference || `ATB-${item.booking.id.slice(-8).toUpperCase()}`;
}

export function getUserBookingTitle(item: BookingVoucherSource) {
  return item.tour?.tourName || item.booking.tourId || "Ancient Trails Tour";
}

export function getUserBookingDuration(item: BookingVoucherSource) {
  return item.tour?.durationDn || "Duration to be announced";
}

export async function createBookingVoucherPdf(booking: BookingVoucherSource, options: { logoDataUrl?: string; content?: BookingVoucherContent; voucherNumber?: string } = {}) {
  const content = options.content || getDefaultBookingVoucherContent(booking);
  const currency = booking.booking.paymentCurrency || "INR";
  const reference = options.voucherNumber || getUserBookingReference(booking);
  const primaryGuest = booking.booking.guestDetails[0];
  const travellers = getBookingTravellers(booking);
  const issueDate = getVoucherDateTime(
    booking.booking.paymentCapturedAt || booking.booking.updatedAt
  );
  const departureDate = formatDate(
    booking.departure?.departureDate || booking.booking.pricingSnapshot?.departureDate
  );
  const returnDate = formatDate(
    booking.departure?.returnDate || booking.booking.pricingSnapshot?.returnDate
  );
  const totalAmount = getTotalAmount(booking);
  const subtotal = booking.booking.subtotal || getTourPackageAmount(booking);
  const gstPercentage = booking.booking.gstPercentage || 0;
  const gstAmount = booking.booking.gstAmount || 0;
  const airFlightCharges = booking.booking.airFlightCharges || 0;

  {
    const { default: jsPDF } = await import("jspdf");
    const pdf = new jsPDF({
      format: "a4",
      orientation: "portrait",
      unit: "pt",
    });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 26;
    const navy: [number, number, number] = [24, 49, 79];
    const orange: [number, number, number] = [212, 114, 32];
    const orangeText: [number, number, number] = [214, 106, 26];
    const orangeDark: [number, number, number] = [169, 80, 0];
    const paleOrange: [number, number, number] = [255, 244, 236];
    const paleBlue: [number, number, number] = [238, 247, 253];
    const lineColor: [number, number, number] = [232, 222, 214];
    const bodyTextSize = 10.5;
    const tableTextSize = 7.8;
    const logoDataUrl = options.logoDataUrl || "";

    const text = (
      value: string,
      x: number,
      y: number,
      options: {
        align?: "left" | "center" | "right";
        color?: [number, number, number];
        size?: number;
        style?: "bold" | "normal";
      } = {}
    ) => {
      pdf.setFont("helvetica", options.style || "normal");
      pdf.setFontSize(options.size || 9);
      pdf.setTextColor(...(options.color || navy));
      pdf.text(value.replace(/\bair\s*\/\s*(?:train|flight)(?:\s+(?:fare(?:\s+charges)?|details))?\b/ig, "Flight / Train Details"), x, y, { align: options.align || "left" });
    };

    const rounded = (
      x: number,
      y: number,
      width: number,
      height: number,
      fill: [number, number, number] = [255, 255, 255]
    ) => {
      pdf.setFillColor(...fill);
      pdf.setDrawColor(...lineColor);
      pdf.roundedRect(x, y, width, height, 6, 6, "FD");
    };

    const header = (showVoucherTitle = false) => {
      text(issueDate, margin, 24, { color: [88, 103, 122], size: 7 });
      text("Booking Confirmation Voucher", pageWidth - margin, 24, {
        align: "right",
        color: [88, 103, 122],
        size: 7,
        style: "bold",
      });
      if (logoDataUrl) {
        addContainedPdfImage(pdf, logoDataUrl, {
          x: margin + 12, y: 48, width: 100, height: 48,
        });
      } else {
        pdf.setFillColor(...orangeDark);
        pdf.roundedRect(margin + 18, 50, 58, 38, 6, 6, "F");
        text("ancient", margin + 47, 66, {
          align: "center",
          color: [255, 255, 255],
          size: 13,
          style: "bold",
        });
        text("trails", margin + 47, 81, {
          align: "center",
          color: [255, 255, 255],
          size: 13,
          style: "bold",
        });
        text("A QUEST FOR", margin + 47, 101, {
          align: "center",
          color: orangeText,
          size: 5,
          style: "bold",
        });
        text("INDIAN HERITAGE", margin + 47, 109, {
          align: "center",
          color: orangeText,
          size: 5,
          style: "bold",
        });
      }
      text("Ancient", pageWidth / 2 - 8, 62, {
        align: "right",
        color: navy,
        size: 18,
        style: "bold",
      });
      text("Trails", pageWidth / 2 - 4, 62, {
        color: orangeText,
        size: 18,
        style: "bold",
      });
      text("Ancient Trails LLP", pageWidth / 2, 82, {
        align: "center",
        color: navy,
        size: 9,
        style: "bold",
      });
      text("+91 7272900202", pageWidth / 2 - 62, 104, {
        align: "right",
        color: navy,
        size: 7,
      });
      text("travelwith@ancient-trails.com", pageWidth / 2 + 22, 104, {
        color: navy,
        size: 7,
      });
      if (showVoucherTitle) {
        text("Booking Confirmation Voucher", pageWidth / 2, 146, {
          align: "center",
          color: navy,
          size: 18,
          style: "bold",
        });
        text("JOURNEYS  |  HERITAGE  |  MEMORABLE EXPERIENCES", pageWidth / 2, 164, {
          align: "center",
          color: [126, 139, 156],
          size: 5,
        });
        pdf.setDrawColor(...orange);
        pdf.line(pageWidth / 2 - 36, 154, pageWidth / 2 + 36, 154);
      }
    };

    const footer = (pageNumber: number) => {
      pdf.setFillColor(...navy);
      pdf.rect(0, pageHeight - 24, pageWidth, 24, "F");
      pdf.setFillColor(...orangeDark);
      pdf.rect(0, pageHeight - 27, pageWidth, 3, "F");
      text("www.ancient-trails.com", margin + 18, pageHeight - 9, {
        color: [255, 255, 255],
        size: 7,
      });
      text(`Page ${pageNumber} of ${pdf.getNumberOfPages()}`, pageWidth - margin, pageHeight - 9, {
        align: "right",
        color: [255, 255, 255],
        size: 7,
      });
    };

    const sectionTitle = (title: string, y: number, strap = "") => {
      const titleX = margin + 24;
      const titleSize = 13;

      rounded(margin, y, pageWidth - margin * 2, 36);
      text(title, titleX, y + 23, {
        color: navy,
        size: titleSize,
        style: "bold",
      });
      if (strap) {
        text(strap, pageWidth - margin - 8, y + 21, {
          align: "right",
          color: [126, 139, 156],
          size: 5,
        });
      }
    };

    const table = (
      startY: number,
      columns: Array<{ label: string; width: number }>,
      rows: string[][],
      rowHeight = 28
    ) => {
      const tableWidth = columns.reduce((sum, column) => sum + column.width, 0);
      let y = startY;
      let x = margin + 16;

      pdf.setFillColor(...paleBlue);
      pdf.rect(x, y, tableWidth, 22, "F");
      columns.forEach((column) => {
        text(column.label.toUpperCase(), x + 6, y + 14, {
          color: navy,
          size: 6,
          style: "bold",
        });
        x += column.width;
      });
      y += 22;
      rows.forEach((row) => {
        const actualHeight = Math.max(rowHeight, ...columns.map((column, index) => {
          pdf.setFontSize(tableTextSize);
          return pdf.splitTextToSize(row[index] || "-", column.width - 10).length * 10 + 12;
        }));
        x = margin + 16;
        columns.forEach((column, index) => {
          pdf.setDrawColor(...lineColor);
          pdf.rect(x, y, column.width, actualHeight, "S");
          pdf.setFont("helvetica", "normal");
          pdf.setFontSize(tableTextSize);
          const lines = pdf.splitTextToSize(row[index] || "-", column.width - 10);
          text(lines.join("\n"), x + 6, y + 11, {
            color: [31, 52, 74],
            size: tableTextSize,
          });
          x += column.width;
        });
        y += actualHeight;
      });
      return y;
    };

    const bulletList = (items: string[], x: number, y: number, maxWidth: number, status?: "include" | "exclude") => {
      let currentY = y;
      items.forEach((item) => {
        if (status) {
          pdf.saveGraphicsState();
          pdf.setDrawColor(status === "include" ? "#2FAA5D" : "#DC2626");
          pdf.setLineWidth(1.2);
          pdf.setLineCap("round");
          if (status === "include") {
            pdf.line(x - 3, currentY - 4, x - 1, currentY - 2);
            pdf.line(x - 1, currentY - 2, x + 3, currentY - 6);
          } else {
            pdf.line(x - 3, currentY - 6, x + 3, currentY);
            pdf.line(x + 3, currentY - 6, x - 3, currentY);
          }
          pdf.restoreGraphicsState();
        } else {
          pdf.setFillColor(...orangeDark);
          pdf.circle(x, currentY - 3, 1.8, "F");
        }
        const lines = pdf.splitTextToSize(item, maxWidth);
        text(lines.join("\n"), x + 8, currentY, {
          color: [31, 52, 74],
          size: bodyTextSize,
        });
        currentY += Math.max(15, lines.length * 13);
      });
      return currentY;
    };

    header(true);
    let y = 186;
    const metricGap = 8;
    const metricWidth = (pageWidth - margin * 2 - metricGap * 3) / 4;
    [
      ["Booking Date", formatDate(booking.booking.createdAt)],
      ["Duration", getUserBookingDuration(booking)],
      ["Total Guest(s)", String(booking.booking.totalGuest || 1)],
      ["Price", formatPdfAmount(totalAmount)],
    ].forEach(([label, value], index) => {
      const metricX = margin + index * (metricWidth + metricGap);

      rounded(metricX, y, metricWidth, 58, index % 2 ? [255, 255, 255] : paleOrange);
      text(label.toUpperCase(), metricX + 18, y + 23, {
        color: [95, 110, 128],
        size: 6,
        style: "bold",
      });
      text(value, metricX + 18, y + 39, {
        color: navy,
        size: 10,
        style: "bold",
      });
    });
    y += 74;

    sectionTitle("BOOKING DETAILS", y, "TRAVEL  -  EXPLORE  -  DISCOVER");
    rounded(margin, y + 42, pageWidth - margin * 2, 116);
    const detailRows = [
      ["TOUR NAME", getUserBookingTitle(booking), "BOOKING ID", reference],
      ["CUSTOMER NAME", getGuestName(primaryGuest) || "Traveller", "CONTACT NUMBER", [primaryGuest?.countryCode, primaryGuest?.mobileNumber].filter(Boolean).join(" ") || "-"],
      ["TOUR DATE", `${departureDate} to ${returnDate}`, "TOTAL ROOMS", String(Math.max(1, getVoucherHotelRows(booking).length))],
    ];
    detailRows.forEach((row, index) => {
      const rowY = y + 68 + index * 28;
      text(row[0], margin + 44, rowY, { color: navy, size: 7, style: "bold" });
      text(`: ${row[1]}`, margin + 122, rowY, {
        color: [31, 52, 74],
        size: bodyTextSize,
      });
      text(row[2], margin + 310, rowY, { color: navy, size: 7, style: "bold" });
      text(`: ${row[3]}`, margin + 407, rowY, {
        color: [31, 52, 74],
        size: bodyTextSize,
      });
    });
    y += 176;

    const newContentPage = () => { pdf.addPage(); header(); return 142; };
    const travelSection = (title: string, start: number, columns: Array<{ label: string; width: number }>, rows: string[][], rowHeight: number, minimumHeight: number, strap: string) => {
      let currentY = start;
      const remaining = [...rows];
      while (remaining.length) {
        if (currentY + 160 > pageHeight - 45) currentY = newContentPage();
        let height = 22;
        const chunk: string[][] = [];
        while (remaining.length) {
          const row = remaining[0];
          pdf.setFontSize(tableTextSize);
          const nextHeight = Math.max(rowHeight, ...columns.map((column, i) => pdf.splitTextToSize(row[i] || "-", column.width - 10).length * 10 + 12));
          if (currentY + 66 + height + nextHeight > pageHeight - 45) break;
          chunk.push(remaining.shift()!);
          height += nextHeight;
        }
        if (!chunk.length) { currentY = newContentPage(); continue; }
        sectionTitle(title, currentY, strap);
        const panelHeight = Math.max(minimumHeight, height + 24);
        rounded(margin, currentY + 42, pageWidth - margin * 2, panelHeight);
        table(currentY + 54, columns, chunk, rowHeight);
        currentY += panelHeight + 60;
        if (remaining.length) currentY = newContentPage();
      }
      return currentY;
    };
    y = travelSection("HOTEL", y,
      [
        { label: "Destination", width: 130 },
        { label: "Hotel Name", width: 220 },
        { label: "Hotel Category", width: 95 },
        { label: "Night", width: 72 },
      ],
      getVoucherHotelRows(booking).map((row) => [
        row.destination,
        row.hotel,
        row.category,
        row.nights,
      ]),
      25, 124, "COMFORTABLE STAYS  -  GREAT LOCATIONS"
    );

    if (y + 160 > pageHeight - 45) y = newContentPage();
    sectionTitle("PASSENGERS", y, "TRAVELERS ON THIS BOOKING");
    rounded(margin, y + 42, pageWidth - margin * 2, 102);
    table(
      y + 54,
      [
        { label: "Full Name", width: 160 },
        { label: "Gender", width: 80 },
        { label: "Email", width: 170 },
        { label: "Phone", width: 107 },
      ],
      travellers.slice(0, 4).map((traveller) => [
        getGuestName(traveller) || "Traveller",
        traveller.gender || "-",
        traveller.email || primaryGuest?.email || "-",
        [traveller.countryCode, traveller.mobileNumber].filter(Boolean).join(" ") ||
          [primaryGuest?.countryCode, primaryGuest?.mobileNumber].filter(Boolean).join(" ") ||
          "-",
      ]),
      25
    );

    pdf.addPage();
    header();
    y = 142;
    y = travelSection("FLIGHT / TRAIN DETAILS", y,
      [
        { label: "From", width: 120 },
        { label: "To", width: 140 },
        { label: "Airline / Train", width: 145 },
        { label: "Seats", width: 50 },
        { label: "Date Time", width: 62 },
      ],
      getVoucherFlightRows(booking).map((row) => [
        row.from,
        row.to,
        row.airline,
        row.seats,
        row.dateTime,
      ]),
      42, 150, "JOURNEYS  -  CONNECTING DESTINATIONS  -  FLY TO EXPLORE"
    );

    const listSection = (title: string, startY: number, items: string[], strap: string, status?: "include" | "exclude", minimumHeight = 152) => {
      const width = pageWidth - margin * 2 - 66;
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(bodyTextSize);
      const remaining = (items.length ? items : ["None specified."]).flatMap(item => {
        const lines = pdf.splitTextToSize(item, width) as string[];
        return Array.from({ length: Math.ceil(lines.length / 26) }, (_, index) => lines.slice(index * 26, (index + 1) * 26).join("\n"));
      });
      let currentY = startY;
      while (remaining.length) {
        if (currentY + minimumHeight + 60 > pageHeight - 45) currentY = newContentPage();
        let height = 0;
        const chunk: string[] = [];
        while (remaining.length) {
          pdf.setFontSize(bodyTextSize);
          const rowHeight = Math.max(15, pdf.splitTextToSize(remaining[0], width).length * 13);
          if (currentY + 78 + height + rowHeight > pageHeight - 45) break;
          height += rowHeight;
          chunk.push(remaining.shift()!);
        }
        if (!chunk.length) { currentY = newContentPage(); continue; }
        sectionTitle(title, currentY, strap);
        const panelHeight = Math.max(minimumHeight, height + 36);
        rounded(margin, currentY + 42, pageWidth - margin * 2, panelHeight);
        bulletList(chunk, margin + 36, currentY + 66, width, status);
        currentY += panelHeight + 60;
        if (remaining.length) currentY = newContentPage();
      }
      return currentY;
    };

    y = listSection("INCLUSION", y, content.inclusions, "WHAT'S INCLUDED  -  TRAVEL WITH CONFIDENCE", "include");
    y = listSection("EXCLUSION", y, content.exclusions, "THINGS NOT INCLUDED  -  PLAN BETTER", "exclude");

    pdf.addPage();
    header();
    y = 142;
    y = listSection("TERMS AND CONDITIONS", y, content.termsAndConditions, "TRAVEL  -  EXPLORE  -  DISCOVER", undefined, 142);
    if (content.specialInstructions.trim()) y = listSection("SPECIAL INSTRUCTIONS", y, content.specialInstructions.split(/\r?\n/).filter(Boolean), "", undefined, 80);
    if (content.additionalRemarks.trim()) y = listSection("ADDITIONAL REMARKS", y, content.additionalRemarks.split(/\r?\n/).filter(Boolean), "", undefined, 80);

    if (y + 340 > pageHeight - 45) y = newContentPage();

    sectionTitle("PAYMENT DETAILS", y, "SECURE PAYMENTS  -  TRANSPARENT BILLING");
    const paymentPanelY = y + 42;
    const paymentPanelWidth = pageWidth - margin * 2;
    const paymentGridX = margin + 24;
    const paymentGridY = paymentPanelY + 24;
    const paymentCardGap = 8;
    const paymentCardWidth = (paymentPanelWidth - 48 - paymentCardGap) / 2;
    const paymentCardHeight = 24;
    const tax = getBookingTaxBreakdown(booking.booking);
    const paymentItems = [
      ["BASIC AMOUNT", formatPdfCurrency(subtotal, currency)],
      ["PACKAGE TOTAL (EXCLUDING TCS)", formatPdfCurrency(tax.packageTotal, currency)],
      [`TAX AMOUNT (GST ${gstPercentage}%)`, formatPdfCurrency(gstAmount, currency)],
      ...(tax.applicable ? [[tax.label, formatPdfCurrency(tax.amount, currency)]] : []),
      ...(booking.booking.airfareExcluded || airFlightCharges > 0 ? [["FLIGHT / TRAIN DETAILS", booking.booking.airfareAddedAt || airFlightCharges > 0 ? formatPdfCurrency(airFlightCharges, currency) : "To Be Added"]] : []),
      ["OUTSTANDING BALANCE", formatPdfCurrency(getBalanceAmount(booking), currency)],
      ["DUE DATE", formatDate(booking.booking.balanceDueDate || booking.booking.createdAt)],
      ["ROUNDOFF", formatPdfCurrency(0, currency)],
      ["TOTAL PAID", formatPdfCurrency(getPaidAmount(booking), currency)],
      ...(getPaidAmount(booking) > totalAmount ? [["REFUND DUE", formatPdfCurrency(getPaidAmount(booking) - totalAmount, currency)]] : []),
    ];
    const paymentGridRowCount = Math.ceil(paymentItems.length / 2);
    const paymentGridHeight =
      paymentGridRowCount * paymentCardHeight +
      Math.max(0, paymentGridRowCount - 1) * paymentCardGap;
    const grandTotalY = paymentGridY + paymentGridHeight + 10;
    const paymentPanelHeight = grandTotalY - paymentPanelY + 40;

    rounded(margin, paymentPanelY, paymentPanelWidth, paymentPanelHeight);
    paymentItems.forEach(([label, value], index) => {
      const columnIndex = index % 2;
      const rowIndex = Math.floor(index / 2);
      const cardX = paymentGridX + columnIndex * (paymentCardWidth + paymentCardGap);
      const cardY = paymentGridY + rowIndex * (paymentCardHeight + 8);
      const fill = rowIndex % 2 === 0 ? [255, 255, 255] : [253, 250, 247];

      rounded(cardX, cardY, paymentCardWidth, paymentCardHeight, fill as [number, number, number]);
      text(label, cardX + 10, cardY + 15.5, {
        color: navy,
        size: 7.2,
        style: "bold",
      });
      text(value, cardX + paymentCardWidth - 10, cardY + 15.5, {
        align: "right",
        color: [31, 52, 74],
        size: 9.8,
      });
    });

    rounded(margin + 24, grandTotalY, paymentPanelWidth - 48, 30, paleOrange);
    text(booking.booking.airfareExcluded && !booking.booking.airfareAddedAt && !airFlightCharges ? "CURRENT TOTAL (EXCLUDING Flight / Train Details)" : "GRAND TOTAL", margin + 44, grandTotalY + 20, {
      color: navy,
      size: 8,
      style: "bold",
    });
    text(formatPdfCurrency(totalAmount, currency), pageWidth - margin - 44, grandTotalY + 20, {
      align: "right",
      color: navy,
      size: 12,
      style: "bold",
    });

    y += paymentPanelHeight + 60;
    if (booking.booking.airfareExcluded && !booking.booking.airfareAddedAt && !airFlightCharges) {
      pdf.setFontSize(8);
      const noteLines = pdf.splitTextToSize(AIRFARE_NOTE.replace(/Air \/ Train fare(?: charges)?/g, "Flight / Train Details"), pageWidth - margin * 2);
      pdf.text(noteLines, margin, y);
      y += noteLines.length * 10 + 12;
    }
    rounded(margin, y, pageWidth - margin * 2, 64);
    text("CUSTOMER'S SIGNATURE", margin + 66, y + 21, {
      color: navy,
      size: 7,
      style: "bold",
    });
    pdf.setDrawColor(...lineColor);
    pdf.line(margin + 66, y + 44, margin + 280, y + 44);
    text("BOOKED BY", margin + 390, y + 21, {
      color: navy,
      size: 7,
      style: "bold",
    });
    text("Ancient Trails", margin + 390, y + 38, {
      color: [31, 52, 74],
      size: bodyTextSize,
    });

    for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
      pdf.setPage(page);
      footer(page);
    }
    return pdf;
  }
}
