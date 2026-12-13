import type { NextRequest } from "next/server";
import { GET as handleTmdbRequest } from "../../../src/app/api/tmdb/route";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return handleTmdbRequest(request);
}