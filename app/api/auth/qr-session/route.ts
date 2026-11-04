import { NextResponse } from "next/server";

export const dynamic = "force-static";

export function GET() {
  return NextResponse.json({ error: "QR login requires the hosted server runtime." }, { status: 501 });
}

export function POST() {
  return NextResponse.json({ error: "QR login requires the hosted server runtime." }, { status: 501 });
}
