import { getAuth } from "@/lib/auth";

export async function GET(request: Request): Promise<Response> {
  return getAuth().handler(request);
}

export async function POST(request: Request): Promise<Response> {
  if (new URL(request.url).pathname.replace(/\/+$/, "").endsWith("/sign-up/email")) {
    return new Response("Public registration disabled", { status: 403 });
  }
  return getAuth().handler(request);
}
