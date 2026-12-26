import { NextRequest, NextResponse } from "next/server";
import { COOKIE_NAME, verifySessionToken } from "@/lib/jwt";
import { createSupabaseSyncAdminClient, createSupabaseUserClient } from "@/lib/server/supabase-auth";

export const dynamic = "force-dynamic";

const SYNC_COLLECTIONS = ["myList", "watchHistory", "profiles", "presence", "apkSources", "settings"] as const;
const MAX_ACCOUNT_ID_LENGTH = 128;
type SyncCollection = (typeof SYNC_COLLECTIONS)[number];
type SyncRecord = Partial<Record<SyncCollection, unknown>>;

const localSyncStore = new Map<string, SyncRecord>();

function isSyncCollection(value: unknown): value is SyncCollection {
  return typeof value === "string" && SYNC_COLLECTIONS.includes(value as SyncCollection);
}

function response(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, max-age=0" } });
}

async function authenticatedAccountId(request: NextRequest): Promise<string | null> {
  const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const token = bearer
    || request.cookies.get(COOKIE_NAME)?.value
    || request.cookies.get("FLIXCASA_SESSION")?.value
    || request.cookies.get("FLIXCASA_USER_SESSION")?.value;
  if (!token) return null;
  const session = await verifySessionToken(token);
  return session?.accountId || null;
}

async function syncClientForAccount(request: NextRequest, accountId: string) {
  const adminClient = createSupabaseSyncAdminClient();
  if (adminClient) return { client: adminClient, error: null as NextResponse | null };

  const accessToken = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!accessToken) return { client: null, error: null as NextResponse | null };
  const client = createSupabaseUserClient(accessToken);
  if (!client) return { client: null, error: response({ error: "Account sync storage is not configured" }, 503) };
  const { data, error } = await client.auth.getUser(accessToken);
  if (error || !data.user) return { client: null, error: response({ error: "Supabase session is invalid" }, 401) };
  if (data.user.id !== accountId) return { client: null, error: response({ error: "Forbidden" }, 403) };
  return { client, error: null as NextResponse | null };
}

export async function GET(request: NextRequest) {
  const authenticatedId = await authenticatedAccountId(request);
  if (!authenticatedId) return response({ error: "Authentication required" }, 401);

  const requestedId = request.nextUrl.searchParams.get("accountId")?.trim();
  if (!requestedId || requestedId.length > MAX_ACCOUNT_ID_LENGTH) return response({ error: "Valid accountId is required" }, 400);
  if (requestedId !== authenticatedId) return response({ error: "Forbidden" }, 403);

  const storage = await syncClientForAccount(request, authenticatedId);
  if (storage.error) return storage.error;
  const supabase = storage.client;
  if (supabase) {
    const { data, error } = await supabase.from("flixcasa_sync")
      .select("collection,data")
      .eq("account_id", authenticatedId);
    if (error) {
      console.error("sync.read_failed", { code: error.code || "unknown" });
      return response({ error: "Account sync storage is unavailable" }, 503);
    }
    return response({ success: true, source: "supabase", accountId: authenticatedId, data: Object.fromEntries((data || []).map((row) => [row.collection, row.data])) });
  }

  return response({ success: true, source: "local", accountId: authenticatedId, data: localSyncStore.get(authenticatedId) || {} });
}

export async function POST(request: NextRequest) {
  const authenticatedId = await authenticatedAccountId(request);
  if (!authenticatedId) return response({ error: "Authentication required" }, 401);

  const body = await request.json().catch(() => null) as { accountId?: unknown; collection?: unknown; value?: unknown } | null;
  if (!body || !isSyncCollection(body.collection) || body.value === undefined) {
    return response({ error: "Valid collection and value are required" }, 400);
  }
  if (typeof body.accountId !== "string" || body.accountId.length > MAX_ACCOUNT_ID_LENGTH) {
    return response({ error: "Valid accountId is required" }, 400);
  }
  if (body.accountId !== authenticatedId) return response({ error: "Forbidden" }, 403);

  const storage = await syncClientForAccount(request, authenticatedId);
  if (storage.error) return storage.error;
  const supabase = storage.client;
  if (supabase) {
    const { error } = await supabase.from("flixcasa_sync").upsert({
      account_id: authenticatedId,
      collection: body.collection,
      data: body.value,
      updated_at: new Date().toISOString(),
    }, { onConflict: "account_id,collection" });
    if (error) {
      console.error("sync.write_failed", { code: error.code || "unknown", collection: body.collection });
      return response({ error: "Account sync storage is unavailable" }, 503);
    }
    return response({ success: true, synced: true, source: "supabase", accountId: authenticatedId, collection: body.collection });
  }

  localSyncStore.set(authenticatedId, { ...(localSyncStore.get(authenticatedId) || {}), [body.collection]: body.value });
  return response({ success: true, synced: true, source: "local", accountId: authenticatedId, collection: body.collection });
}
