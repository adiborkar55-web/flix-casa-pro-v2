import { NextResponse } from "next/server";

export const dynamic = "force-static";

export function GET() {
	return NextResponse.json({ error: "Session validation uses the hosted API in the static app." }, { status: 501 });
}
