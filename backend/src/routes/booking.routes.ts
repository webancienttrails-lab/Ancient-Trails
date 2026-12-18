import { getCancellationRequestPreview, requestBookingCancellation } from "../controllers/bookingCancellationRequest.controller";
import { startCancellationRefund, cancelAdminBookingGuests, updateGuestCancellationRefund } from "../controllers/bookingCancellationRequest.controller";
import { requestAdminBookingLeadOtp, verifyAdminBookingLeadOtp } from "../controllers/bookingLead.controller";
import { Router } from "express";
import { createAdminReviewPaymentOrder, createBookingReviewBankTransfer } from "../controllers/bookingReview.controller";
import { Booking } from "../models/booking.model";
import { formatBookingReview } from "../services/booking/booking-review-policy";
import { HttpError } from "../utils/httpError";
import { bookingReviewRateLimit, cancelReviewPayment, createReviewPaymentOrder, generateBookingReviewLink, getBookingReview, revokeBookingReviewLink, submitBookingReview, verifyReviewPayment } from "../controllers/bookingReview.controller";
import { getAdminBookingVoucher, getTravellerBookingVoucher, updateAdminBookingVoucher } from "../controllers/bookingVoucher.controller";
import { listBookingReceipts, listTravellerPaymentReceipts, shareBookingReceipt, downloadSharedBookingReceipt, receiptPdfUpload } from "../controllers/bookingReceipts.controller";
import { updateBookingInvoice, previewBookingInvoice } from "../controllers/bookingInvoice.controller";
import { verifyBookingTcsExemption, recordAdminBookingReceipt } from "../controllers/booking.controller";
import { authorizePrebookingKycUpload, uploadPrebookingKycDocument } from "../controllers/booking.controller";
import {
  bankTransferConfig, createInitialBankTransfer, createCustomerBankTransfer, getCustomerBankTransfer,
  createAdminBankTransfer, getAdminBankTransfer, refreshAdminBankTransfer, closeAdminBankTransfer,
} from "../controllers/smartCollect.controller";

import {
  archiveBooking,
  bookingKycUpload,
  cancelBookingPaymentOrder,
  cancelAdminBookingPaymentLink,
  cancelPendingBookingSafely as cancelPendingBooking,
  createAdminBookingPaymentLink,
  createBookingBalancePaymentOrder,
  createBooking,
  createBookingPaymentOrder,
  createOfflineBooking,
  createBookingRecoveryPaymentOrder,
  deleteBooking,
  getBookingConfirmation,
  getOfflineBookingSubmission,
  getBookingPaymentOrderStatus,
  getBookingRecovery,
  listAdminBookingPaymentLinks,
  listBookingAccommodationOptions,
  listBookings,
  listTravellerBookings,
  markPendingBookingExpired,
  refreshAdminBookingPaymentLinkStatus,
  resendAdminBookingPaymentLinkWhatsapp,
  sendBookingRecoveryEmailManually,
  sendBookingFinalPaymentWhatsappManually,
  sendAdminBookingFeedbackWhatsapp,
  updateBooking,
  updateBookingAirFlightCharges,
  updateBookingTravelDetails,
  uploadAdminBookingKycDocument,
  uploadTravellerBookingKycDocument,
  removeTravellerBookingKycDocument,
  verifyBookingBalancePayment,
  verifyBookingPayment,
  verifyRazorpayWebhook,
} from "../controllers/booking.controller";
import { requireAdmin } from "../middleware/adminAuth";

export const publicBookingRoutes = Router();
publicBookingRoutes.use("/review", bookingReviewRateLimit);
publicBookingRoutes.get("/review/:token", getBookingReview);
publicBookingRoutes.post("/review/:token/submit", submitBookingReview);
publicBookingRoutes.post("/review/:token/payment/order", createReviewPaymentOrder);
publicBookingRoutes.post("/review/:token/payment/bank-transfer", createBookingReviewBankTransfer);
publicBookingRoutes.post("/review/:token/payment/verify", verifyReviewPayment);
publicBookingRoutes.post("/review/:token/payment/cancel", cancelReviewPayment);
publicBookingRoutes.get("/payment-receipts/:token.pdf", downloadSharedBookingReceipt);
publicBookingRoutes.post("/kyc/upload", authorizePrebookingKycUpload, bookingKycUpload.single("document"), uploadPrebookingKycDocument);

