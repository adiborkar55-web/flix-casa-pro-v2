import { NextRequest } from "next/server";
import { POST as login } from "../login/route";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
	const body = await request.json().catch(() => null) as Record<string, unknown> | null;
	if (!body) return Response.json({ error: "Invalid request body." }, { status: 400 });
	const headers = new Headers(request.headers);
	headers.delete("content-length");
	headers.set("content-type", "application/json");
	const forwardedRequest = new Request(request.url, {
		method: "POST",
		headers,
		body: JSON.stringify({ ...body, mode: "signup" }),
	});
	return login(new NextRequest(forwardedRequest));
}
