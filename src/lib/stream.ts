export type StreamMediaType = "movie" | "tv";
export type StreamDubType = "official" | "regional" | "original";

export interface StreamAudioTrackMetadata {
  language: string;
  dubType: StreamDubType;
  verified?: boolean;
}

export interface StreamSource {
  url: string;
  label: string;
  tier?: "embed";
  hasHindiAudio?: boolean;
  languages?: string[];
  verifiedLanguages?: string[];
  audioTracks?: StreamAudioTrackMetadata[];
  priority?: number;
  quality?: number;
  seeders?: number;
  verified?: boolean;
  reachable?: boolean;
  probeLatencyMs?: number;
}

export type PreferredAudioLanguage = "hi" | "mr" | "ta" | "te" | "en" | "auto";

export const SAMPLE_STREAM_SOURCE: StreamSource = {
  url: "https://media.w3.org/2010/05/sintel/trailer.mp4",
  label: "Sample Playback (Sintel Trailer)",
  tier: "embed",
};

const BLOCKED_STREAM_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1", "vidsrc.pro"]);
const BLOCKED_STREAM_SCHEMES = /^(?:javascript|data|file|blob|about):/i;
const TRACKING_QUERY_KEYS = /^(?:utm_|fbclid$|gclid$|msclkid$|telemetry$|tracking$)/i;

export function isSafeStreamUrl(value: string | null | undefined): boolean {
  const normalized = normalizeStreamUrl(value);
  if (!normalized || BLOCKED_STREAM_SCHEMES.test(normalized)) return false;
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    if (parsed.username || parsed.password || BLOCKED_STREAM_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    if (parsed.hostname === "commondatastorage.googleapis.com" && parsed.pathname === "/gtv-videos-bucket/sample/BigBuckBunny.mp4") return false;
    for (const key of parsed.searchParams.keys()) {
      if (TRACKING_QUERY_KEYS.test(key)) parsed.searchParams.delete(key);
    }
    return true;
  } catch {
    return false;
  }
}

const STREAM_CACHE_TTL_MS = 30 * 60 * 1000;
const STREAM_CACHE_PREFIX = "flixcasa_stream_cache_v1:";

function streamCacheKey(tmdbId: string | number, mediaType: StreamMediaType, season?: string | number, episode?: string | number) {
  return `${STREAM_CACHE_PREFIX}${mediaType}:${String(tmdbId)}:${season || "-"}:${episode || "-"}`;
}

export function getCachedStreamSources(tmdbId: string | number, mediaType: StreamMediaType = "movie", season?: string | number, episode?: string | number): StreamSource[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(streamCacheKey(tmdbId, mediaType, season, episode));
    if (!raw) return [];
    const cached = JSON.parse(raw) as { expiresAt?: number; sources?: StreamSource[] };
    if (!cached.expiresAt || cached.expiresAt <= Date.now() || !Array.isArray(cached.sources)) return [];
    return cached.sources.filter((source) => isSafeStreamUrl(source.url));
  } catch {
    return [];
  }
}

export function cacheStreamSources(tmdbId: string | number, mediaType: StreamMediaType, sources: StreamSource[], season?: string | number, episode?: string | number) {
  if (typeof window === "undefined" || !sources.length) return;
  try {
    window.localStorage.setItem(streamCacheKey(tmdbId, mediaType, season, episode), JSON.stringify({ expiresAt: Date.now() + STREAM_CACHE_TTL_MS, sources }));
  } catch {
    // Storage is optional on private browsing and constrained WebViews.
  }
}

export function normalizeStreamUrl(value: string | null | undefined): string {
  if (!value) return "";
  let decoded = value.trim();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  return /^https?:\/\//i.test(decoded) ? decoded : "";
}

