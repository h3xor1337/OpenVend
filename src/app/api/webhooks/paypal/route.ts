import { paypalSandboxEnabled, reconcilePaypalOrder, verifyPaypalWebhook } from "@/lib/payments/paypal";

// A browser or endpoint checker can confirm the URL exists. This does not
// verify a payment, change orders, or expose sandbox credentials.
export function GET(): Response {
  return Response.json({ message: "PayPal webhook endpoint reachable. Add this URL in PayPal Sandbox Webhooks. Payment notifications require signed POST requests." }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request): Promise<Response> {
  if (!paypalSandboxEnabled()) return Response.json({ error: "Sandbox not configured" }, { status: 503 });
  let event: { event_type?: string; resource?: { id?: string; supplementary_data?: { related_ids?: { order_id?: string } } } };
  try { event = await request.json(); } catch { return Response.json({ error: "Invalid JSON" }, { status: 400 }); }
  if (!event || typeof event !== "object") return Response.json({ error: "Invalid event" }, { status: 400 });
  try {
    if (!await verifyPaypalWebhook(request.headers, event)) return Response.json({ error: "Invalid signature" }, { status: 401 });
    const approved = event.event_type === "CHECKOUT.ORDER.APPROVED";
    const completed = event.event_type === "PAYMENT.CAPTURE.COMPLETED";
    if (approved || completed) {
      const id = approved ? event.resource?.id : event.resource?.supplementary_data?.related_ids?.order_id;
      if (typeof id === "string") await reconcilePaypalOrder(id, approved);
    }
    return Response.json({ received: true });
  } catch {
    return Response.json({ error: "Reconciliation failed; retry" }, { status: 503 });
  }
}
