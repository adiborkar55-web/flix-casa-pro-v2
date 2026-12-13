import { supabase } from "@/lib/supabase";

export interface PlaybackSyncEntry {
  user_id: string;
  profile_id?: string | null;
  movie_id: number;
  media_type?: "movie" | "tv";
  progress: number;
  duration: number;
  updated_at: string;
}

export async function upsertPlaybackProgress(entry: PlaybackSyncEntry) {
  if (!supabase) {
    return { ok: false, reason: "supabase-missing-config", persisted: false };
  }

  try {
    const { error } = await Promise.race([
      supabase.from("watch_history").upsert(
    {
      user_id: entry.user_id,
      profile_id: entry.profile_id ?? null,
      movie_id: Number(entry.movie_id),
      media_type: entry.media_type ?? "movie",
      progress: Number(entry.progress || 0),
      duration: Number(entry.duration || 0),
      updated_at: entry.updated_at || new Date().toISOString(),
    },
    { onConflict: "user_id,profile_id,movie_id" }
      ),
      new Promise<{ error: Error }>((_, reject) => setTimeout(() => reject(new Error("SUPABASE_PLAYBACK_TIMEOUT")), 5000)),
    ]);

    if (error) return { ok: false, reason: "table-unavailable", persisted: false };
    return { ok: true, persisted: true };
  } catch {
    return { ok: false, reason: "table-unavailable-or-offline", persisted: false };
  }
}

export async function getPlaybackProgress(userId: string, profileId?: string | null, movieId?: number) {
  if (!supabase) {
    return null;
  }

  let query = supabase.from("watch_history").select("*").eq("user_id", userId);

  if (profileId) {
    query = query.eq("profile_id", profileId);
  }

  if (movieId) {
    query = query.eq("movie_id", movieId);
  }

  try {
    const result = await Promise.race([
      query.order("updated_at", { ascending: false }).limit(1),
      new Promise<{ data: null; error: Error }>((_, reject) => setTimeout(() => reject(new Error("SUPABASE_PLAYBACK_TIMEOUT")), 5000)),
    ]);
    if (result.error) return null;
    return result.data?.[0] ?? null;
  } catch {
    return null;
  }
}