const CHALLENGE_MARKERS = /captcha|cloudflare|checking your browser|verify you are human|access denied|just a moment|attention required/i;
const DIRECT_MEDIA_PATTERN = /\.(?:mp4|m4v|webm|mkv|m3u8|mpd)(?:[?#]|$)/i;

export function sourceSupportsLanguage(source: StreamSource, language: PreferredAudioLanguage): boolean {
  if (language === "auto") return true;
  if (source.audioTracks?.some((track) => track.language.toLowerCase().split(/[-_]/)[0] === language)) return true;
  if (source.languages?.some((value) => value.toLowerCase().split(/[-_]/)[0] === language)) return true;
  return language === "hi" && source.hasHindiAudio === true;
}

export function sourceHasVerifiedLanguage(source: StreamSource, language: PreferredAudioLanguage): boolean {
  if (language === "auto") return true;
  if (source.audioTracks?.some((track) => track.verified && track.language.toLowerCase().split(/[-_]/)[0] === language)) return true;
  if (source.verifiedLanguages?.some((value) => value.toLowerCase().split(/[-_]/)[0] === language)) return true;
  return language === "hi" && source.hasHindiAudio === true;
}

export function prioritizeSourcesForLanguage(sources: StreamSource[], language: PreferredAudioLanguage): StreamSource[] {
  if (language === "auto") return sources;
  const rank = (source: StreamSource) => {
    if (sourceSupportsLanguage(source, language)) return 0;
    if (source.languages?.length || language === "hi" && source.hasHindiAudio !== undefined) return 2;
    return 1;
  };
  return sources
    .map((source, index) => ({ source, index, rank: rank(source) }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map(({ source }) => source);
}

function isDirectMediaCandidate(url: string, contentType: string) {
  return /(?:video\/|audio\/|application\/(?:vnd\.apple\.mpegurl|x-mpegurl|dash\+xml)|application\/octet-stream)/i.test(contentType)
    || /\.(?:mp4|m4v|webm|mkv|m3u8|mpd)(?:[?#]|$)/i.test(url);
}

export async function inspectDirectMediaSource(source: StreamSource, timeoutMs = 1500, parentSignal?: AbortSignal): Promise<StreamSource | null> {
  const url = normalizeStreamUrl(source.url);
  if (!url || !isSafeStreamUrl(url) || !/\.(?:mp4|m4v|webm|mkv|m3u8|mpd)(?:[?#]|$)/i.test(url)) return null;
  const controller = new AbortController();
  const abortFromParent = () => controller.abort();
  parentSignal?.addEventListener("abort", abortFromParent, { once: true });
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers: { Accept: "video/*, audio/*, application/vnd.apple.mpegurl, application/x-mpegURL", Range: "bytes=0-4095" }, signal: controller.signal, cache: "no-store" });
    if (!response.ok) return null;
    const contentType = response.headers.get("content-type") || "";
    if (!isDirectMediaCandidate(url, contentType)) return null;
    const sample = await response.clone().body?.getReader().read();
    const bytes = sample?.value ? new TextDecoder().decode(sample.value.slice(0, 4096)) : "";
    if (!sample?.value?.byteLength || CHALLENGE_MARKERS.test(bytes) || /<html[\s>]/i.test(bytes)) return null;
    return { ...source, url, verified: true };
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeout);
    parentSignal?.removeEventListener("abort", abortFromParent);
    controller.abort();
  }
}

export function buildStreamSources(
  tmdbId: string | number,
  mediaType: StreamMediaType = "movie",
  season?: string | number,
  episode?: string | number,
): StreamSource[] {
  const id = String(tmdbId);
  const movieId = encodeURIComponent(id);
  const routeType = mediaType === "tv" ? "tv" : "movie";
  const seasonParam = season ? `?season=${encodeURIComponent(String(season))}${episode ? `&episode=${encodeURIComponent(String(episode))}` : ""}` : "";
  const defaults = [
    { label: "VidSrc CC", url: `https://vidsrc.cc/v2/embed/${routeType}/${movieId}${seasonParam}` },
    { label: "2Embed", url: `https://www.2embed.cc/embed/${routeType}/${movieId}${seasonParam}` },
    { label: "VidSrc VIP", url: `https://vidsrc.me/embed/${routeType}?tmdb=${movieId}` },
    { label: "VidSrc XYZ", url: `https://vidsrc.xyz/embed/${routeType}/${movieId}${seasonParam}` },
    { label: "VidSrc TO", url: `https://vidsrc.to/embed/${routeType}/${movieId}${seasonParam}` },
    { label: "EmbedSU", url: `https://embed.su/embed/${routeType}/${movieId}${seasonParam}` },
    { label: "SmashyStream", url: `https://player.smashy.stream/${routeType}/${movieId}${seasonParam}` },
  ];

  let configured = defaults;
  const override = process.env.NEXT_PUBLIC_STREAM_SERVERS?.trim();
  if (override) {
    try {
      const parsed = JSON.parse(override) as unknown;
      if (Array.isArray(parsed)) {
        const mapped = parsed.slice(0, 7).flatMap((entry) => {
          if (typeof entry === "string") return [{ label: "Configured Server", url: entry }];
          if (!entry || typeof entry !== "object") return [];
          const value = entry as { label?: unknown; url?: unknown };
          if (typeof value.url !== "string") return [];
          return [{ label: typeof value.label === "string" ? value.label : "Configured Server", url: value.url }];
        });
        if (mapped.length) configured = mapped;
      }
    } catch {
      // Invalid overrides fall back to the built-in pool.
    }
  }

  const interpolate = (url: string) => url
    .replace(/\$\{tmdbId\}/g, movieId)
    .replace(/\$\{mediaType\}/g, routeType)
    .replace(/\$\{season\}/g, season ? encodeURIComponent(String(season)) : "")
    .replace(/\$\{episode\}/g, episode ? encodeURIComponent(String(episode)) : "");

  return [
    ...configured.map((server, index) => ({ url: interpolate(server.url), label: server.label || `Server ${index + 1}`, tier: "embed" as const, priority: index })),
    { url: SAMPLE_STREAM_SOURCE.url, label: SAMPLE_STREAM_SOURCE.label, tier: "embed" as const, priority: configured.length },
  ];
}

export interface StreamProbeResult {
  source: StreamSource;
  status: "unavailable" | "reachable" | "verified";
  elapsedMs: number;
}

export async function probeStreamSources(
  sources: StreamSource[],
  timeoutMs = 2200,
  parentSignal?: AbortSignal,
): Promise<StreamProbeResult[]> {
  if (!sources.length || typeof window === "undefined") return [];
  const candidates = sources
    .filter((source) => source.url !== SAMPLE_STREAM_SOURCE.url && isSafeStreamUrl(source.url))
    .slice(0, 7);
  const probeTimeout = Math.min(Math.max(timeoutMs, 500), 2200);
  return Promise.all(candidates.map(async (source): Promise<StreamProbeResult> => {
    const startedAt = Date.now();
    const controller = new AbortController();
    const abortFromParent = () => controller.abort();
    parentSignal?.addEventListener("abort", abortFromParent, { once: true });
    const timeout = window.setTimeout(() => controller.abort(), probeTimeout);
    try {
      if (parentSignal?.aborted) throw new DOMException("Probe cancelled", "AbortError");
      if (DIRECT_MEDIA_PATTERN.test(source.url)) {
        const checked = await inspectDirectMediaSource(source, Math.min(probeTimeout, 1400), controller.signal);
        if (checked) {
          return { source: { ...checked, reachable: true, verified: true }, status: "verified", elapsedMs: Date.now() - startedAt };
        }
        const response = await fetch(source.url, {
          method: "HEAD",
          mode: "no-cors",
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.type !== "opaque" && !response.ok) throw new Error(`Server returned ${response.status}`);
        return { source: { ...source, reachable: true, verified: false }, status: "reachable", elapsedMs: Date.now() - startedAt };
      }

      const response = await fetch(source.url, {
        method: "HEAD",
        mode: "no-cors",
        cache: "no-store",
        signal: controller.signal,
      });
      if (response.type !== "opaque" && !response.ok) throw new Error(`Server returned ${response.status}`);
      const verified = response.type !== "opaque";
      return {
        source: { ...source, reachable: true, verified },
        status: verified ? "verified" : "reachable",
        elapsedMs: Date.now() - startedAt,
      };
    } catch {
      return {
        source: { ...source, reachable: false },
        status: "unavailable",
        elapsedMs: Date.now() - startedAt,
      };
    } finally {
      window.clearTimeout(timeout);
      parentSignal?.removeEventListener("abort", abortFromParent);
    }
  }));
}

export async function prefetchFastestServer(sources: StreamSource[], timeoutMs = 2200, language: PreferredAudioLanguage = "hi"): Promise<StreamSource | null> {
  const results = await probeStreamSources(sources, timeoutMs);
  const available = results.filter((result) => result.status !== "unavailable");
  available.sort((left, right) => {
    const rank = (source: StreamSource) => sourceSupportsLanguage(source, language)
      ? 0
      : source.languages?.length || language === "hi" && source.hasHindiAudio !== undefined ? 2 : 1;
    return rank(left.source) - rank(right.source)
      || Number(right.status === "verified") - Number(left.status === "verified")
      || left.elapsedMs - right.elapsedMs;
  });
  return available[0] ? { ...available[0].source, probeLatencyMs: available[0].elapsedMs } : null;
}

export async function prefetchStreamSources(tmdbId: string | number, mediaType: StreamMediaType = "movie", season?: string | number, episode?: string | number): Promise<StreamSource[]> {
  const cached = getCachedStreamSources(tmdbId, mediaType, season, episode);
  if (cached.length) return cached;
  const sources = buildStreamSources(tmdbId, mediaType, season, episode);
  const winner = await prefetchFastestServer(sources, 4000);
  const ordered = winner ? [winner, ...sources.filter((source) => source.url !== winner.url)] : sources;
  cacheStreamSources(tmdbId, mediaType, ordered, season, episode);
  return ordered;
}