publicBookingRoutes.get("/bank-transfer/config", bankTransferConfig);
publicBookingRoutes.post("/bank-transfer", createInitialBankTransfer);
publicBookingRoutes.get("/:id/bank-transfer", getCustomerBankTransfer);
publicBookingRoutes.post("/:id/bank-transfer", createCustomerBankTransfer);
publicBookingRoutes.post("/offline", createOfflineBooking);
publicBookingRoutes.post("/payment/order", createBookingPaymentOrder);
publicBookingRoutes.post("/payment/cancel", cancelBookingPaymentOrder);
publicBookingRoutes.post("/payment/verify", verifyBookingPayment);
publicBookingRoutes.post("/payment/webhook", verifyRazorpayWebhook);
publicBookingRoutes.get("/payment/orders/:orderId/status", getBookingPaymentOrderStatus);
publicBookingRoutes.get("/me", listTravellerBookings);
publicBookingRoutes.get("/:id/receipts", listTravellerPaymentReceipts);
publicBookingRoutes.delete("/:id/kyc/:travellerId/:documentId", removeTravellerBookingKycDocument);
publicBookingRoutes.get("/:id/cancel-request", getCancellationRequestPreview);
publicBookingRoutes.post("/:id/cancel-request", requestBookingCancellation);
publicBookingRoutes.post(
  "/:id/kyc",
  bookingKycUpload.single("document"),
  uploadTravellerBookingKycDocument
);
publicBookingRoutes.post("/:id/balance-payment/order", createBookingBalancePaymentOrder);
publicBookingRoutes.post("/:id/balance-payment/verify", verifyBookingBalancePayment);
publicBookingRoutes.get("/:id/voucher", getTravellerBookingVoucher);
publicBookingRoutes.get("/:id/confirmation", getBookingConfirmation);
publicBookingRoutes.get("/:id/offline-submission", getOfflineBookingSubmission);
publicBookingRoutes.get("/:id/recovery", getBookingRecovery);
publicBookingRoutes.post("/:id/recovery/payment/order", createBookingRecoveryPaymentOrder);

const router = Router();

router.use(requireAdmin);
router.post("/:id/review-payment/order", createAdminReviewPaymentOrder);
router.use(async (request, _response, next) => {
  const parts = request.path.split("/").filter(Boolean);
  const paymentAction = request.method === "POST" && ["payment-links", "bank-transfer", "final-payment-whatsapp"].includes(parts[1] || "");
  const recordingPayment = request.method === "PATCH" && parts.length === 1 && request.body?.amountPaid !== undefined;
  if (paymentAction || recordingPayment) {
    const booking = await Booking.findById(parts[0]);
    if (!booking) throw new HttpError(404, "Booking not found");
    if ((paymentAction || Number(request.body.amountPaid) > (booking.amountPaid || 0)) && !formatBookingReview(booking)?.termsAccepted) {
      throw new HttpError(409, "Customer acceptance of the current booking Terms & Conditions is required before collecting payment");
    }
  }
  next();
});
router.post("/:id/review-link", generateBookingReviewLink);
router.delete("/:id/review-link", revokeBookingReviewLink);
router.get("/:id/voucher", getAdminBookingVoucher);
router.patch("/:id/voucher", updateAdminBookingVoucher);
router.get("/:id/receipts", listBookingReceipts);
router.post("/:id/receipts", recordAdminBookingReceipt);
router.post("/:id/receipts/:receiptId/share", receiptPdfUpload.single("receipt"), shareBookingReceipt);
router.patch("/:id/invoice", updateBookingInvoice);
router.post("/:id/invoice/preview", previewBookingInvoice);
router.patch("/:id/tcs-exemption", verifyBookingTcsExemption);

router.post("/lead/request-otp", requestAdminBookingLeadOtp);
router.post("/lead/verify-otp", verifyAdminBookingLeadOtp);
router.get("/", listBookings);
router.post("/:id/cancellation-request/refund", startCancellationRefund);
router.post("/:id/guest-cancellations", cancelAdminBookingGuests);
router.patch("/:id/guest-cancellations/:actionId/refund", updateGuestCancellationRefund);
router.get("/:id/bank-transfer", getAdminBankTransfer);
router.post("/:id/bank-transfer", createAdminBankTransfer);
router.post("/:id/bank-transfer/:accountId/refresh", refreshAdminBankTransfer);
router.post("/:id/bank-transfer/:accountId/close", closeAdminBankTransfer);
router.post("/accommodation-options", listBookingAccommodationOptions);
router.post(
  "/:id/kyc",
  bookingKycUpload.single("document"),
  uploadAdminBookingKycDocument
);
router.patch("/:id/archive", archiveBooking);
router.post("/:id/recovery-email", sendBookingRecoveryEmailManually);
router.post("/:id/feedback-whatsapp", sendAdminBookingFeedbackWhatsapp);
router.post("/:id/final-payment-whatsapp", sendBookingFinalPaymentWhatsappManually);
router.get("/:id/payment-links", listAdminBookingPaymentLinks);
router.post("/:id/payment-links", createAdminBookingPaymentLink);
router.post(
  "/:id/payment-links/:linkId/resend-whatsapp",
  resendAdminBookingPaymentLinkWhatsapp
);
router.post(
  "/:id/payment-links/:linkId/refresh",
  refreshAdminBookingPaymentLinkStatus
);
router.post("/:id/payment-links/:linkId/cancel", cancelAdminBookingPaymentLink);
router.patch("/:id/cancel", cancelPendingBooking);
router.patch("/:id/expire", markPendingBookingExpired);
router.patch("/:id/air-flight-charges", updateBookingAirFlightCharges);
router.patch("/:id/travel-details", updateBookingTravelDetails);
router.patch("/:id", updateBooking);
router.delete("/:id", deleteBooking);
router.post("/", createBooking);

export default router;
