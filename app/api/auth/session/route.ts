import { NextRequest, NextResponse } from "next/server";
import { COOKIE_NAME, verifySessionToken } from "@/lib/jwt";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
	const token = request.cookies.get(COOKIE_NAME)?.value
		|| request.cookies.get("FLIXCASA_SESSION")?.value
		|| request.cookies.get("FLIXCASA_USER_SESSION")?.value;
	if (!token) return NextResponse.json({ error: "No session" }, { status: 401 });

	const session = await verifySessionToken(token);
	if (!session) return NextResponse.json({ error: "Invalid session" }, { status: 401 });

	return NextResponse.json({
		account: {
			id: session.accountId,
			email: session.email,
			name: session.name || session.email.split("@")[0],
			picture: session.picture,
			isRootAdmin: session.isRootAdmin,
		},
	}, { headers: { "Cache-Control": "no-store" } });
}
