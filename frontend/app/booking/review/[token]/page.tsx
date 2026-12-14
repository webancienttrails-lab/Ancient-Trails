import { BookingReviewPage } from "@/components/booking-review-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "Review Your Booking", robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <BookingReviewPage token={token} />;
}
