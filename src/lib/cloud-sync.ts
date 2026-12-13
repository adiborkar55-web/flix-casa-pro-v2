import { cloudApi } from "@/lib/cloud-api";
import { supabase } from "@/lib/supabase";

export type SyncCollection = "myList" | "watchHistory" | "profiles" | "presence" | "apkSources" | "settings";

export async function syncCollection(accountId: string, collection: SyncCollection, value: unknown): Promise<void> {
  try {
    if (supabase) {
      await Promise.race([
        supabase.from("flixcasa_sync").upsert({ account_id: accountId, collection, data: value, updated_at: new Date().toISOString() }, { onConflict: "account_id,collection" }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("SUPABASE_SYNC_TIMEOUT")), 5000)),
      ]);
    }
  } catch {
    // Continue with the existing API/local fallback.
  }
  try {
    await fetch(cloudApi("/api/sync"), {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId, collection, value }),
    });
  } catch {
    // Local encrypted persistence remains the source of truth when cloud sync is unavailable.
  }
}

export async function getSyncedCollections(accountId: string): Promise<Partial<Record<SyncCollection, unknown>>> {
  try {
    if (supabase) {
      const result = await Promise.race([
        supabase.from("flixcasa_sync").select("collection,data").eq("account_id", accountId),
        new Promise<{ data: null; error: Error }>((_, reject) => setTimeout(() => reject(new Error("SUPABASE_SYNC_TIMEOUT")), 5000)),
      ]);
      if (!result.error && Array.isArray(result.data) && result.data.length) {
        return Object.fromEntries(result.data.map((row) => [row.collection, row.data])) as Partial<Record<SyncCollection, unknown>>;
      }
    }
  } catch {
    // Fall back to the existing API/local persistence path.
  }
  try {
    const response = await fetch(cloudApi(`/api/sync?accountId=${encodeURIComponent(accountId)}`), { credentials: "include", cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!response.ok) return {};
    const payload = await response.json().catch(() => null) as { data?: Partial<Record<SyncCollection, unknown>> } | null;
    return payload?.data && typeof payload.data === "object" ? payload.data : {};
  } catch {
    return {};
  }
}

export async function updatePresence(accountId: string, online: boolean): Promise<void> {
  try {
    if (supabase) await supabase.from("profiles").upsert({ id: accountId, is_online: online, last_seen: new Date().toISOString() }, { onConflict: "id" });
  } catch {
    // Continue with the API presence fallback.
  }
  await fetch(cloudApi("/api/sync"), { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accountId, collection: "presence", value: { isOnline: online, lastSeen: new Date().toISOString() } }) }).catch(() => undefined);
}