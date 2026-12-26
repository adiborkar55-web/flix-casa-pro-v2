import {
  isSafeStreamUrl,
  probeStreamSources,
  sourceHasVerifiedLanguage,
  sourceSupportsLanguage,
  SAMPLE_STREAM_SOURCE,
  type PreferredAudioLanguage,
  type StreamAudioTrackMetadata,
  type StreamSource,
  type StreamMediaType,
} from "@/lib/stream";

export type DubType = "official" | "regional" | "original";
export type MirrorHealth = "unknown" | "reachable" | "verified" | "unavailable";

export interface PlaybackMirror {
  id: string;
  url: string;
  priority: number;
  health: MirrorHealth;
  latencyMs?: number;
  source: StreamSource;
}

export interface PlaybackAudioTrack {
  language: string;
  dubType: DubType;
  verified: boolean;
  mirrors: PlaybackMirror[];
}

export interface PlaybackCatalogEntry {
  id: string;
  tmdbId: string;
  imdbId?: string;
  title: string;
  year?: string;
  mediaType: StreamMediaType;
  audioTracks: PlaybackAudioTrack[];
  mirrors: PlaybackMirror[];
}

export interface PlaybackCatalogResolution {
  entry: PlaybackCatalogEntry;
  winner: StreamSource | null;
  track: PlaybackAudioTrack | null;
  preferredLanguageVerified: boolean;
  notice: string | null;
}

interface PlaybackCatalogInput {
  tmdbId: string | number;
  imdbId?: string;
  title: string;
  year?: string;
  mediaType: StreamMediaType;
  originalLanguage?: string;
  sources: StreamSource[];
}

function normalizeLanguage(language: string) {
  return language.toLowerCase().split(/[-_]/)[0];
}

function sourceTrackMetadata(source: StreamSource, originalLanguage?: string): StreamAudioTrackMetadata[] {
  const explicitTracks = source.audioTracks || [];
  const declaredLanguages = source.languages || [];
  const tracks = [
    ...explicitTracks,
    ...declaredLanguages.map((language) => ({
      language,
      dubType: normalizeLanguage(language) === normalizeLanguage(originalLanguage || "") ? "original" as const : "regional" as const,
      verified: source.verifiedLanguages?.some((verified) => normalizeLanguage(verified) === normalizeLanguage(language)) || false,
    })),
  ];
  if (source.hasHindiAudio && !tracks.some((track) => normalizeLanguage(track.language) === "hi")) {
    tracks.push({ language: "hi", dubType: "regional", verified: true });
  }
  return tracks;
}

export function createPlaybackCatalogEntry(input: PlaybackCatalogInput): PlaybackCatalogEntry {
  const sources = input.sources.filter((source) => source.url !== SAMPLE_STREAM_SOURCE.url && isSafeStreamUrl(source.url));
  const mirrors: PlaybackMirror[] = [];
  const audioTracks = new Map<string, PlaybackAudioTrack>();
  const seenUrls = new Set<string>();

  sources.forEach((source, sourceIndex) => {
    if (seenUrls.has(source.url)) return;
    seenUrls.add(source.url);
    const mirror: PlaybackMirror = {
      id: `mirror-${sourceIndex}-${new URL(source.url).hostname}`,
      url: source.url,
      priority: source.priority ?? sourceIndex,
      health: source.reachable ? source.verified ? "verified" : "reachable" : "unknown",
      latencyMs: source.probeLatencyMs,
      source,
    };
    mirrors.push(mirror);

    for (const metadata of sourceTrackMetadata(source, input.originalLanguage)) {
      const language = normalizeLanguage(metadata.language);
      if (!language) continue;
      const key = `${language}:${metadata.dubType}`;
      const existing = audioTracks.get(key);
      if (existing) {
        existing.verified ||= metadata.verified === true;
        if (!existing.mirrors.some((item) => item.url === mirror.url)) existing.mirrors.push(mirror);
      } else {
        audioTracks.set(key, {
          language,
          dubType: metadata.dubType,
          verified: metadata.verified === true,
          mirrors: [mirror],
        });
      }
    }
  });

  return {
    id: `${input.mediaType}:${input.tmdbId}`,
    tmdbId: String(input.tmdbId),
    imdbId: input.imdbId,
    title: input.title,
    year: input.year,
    mediaType: input.mediaType,
    audioTracks: Array.from(audioTracks.values()),
    mirrors: mirrors.sort((left, right) => left.priority - right.priority),
  };
}

