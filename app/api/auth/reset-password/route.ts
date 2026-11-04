import { NextResponse } from "next/server";

export const dynamic = "force-static";

export function POST() {
	return NextResponse.json({ error: "Password reset uses the hosted API in the static app." }, { status: 501 });
}
