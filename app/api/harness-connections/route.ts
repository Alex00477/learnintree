import { harnessConnectionStatus } from "@/src/server";
export const dynamic = "force-dynamic";
export function GET() { return Response.json(harnessConnectionStatus(), { headers: { "Cache-Control": "no-store" } }); }
