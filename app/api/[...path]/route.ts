import { handleWebRequest } from "@/lib/server/web-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function proxy(request: Request) {
  const url = new URL(request.url);
  return handleWebRequest(request, url.pathname + url.search);
}
export { proxy as GET, proxy as POST, proxy as PUT, proxy as PATCH, proxy as DELETE, proxy as HEAD };
