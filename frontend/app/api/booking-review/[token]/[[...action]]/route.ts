import { apiBaseUrl } from "@/lib/api";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ token: string; action?: string[] }> };
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" };

// Same-origin proxy lets a single public frontend tunnel reach the local API.
// This proxy exposes only the token-authorized review endpoints, never admin APIs.
async function forward(request: Request, context: Context) {
  const { token, action = [] } = await context.params;
  const path = action.join("/");
  if (!/^[a-f0-9]{64}$/.test(token) ||
      (request.method === "GET" ? path !== "" : !["submit", "payment/order", "payment/verify", "payment/cancel", "payment/bank-transfer"].includes(path))) {
    return Response.json({ success: false, message: "Invalid booking review request" }, { status: 404, headers });
  }
  const body = request.method === "POST" ? await request.text() : undefined;
  if (body && body.length > 4096) return Response.json({ success: false, message: "Request too large" }, { status: 413, headers });
  try {
    const result = await fetch(`${apiBaseUrl}/api/bookings/review/${token}${path ? "/" + path : ""}`, {
      method: request.method, body, headers: { "Content-Type": "application/json" },
      cache: "no-store", signal: AbortSignal.timeout(30000), redirect: "error",
    });
    const data = await result.json();
    return Response.json(data, { status: result.status, headers });
  } catch {
    return Response.json({ success: false, message: "Booking service is temporarily unavailable. Please retry shortly." }, { status: 502, headers });
  }
}

export const GET = forward;
export const POST = forward;
