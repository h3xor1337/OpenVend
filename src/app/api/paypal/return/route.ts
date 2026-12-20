import { env } from "@/lib/env";
import { reconcilePaypalOrder } from "@/lib/payments/paypal";
import { consumePublicBudget, consumeRateLimit } from "@/lib/rate-limit";

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const access = params.get("order");
  const externalId = params.get("token");
  if (!access || !externalId || !/^[A-Za-z0-9_-]{32}$/.test(access) || !/^[a-z0-9]{1,40}$/i.test(externalId)) {
    return new Response("Invalid checkout return", { status: 400 });
  }
  if (consumePublicBudget("paypal-return") && consumeRateLimit({ key: "paypal-return:" + access, limit: 10, windowMs: 60_000 })) {
    try { await reconcilePaypalOrder(externalId, true, access); }
    catch { console.warn("[paypal] return reconciliation failed; webhook can retry"); }
  }
  return Response.redirect(env().APP_URL + "/order/" + encodeURIComponent(access), 303);
}