function trackRank(track: PlaybackAudioTrack) {
  if (track.verified && track.dubType === "official") return 0;
  if (track.verified) return 1;
  if (track.dubType === "official") return 2;
  return 3;
}

export async function resolvePlaybackCatalog(
  entry: PlaybackCatalogEntry,
  language: PreferredAudioLanguage,
  timeoutMs = 2200,
  signal?: AbortSignal,
): Promise<PlaybackCatalogResolution> {
  const matchingTracks = language === "auto"
    ? []
    : entry.audioTracks
        .filter((track) => normalizeLanguage(track.language) === language)
        .sort((left, right) => trackRank(left) - trackRank(right));
  const selectedTrack = matchingTracks[0] || null;
  const matchedMirrors = matchingTracks
    .flatMap((track) => track.mirrors.map((mirror) => ({ mirror, trackRank: trackRank(track) })))
    .sort((left, right) => left.trackRank - right.trackRank || left.mirror.priority - right.mirror.priority)
    .map(({ mirror }) => mirror);
  const matchedUrls = new Set(matchedMirrors.map((mirror) => mirror.url));
  const orderedMirrors = [...matchedMirrors, ...entry.mirrors.filter((mirror) => !matchedUrls.has(mirror.url))];

  const probeResults = await probeStreamSources(orderedMirrors.map((mirror) => mirror.source), timeoutMs, signal);
  const availableResults = probeResults.filter((result) => result.status !== "unavailable");
  availableResults.sort((left, right) => {
    const languageRank = (source: StreamSource) => sourceSupportsLanguage(source, language) ? 0 : 1;
    return languageRank(left.source) - languageRank(right.source)
      || Number(right.status === "verified") - Number(left.status === "verified")
      || left.elapsedMs - right.elapsedMs;
  });
  const winnerResult = availableResults[0] || null;
  const winner = winnerResult
    ? { ...winnerResult.source, probeLatencyMs: winnerResult.elapsedMs }
    : null;
  const healthByUrl = new Map(probeResults.map((result) => [result.source.url, result]));
  const mirrors = entry.mirrors.map((mirror) => {
    const result = healthByUrl.get(mirror.url);
    return result
      ? { ...mirror, health: result.status, latencyMs: result.elapsedMs, source: result.source }
      : mirror;
  });
  const updatedTracks = entry.audioTracks.map((track) => ({
    ...track,
    mirrors: track.mirrors.map((mirror) => mirrors.find((updated) => updated.url === mirror.url) || mirror),
  }));
  const updatedEntry = { ...entry, mirrors, audioTracks: updatedTracks };
  const preferredLanguageVerified = language === "auto" || Boolean(
    winnerResult && sourceHasVerifiedLanguage(winnerResult.source, language),
  );
  const notice = language !== "auto" && !preferredLanguageVerified
    ? `${language === "hi" ? "Hindi dub" : "Selected audio"} not available on current mirrors. Choose another audio track, select a mirror, or retry.`
    : null;

  return {
    entry: updatedEntry,
    winner,
    track: selectedTrack,
    preferredLanguageVerified,
    notice,
  };
}

export function isCatalogTrackMatch(track: PlaybackAudioTrack, language: PreferredAudioLanguage) {
  return language === "auto" || normalizeLanguage(track.language) === language;
}

export function languageMatchForSource(source: StreamSource, language: PreferredAudioLanguage) {
  return sourceSupportsLanguage(source, language);
}

export function updatePlaybackMirrorHealth(
  entry: PlaybackCatalogEntry,
  url: string,
  health: MirrorHealth,
): PlaybackCatalogEntry {
  const mirrors = entry.mirrors.map((mirror) => mirror.url === url ? { ...mirror, health } : mirror);
  return {
    ...entry,
    mirrors,
    audioTracks: entry.audioTracks.map((track) => ({
      ...track,
      mirrors: track.mirrors.map((mirror) => mirrors.find((updated) => updated.url === mirror.url) || mirror),
    })),
  };
}