import type { StreamAudioTrackMetadata } from "@/lib/stream";

export interface PlayerServerConfig {
  label: string;
  url: string;
  autoplay?: boolean;
  lang?: string;
  hasHindiAudio?: boolean;
  languages?: string[];
  verifiedLanguages?: string[];
  audioTracks?: StreamAudioTrackMetadata[];
  priority?: number;
}

export interface PlayerRemoteConfig {
  servers?: PlayerServerConfig[];
  autoplay?: boolean;
  defaultLanguage?: string;
  autoSwitch?: boolean;
  adBlocking?: boolean;
  audioHint?: string;
  audioOptions?: string[];
  featureFlags?: Record<string, boolean>;
}

const DEFAULT_PLAYER_SERVERS: PlayerServerConfig[] = [
  { label: "Server 1 - Primary HD", url: "https://vidsrc.pro/embed/movie/${tmdbId}", autoplay: true, lang: "hi" },
  { label: "Server 2 - VidSrc VIP", url: "https://vidsrc.me/embed/movie?tmdb=${tmdbId}", autoplay: true, lang: "hi" },
  { label: "Server 3 - 2Embed Fast", url: "https://www.2embed.cc/embed/${tmdbId}", autoplay: true, lang: "hi" },
  { label: "Server 4 - SuperEmbed", url: "https://multiembed.mov/directstream.php?video_id=${tmdbId}&tmdb=1", autoplay: true, lang: "hi" },
  { label: "Server 5 - SmashyStream", url: "https://player.smashy.stream/movie/${tmdbId}", autoplay: true, lang: "hi" },
  { label: "Server 6 - Hindi Prime", url: "https://vidsrc.xyz/embed/movie/${tmdbId}", autoplay: true, lang: "hi" },
  { label: "Server 7 - Hindi Mirror", url: "https://embed.su/embed/movie/${tmdbId}", autoplay: true, lang: "hi" },
  { label: "Server 8 - Marathi Plus", url: "https://vidsrc.to/embed/movie/${tmdbId}", autoplay: true, lang: "mr" },
  { label: "Server 9 - Marathi Mirror", url: "https://2embed.org/embed/movie/${tmdbId}", autoplay: true, lang: "mr" },
  { label: "Server 10 - Bharat Regional", url: "https://autoembed.co/movie/tmdb/${tmdbId}", autoplay: true, lang: "mr" },
];

function interpolateUrl(url: string, tmdbId: string, mediaType: "movie" | "tv") {
  return url.replace(/\$\{tmdbId\}/g, tmdbId).replace(/\/movie(?=\/|\?)/g, `/${mediaType}`);
}

function normalizeRemoteConfig(raw: Partial<PlayerRemoteConfig> | null | undefined): PlayerRemoteConfig {
  const fallbackServers = DEFAULT_PLAYER_SERVERS.map((server) => ({ ...server }));
  const servers = Array.isArray(raw?.servers)
    ? raw.servers
        .filter((server): server is PlayerServerConfig => Boolean(server?.url))
        .map((server, index) => ({
          label: server.label || "Remote Server",
          url: server.url,
          autoplay: server.autoplay ?? true,
          lang: server.lang || "hi",
          hasHindiAudio: server.hasHindiAudio,
          languages: server.languages,
          verifiedLanguages: server.verifiedLanguages,
          audioTracks: server.audioTracks,
          priority: server.priority ?? index,
        }))
    : fallbackServers;

  return {
    servers,
    autoplay: raw?.autoplay ?? true,
    defaultLanguage: raw?.defaultLanguage || "hi",
    autoSwitch: raw?.autoSwitch ?? true,
    adBlocking: raw?.adBlocking ?? true,
    audioHint: raw?.audioHint || "Available tracks depend on the selected source.",
    audioOptions: raw?.audioOptions?.length ? raw.audioOptions : ["Hindi", "Marathi", "English"],
    featureFlags: raw?.featureFlags || {},
  };
}

export function buildDefaultPlayerServers(tmdbId: string, mediaType: "movie" | "tv" = "movie"): PlayerServerConfig[] {
  return DEFAULT_PLAYER_SERVERS.map((server, index) => ({
    ...server,
    url: interpolateUrl(server.url, tmdbId, mediaType),
    priority: index,
  }));
}

export function resolvePlayerServers(tmdbId: string, remoteConfig?: PlayerRemoteConfig | null, mediaType: "movie" | "tv" = "movie"): PlayerServerConfig[] {
  const configuredServers = remoteConfig?.servers?.filter((server) => Boolean(server?.url));
  const defaultLanguage = remoteConfig?.defaultLanguage ?? "hi";
  if (configuredServers?.length) {
    return configuredServers.map((server, index) => ({
      label: server.label || "Remote Server",
      url: interpolateUrl(server.url, tmdbId, mediaType),
      autoplay: server.autoplay ?? true,
      lang: server.lang || defaultLanguage,
      hasHindiAudio: server.hasHindiAudio,
      languages: server.languages,
      verifiedLanguages: server.verifiedLanguages,
      audioTracks: server.audioTracks,
      priority: server.priority ?? index,
    }));
  }

  return buildDefaultPlayerServers(tmdbId, mediaType);
}

export async function getPlayerRemoteConfig(): Promise<PlayerRemoteConfig> {
  const remoteUrl = process.env.NEXT_PUBLIC_PLAYER_CONFIG_URL?.trim();
  const configUrl = remoteUrl || "/api/stream/config";

  try {
    const envServers = process.env.NEXT_PUBLIC_PLAYER_SERVERS?.trim();
    if (envServers) {
      try {
        const servers = JSON.parse(envServers) as PlayerServerConfig[];
        if (Array.isArray(servers) && servers.length) return normalizeRemoteConfig({ servers });
      } catch {
        // Invalid environment overrides fall back to remote/default configuration.
      }
    }
    const response = await fetch(configUrl, {
      cache: "no-store",
      headers: { Accept: "application/json" },
    });

    if (!response.ok) {
      throw new Error(`Remote config failed: ${response.status}`);
    }

    const data = (await response.json()) as Partial<PlayerRemoteConfig>;
    return normalizeRemoteConfig(data);
  } catch {
    return normalizeRemoteConfig(null);
  }
}
