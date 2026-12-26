import { NextResponse } from "next/server";
import { COOKIE_NAME } from "@/lib/jwt";

export const dynamic = "force-dynamic";

export async function POST() {
	const response = NextResponse.json({ success: true }, { headers: { "Cache-Control": "no-store" } });
	for (const name of [COOKIE_NAME, "FLIXCASA_SESSION", "FLIXCASA_USER_SESSION"]) {
		response.cookies.set(name, "", {
			httpOnly: true,
			secure: process.env.NODE_ENV === "production",
			sameSite: "strict",
			maxAge: 0,
			path: "/",
		});
	}
	return response;
}
