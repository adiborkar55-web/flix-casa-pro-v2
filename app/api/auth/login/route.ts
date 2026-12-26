import { NextRequest, NextResponse } from "next/server";
import { sanitizeEmail, sanitizeInput } from "@/lib/sanitize";
import { COOKIE_NAME, createSessionToken } from "@/lib/jwt";
import { getClientIp, rateLimit } from "@/lib/rate-limit";
import { createSupabaseAuthClient } from "@/lib/server/supabase-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ROOT_ADMIN_EMAIL = (process.env.ROOT_ADMIN_EMAIL || "admin@flixcasa.local").trim().toLowerCase();
const LEGACY_SESSION_MAX_AGE = 10 * 365 * 24 * 60 * 60;

function errorResponse(message: string, status: number, code?: string) {
	return NextResponse.json({ error: message, ...(code ? { code } : {}) }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
	const ip = getClientIp(request);
	if (!rateLimit(ip, "auth-login").allowed) return errorResponse("Too many authentication attempts. Try again shortly.", 429);

	const body = await request.json().catch(() => null) as Record<string, unknown> | null;
	if (!body) return errorResponse("Invalid request body.", 400);

	const mode = body.mode === "signup" ? "signup" : "login";
	const rawEmail = typeof body.email === "string" ? body.email.trim() : "";
	const email = sanitizeEmail(rawEmail);
	const name = sanitizeInput(typeof body.name === "string" ? body.name : "");
	const password = typeof body.password === "string" ? body.password : "";
	const picture = typeof body.picture === "string" ? sanitizeInput(body.picture) : undefined;

	if (!email || password.length < 8 || (mode === "signup" && !name)) {
		return errorResponse("Enter a valid email and password (at least 8 characters).", 400);
	}

	const supabase = createSupabaseAuthClient();
	if (!supabase) {
		const missing = [
			!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ? "NEXT_PUBLIC_SUPABASE_URL" : "",
			!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ? "NEXT_PUBLIC_SUPABASE_ANON_KEY" : "",
		].filter(Boolean).join(", ");
		return errorResponse(`Cross-device authentication is not configured: missing ${missing || "Supabase server configuration"}.`, 503, "AUTH_BACKEND_UNCONFIGURED");
	}
	if (!process.env.JWT_SECRET?.trim()) {
		return errorResponse("Server session configuration is incomplete: JWT_SECRET is required.", 503, "SESSION_BACKEND_UNCONFIGURED");
	}

	try {
		const result = mode === "signup"
			? await supabase.auth.signUp({ email, password, options: { data: { name, picture } } })
			: await supabase.auth.signInWithPassword({ email, password });

		if (result.error) {
			const message = result.error.message.toLowerCase();
			if (mode === "signup" && (message.includes("already registered") || message.includes("already exists"))) {
				return errorResponse("An account with this email already exists. Log in instead.", 409);
			}
			if (mode === "login") return errorResponse("Email or password is incorrect.", 401);
			return errorResponse("Account creation failed. Please try again.", 400);
		}

		if (!result.data.user) return errorResponse("Authentication provider returned no account.", 502);
		if (!result.data.session) {
			return errorResponse("Check your email to confirm the account, then sign in.", 202);
		}

		const user = result.data.user;
		const account = {
			id: user.id,
			email: user.email || email,
			name: sanitizeInput(typeof user.user_metadata?.name === "string" ? user.user_metadata.name : name || email.split("@")[0]),
			picture: typeof user.user_metadata?.picture === "string" ? user.user_metadata.picture : picture,
			isRootAdmin: (user.email || email).toLowerCase() === ROOT_ADMIN_EMAIL,
		};
		const token = await createSessionToken({ ...account, accountId: account.id }, "3650d");
		const response = NextResponse.json({
			success: true,
			account,
			supabaseSession: {
				access_token: result.data.session.access_token,
				refresh_token: result.data.session.refresh_token,
			},
		}, { headers: { "Cache-Control": "no-store" } });

		response.cookies.set(COOKIE_NAME, token, {
			httpOnly: true,
			secure: process.env.NODE_ENV === "production",
			sameSite: "strict",
			maxAge: LEGACY_SESSION_MAX_AGE,
			path: "/",
		});
		response.cookies.set("FLIXCASA_USER_SESSION", token, {
			httpOnly: true,
			secure: process.env.NODE_ENV === "production",
			sameSite: "strict",
			maxAge: LEGACY_SESSION_MAX_AGE,
			path: "/",
		});
		response.cookies.set("FLIXCASA_SESSION", token, {
			httpOnly: true,
			secure: process.env.NODE_ENV === "production",
			sameSite: "strict",
			maxAge: LEGACY_SESSION_MAX_AGE,
			path: "/",
		});
		return response;
	} catch {
		return errorResponse("Authentication service timed out. Please retry.", 503);
	}
}
