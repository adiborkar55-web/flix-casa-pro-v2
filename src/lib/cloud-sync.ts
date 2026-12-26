import { cloudApi } from "@/lib/cloud-api";
import { supabase } from "@/lib/supabase";

export type SyncCollection = "myList" | "watchHistory" | "profiles" | "presence" | "apkSources" | "settings";

const SYNC_TIMEOUT_MS = 5000;

async function syncRequest(accountId: string, path: string, init: RequestInit = {}) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS);
  try {
    const headers = new Headers(init.headers);
    if (supabase) {
      const { data } = await supabase.auth.getSession();
      const session = data.session;
      if (session && session.user.id !== accountId) throw new Error("SYNC_ACCOUNT_MISMATCH");
      if (session?.access_token) headers.set("Authorization", `Bearer ${session.access_token}`);
    }
    return await fetch(cloudApi(path), { ...init, headers, credentials: "include", cache: "no-store", signal: controller.signal });
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function syncCollection(accountId: string, collection: SyncCollection, value: unknown): Promise<void> {
  try {
    const response = await syncRequest(accountId, "/api/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId, collection, value }),
    });
    if (!response.ok) console.warn("sync.write_rejected", { collection, status: response.status });
  } catch {
    console.warn("sync.write_unavailable", { collection });
  }
}

export async function getSyncedCollections(accountId: string): Promise<Partial<Record<SyncCollection, unknown>>> {
  try {
    const response = await syncRequest(accountId, `/api/sync?accountId=${encodeURIComponent(accountId)}`);
    if (!response.ok) return {};
    const payload = await response.json().catch(() => null) as { accountId?: string; data?: Partial<Record<SyncCollection, unknown>> } | null;
    if (payload?.accountId !== accountId) return {};
    return payload?.data && typeof payload.data === "object" ? payload.data : {};
  } catch {
    return {};
  }
}

export async function updatePresence(accountId: string, online: boolean): Promise<void> {
  try {
    await syncRequest(accountId, "/api/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId, collection: "presence", value: { isOnline: online, lastSeen: new Date().toISOString() } }),
    });
  } catch {
    // Presence is best effort; a timeout must not affect login or playback.
  }
}