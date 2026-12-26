"use client";

import { useCallback, useEffect, useState, Suspense } from "react";
import { useRouter, useSearchParams, useParams } from "next/navigation";
import { VideoPlayer } from "@/components/video-player";
import { useAuthStore } from "@/stores/auth-store";
import { useLibraryStore } from "@/stores/library-store";
import { useSettingsStore } from "@/stores/auth-store";
import { buildStreamSources, isSafeStreamUrl, SAMPLE_STREAM_SOURCE, type StreamSource } from "@/lib/stream";
import { getCachedSources, resolveStreamSources, saveResolvedSources } from "@/lib/providers";
import { cloudApi } from "@/lib/cloud-api";
import { useDeviceType } from "@/hooks/use-device-type";

function normalizeTitle(value: string | null) {
  let decoded = (value || "Movie").replace(/\+/g, " ").trim();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  return decoded.replace(/%3A|%20|\+/gi, " ").replace(/[<>"'`{}[\]|\\^~]/g, " ").replace(/\s+/g, " ").trim() || "Movie";
}

function prioritizeSampleFallback(sources: StreamSource[]): StreamSource[] {
  const safeSources = sources.filter((source) => isSafeStreamUrl(source.url) && source.url !== SAMPLE_STREAM_SOURCE.url);
  return safeSources.length > 0
    ? [...safeSources, SAMPLE_STREAM_SOURCE]
    : [SAMPLE_STREAM_SOURCE];
}

function WatchContent() {
  const { deviceType } = useDeviceType();
  const router = useRouter();
  const searchParams = useSearchParams();
  const params = useParams();
  const routeId = searchParams.get("id") || String(params.id || "");
  const title = normalizeTitle(searchParams.get("title"));
  const mediaType: "movie" | "tv" = searchParams.get("type") === "tv" ? "tv" : "movie";
  const season = searchParams.get("season") || undefined;
  const episode = searchParams.get("episode") || undefined;
  const hindiUnavailableFromQuery = searchParams.get("hindiUnavailable") === "1";
  const imdbIdFromRoute = searchParams.get("imdbId") || undefined;
  const movieId = parseInt(routeId, 10) || 0;
  const account = useAuthStore((s) => s.account);
  const saveProgress = useLibraryStore((s) => s.saveProgress);
  const removeProgress = useLibraryStore((s) => s.removeProgress);
  const qualityPref = useSettingsStore((s) => s.settings.qualityPreference);
  const autoSelectServer = useSettingsStore((s) => s.settings.autoSelectServer);
  const customUiEnabled = useSettingsStore((s) => s.settings.customUiEnabled);
  const [streamUrl, setStreamUrl] = useState<string | null>(null);
  const [sources, setSources] = useState<StreamSource[]>([]);
  const [tmdbId, setTmdbId] = useState<string | number | null>(null);
  const [releaseYear, setReleaseYear] = useState<string | undefined>();
  const [imdbId, setImdbId] = useState<string | undefined>();
  const [originalLanguage, setOriginalLanguage] = useState<string | undefined>();
  const [prefetchedUrl, setPrefetchedUrl] = useState<string | null>(null);
  const [poster, setPoster] = useState<string | undefined>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [englishTitle, setEnglishTitle] = useState("Movie");
  useEffect(() => {
    const cleanUrl = `${window.location.pathname}?id=${encodeURIComponent(routeId)}&type=${encodeURIComponent(mediaType)}&title=${encodeURIComponent(title)}`;
    window.history.replaceState({}, "", cleanUrl);
  }, [mediaType, routeId, title]);

  useEffect(() => {
    let isActive = true;
    async function findStream() {
      setLoading(true); setIsScanning(false); setError(""); setStreamUrl(null);
      setTmdbId(routeId);
      setReleaseYear(undefined);
      setImdbId(undefined);
      setOriginalLanguage(undefined);
      setEnglishTitle(title || `Movie ${routeId}`);
      setPoster(undefined);
      setSources([]);
      setPrefetchedUrl(null);
      try {
        let lookupUrl = `/api/tmdb?id=${encodeURIComponent(routeId)}&type=${encodeURIComponent(mediaType)}`;
        if (!/^\d+$/.test(routeId.trim()) && title !== "Movie") {
          lookupUrl = `/api/tmdb?q=${encodeURIComponent(title)}&type=${encodeURIComponent(mediaType)}`;
        }
        const tmdbRes = await fetch(cloudApi(lookupUrl));
        const tmdbData = await tmdbRes.json();
        const match = tmdbData.result || (!/^\d+$/.test(routeId.trim()) ? (Array.isArray(tmdbData.results) ? tmdbData.results[0] : null) : null);
        if (!isActive) return;
        if (match?.posterPath) setPoster(match.posterPath);
        const resolvedTmdbId = match?.id || (/^\d+$/.test(routeId.trim()) ? routeId : 0);
        const resolvedTitle = [match?.title, match?.originalTitle, match?.original_title, match?.name].find((value): value is string => typeof value === "string" && /^[\x00-\x7F]+$/.test(value.trim()) && value.trim().length > 0)?.trim() || title || `Movie ${resolvedTmdbId}`;
        if (!resolvedTmdbId) throw new Error("Title lookup did not resolve to a playable ID.");
        setEnglishTitle(resolvedTitle); setTmdbId(resolvedTmdbId);
        setReleaseYear(typeof match?.releaseDate === "string" ? match.releaseDate.slice(0, 4) : undefined);
        setImdbId(typeof match?.imdbId === "string" ? match.imdbId : typeof match?.imdb_id === "string" ? match.imdb_id : imdbIdFromRoute);
        setOriginalLanguage(typeof match?.originalLanguage === "string" ? match.originalLanguage : undefined);
        const providerContext = { tmdbId: resolvedTmdbId, mediaType, season, episode } as const;
        const cachedSources = getCachedSources(providerContext);
        const resolvedSources = cachedSources.length ? cachedSources : resolveStreamSources(providerContext);
        const nextSources = prioritizeSampleFallback(resolvedSources);
        const preferredSource = nextSources[0] || SAMPLE_STREAM_SOURCE;
        if (!isActive) return;
        saveResolvedSources(providerContext, nextSources);
        setSources(nextSources); setPrefetchedUrl(preferredSource.url); setStreamUrl(preferredSource.url);
      } catch {
        if (!isActive) return;
        const fallbackSources = buildStreamSources(routeId, mediaType, season, episode);
        const safeFallbackSources = prioritizeSampleFallback(fallbackSources);
        const preferredSource = safeFallbackSources[0] || SAMPLE_STREAM_SOURCE;
        setSources(safeFallbackSources); setPrefetchedUrl(preferredSource.url); setStreamUrl(preferredSource.url); setError("");
      } finally {
        if (isActive) { setIsScanning(false); setLoading(false); }
      }
    }
    void findStream();
    return () => { isActive = false; };
  }, [title, qualityPref, mediaType, routeId, season, episode, imdbIdFromRoute]);

  const handleProgress = (current: number, duration = 0) => {
    if (!account || !movieId) return;
    saveProgress(account.id, { movieId, mediaType, progress: current, duration, updatedAt: new Date().toISOString() });
  };

  const handleComplete = useCallback(() => {
    if (!account || !movieId) return;
    void removeProgress(account.id, movieId, mediaType);
    try {
      window.localStorage.removeItem(`flixcasa_resume_${movieId}`);
    } catch {
      // Local resume cleanup is best effort.
    }
  }, [account, mediaType, movieId, removeProgress]);

  const refreshPlayback = useCallback(async () => {
    setIsScanning(true);
    setError("");
    try {
      const resolvedId = tmdbId || routeId;
      const providerContext = { tmdbId: String(resolvedId), mediaType, season, episode, forceRefresh: true } as const;
      const refreshedSources = resolveStreamSources(providerContext).filter((source) => isSafeStreamUrl(source.url) && source.url !== SAMPLE_STREAM_SOURCE.url);
      const orderedSources = [...refreshedSources, SAMPLE_STREAM_SOURCE];
      const preferredSource = refreshedSources[0] || SAMPLE_STREAM_SOURCE;
      saveResolvedSources(providerContext, orderedSources);
      setSources(orderedSources);
      setPrefetchedUrl(preferredSource.url);
      setStreamUrl(preferredSource.url);
    } catch {
      setSources([SAMPLE_STREAM_SOURCE]);
      setPrefetchedUrl(SAMPLE_STREAM_SOURCE.url);
      setStreamUrl(SAMPLE_STREAM_SOURCE.url);
    } finally {
      setIsScanning(false);
    }
  }, [episode, mediaType, routeId, season, tmdbId]);
  if (loading) return <div className="flex min-h-screen items-center justify-center bg-black"><div className="text-center"><div className="mx-auto mb-4 h-12 w-12 animate-spin rounded-full border-4 border-yellow-400 border-t-transparent" /><p className="text-zinc-400">{isScanning ? "Scanning 20 Fast Hindi Servers... (4s max)" : "Preparing playback..."}</p></div></div>;
  if (!streamUrl) return <div className="flex min-h-screen flex-col items-center justify-center bg-black p-8"><p className="mb-4 text-center text-zinc-300">{error || "No Direct Hindi Stream Found. Click below to try Backup Embeds."}</p><button onClick={() => router.back()} className="rounded bg-yellow-400 px-6 py-2 font-semibold text-black">Go Back</button></div>;
  return <VideoPlayer key={`${mediaType}:${routeId}`} src={streamUrl} sources={sources} title={englishTitle} tmdbId={tmdbId} mediaType={mediaType} releaseYear={releaseYear} imdbId={imdbId} originalLanguage={originalLanguage} preferredServerUrl={prefetchedUrl || undefined} isHindiUnavailable={hindiUnavailableFromQuery} poster={poster} onClose={() => router.back()} onProgress={handleProgress} onComplete={handleComplete} onRefresh={refreshPlayback} accountId={account?.id} deviceType={deviceType} autoSelectServer={autoSelectServer} customUiEnabled={customUiEnabled} />;
}

export default function WatchClient() {
  return <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-black"><div className="h-12 w-12 animate-spin rounded-full border-4 border-yellow-400 border-t-transparent" /></div>}><WatchContent /></Suspense>;
}
