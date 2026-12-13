import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const SYNC_COLLECTIONS = ["myList", "watchHistory", "profiles", "presence", "apkSources", "settings"] as const;
const MAX_ACCOUNT_ID_LENGTH = 128;
type SyncCollection = (typeof SYNC_COLLECTIONS)[number];
type SyncRecord = Partial<Record<SyncCollection, unknown>>;

const localSyncStore = new Map<string, SyncRecord>();

function isSyncCollection(value: unknown): value is SyncCollection {
  return typeof value === "string" && SYNC_COLLECTIONS.includes(value as SyncCollection);
}

function successResponse(body: unknown) {
  return NextResponse.json(body, {
    status: 200,
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}

export async function GET(request: NextRequest) {
  const accountId = new URL(request.url).searchParams.get("accountId")?.trim();
  if (accountId && accountId.length > MAX_ACCOUNT_ID_LENGTH) {
    return NextResponse.json({ error: "accountId is too long" }, { status: 400 });
  }

  return successResponse({
    success: true,
    source: "local",
    accountId: accountId || null,
    data: accountId ? localSyncStore.get(accountId) || {} : {},
  });
}

export async function POST(request: NextRequest) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const payload = body && typeof body === "object"
    ? body as { accountId?: unknown; collection?: unknown; value?: unknown }
    : {};
  const accountId = typeof payload.accountId === "string" && payload.accountId.trim()
    ? payload.accountId.trim()
    : "anonymous";
  if (accountId.length > MAX_ACCOUNT_ID_LENGTH) {
    return NextResponse.json({ error: "accountId is too long" }, { status: 400 });
  }

  if (!isSyncCollection(payload.collection)) {
    return successResponse({
      success: true,
      synced: false,
      source: "local",
      accountId,
      data: payload.value ?? null,
      warning: "Unsupported or missing sync collection",
    });
  }

  if (payload.value === undefined) {
    return successResponse({
      success: true,
      synced: false,
      source: "local",
      accountId,
      data: null,
      warning: "Missing sync value",
    });
  }

  const current = localSyncStore.get(accountId) || {};
  localSyncStore.set(accountId, {
    ...current,
    [payload.collection]: payload.value,
  });

  return successResponse({
    success: true,
    synced: true,
    source: "local",
    accountId,
    collection: payload.collection,
    data: payload.value,
  });
}
