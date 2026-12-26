"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Settings } from "lucide-react";
import Hls from "hls.js";
import { isSafeStreamUrl, normalizeStreamUrl, prioritizeSourcesForLanguage, probeStreamSources, SAMPLE_STREAM_SOURCE, type PreferredAudioLanguage, type StreamSource } from "@/lib/stream";
import { getPlayerRemoteConfig, resolvePlayerServers, type PlayerRemoteConfig } from "@/lib/player-config";
import { createPlaybackCatalogEntry, resolvePlaybackCatalog } from "@/lib/playback/catalog";
import type { DeviceType } from "@/hooks/use-device-type";
import { upsertPlaybackProgress } from "@/lib/supabase-sync";
import { useProfileStore } from "@/stores/profile-store";
import { isRemoteBackKey, requestAppFullscreen } from "@/lib/device/device-context";

interface VideoPlayerProps {
  src?: string;
  sources?: StreamSource[];
  title: string;
  tmdbId?: string | number | null;
  mediaType?: "movie" | "tv";
  releaseYear?: string;
  imdbId?: string;
  originalLanguage?: string;
  poster?: string;
  preferredServerUrl?: string;
  isHindiUnavailable?: boolean;
  onClose?: () => void;
  onProgress?: (progress: number, duration?: number) => void;
  onComplete?: () => void;
  accountId?: string;
  deviceType?: DeviceType;
  onRefresh?: (resumeAt: number) => Promise<void> | void;
  autoSelectServer?: boolean;
  customUiEnabled?: boolean;
}

function formatTime(seconds: number) {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function appendResumeParam(url: string, seconds: number) {
  if (!seconds || seconds <= 0) return url;
  const timeParam = `t=${Math.floor(seconds)}`;
  if (url.includes("#")) return `${url}&${timeParam}`;
  return `${url}#${timeParam}`;
}

function cleanTmdbId(value: string | number | null | undefined) {
  if (value == null) return "";
  return String(value).trim().replace(/[^0-9]/g, "");
}

const AUDIO_LANGUAGE_STORAGE_KEY = "flixcasa_preferred_audio_language_v1";
const AUDIO_LANGUAGE_OPTIONS: { value: PreferredAudioLanguage; label: string }[] = [
  { value: "hi", label: "Hindi" },
  { value: "mr", label: "Marathi" },
  { value: "ta", label: "Tamil" },
  { value: "te", label: "Telugu" },
  { value: "en", label: "English" },
  { value: "auto", label: "Auto" },
];

function audioLanguageLabel(language: PreferredAudioLanguage) {
  return AUDIO_LANGUAGE_OPTIONS.find((option) => option.value === language)?.label || language;
}

export function VideoPlayer({ src, sources, title, tmdbId, mediaType = "movie", releaseYear, imdbId, originalLanguage, poster, preferredServerUrl, isHindiUnavailable = false, onClose, onProgress, onComplete, accountId, deviceType = "desktop", onRefresh, autoSelectServer = true, customUiEnabled = true }: VideoPlayerProps) {
  const [currentServerIndex, setCurrentServerIndex] = useState(0);
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [statusText, setStatusText] = useState("Probing servers...");
  const [controlsVisible, setControlsVisible] = useState(true);
  const [seekFeedback, setSeekFeedback] = useState<number | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [resumeAt, setResumeAt] = useState(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [languageNotice, setLanguageNotice] = useState<string | null>(null);
  const [autoSelectedServerUrl, setAutoSelectedServerUrl] = useState<string | null>(null);
  const [probeComplete, setProbeComplete] = useState(false);
  const [audioPreferenceReady, setAudioPreferenceReady] = useState(false);
  const [remoteConfig, setRemoteConfig] = useState<PlayerRemoteConfig | null>(null);
  const controlsTimeoutRef = useRef<number | null>(null);
  const blurTimeoutRef = useRef<number | null>(null);
  const trackingRef = useRef<number | null>(null);
  const sourceLockedRef = useRef(false);
  const fallbackAttemptedRef = useRef(false);
  const probeControllerRef = useRef<AbortController | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const tapTimerRef = useRef<number | null>(null);
  const iframeLoadedRef = useRef(false);
  const playerRootRef = useRef<HTMLDivElement | null>(null);
  const currentTimeRef = useRef(0);
  const progressSyncRef = useRef(0);
  const playbackRateRef = useRef(1);
  const qualityRef = useRef("Auto");
  const [playbackRate, setPlaybackRate] = useState(1);
  const [preferredLanguage, setPreferredLanguage] = useState<PreferredAudioLanguage>("hi");
  const [subtitleTrack, setSubtitleTrack] = useState("Off");
  const [quality, setQuality] = useState("Auto");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showPosterBackdrop, setShowPosterBackdrop] = useState(false);
  const [mediaReady, setMediaReady] = useState(false);
  const [playbackError, setPlaybackError] = useState(false);
  const [playbackAttempt, setPlaybackAttempt] = useState(0);
  const failoverWaitRef = useRef<number | null>(null);
  const activeProfileId = useProfileStore((state) => state.activeProfile?.id ?? null);
  const completionHandledRef = useRef(false);
  const playbackStartedRef = useRef(false);
  const fullscreenAttemptedRef = useRef(false);

  const cleanId = cleanTmdbId(tmdbId);
  const storageKey = cleanId
    ? `flixcasa_resume_${accountId || "guest"}_${cleanId}_${mediaType}`
    : "";

  const servers = useMemo(() => {
    const configured = cleanId ? resolvePlayerServers(cleanId, remoteConfig, mediaType) : [];
    const supplied = sources?.map((source) => ({ ...source, url: normalizeStreamUrl(source.url) })).filter((source) => source.url && isSafeStreamUrl(source.url)) || [];
    const combined = [...supplied, ...configured].filter((server) => isSafeStreamUrl(server.url));
    if (combined.length) {
      const seen = new Set<string>();
      const uniqueServers = combined.filter((server) => {
        if (seen.has(server.url)) return false;
        seen.add(server.url);
        return true;
      });
      const labelTotals = new Map<string, number>();
      uniqueServers.forEach((server) => labelTotals.set(server.label, (labelTotals.get(server.label) || 0) + 1));
      const labelOccurrences = new Map<string, number>();
      return uniqueServers.map((server) => {
        const occurrence = (labelOccurrences.get(server.label) || 0) + 1;
        labelOccurrences.set(server.label, occurrence);
        return labelTotals.get(server.label)! > 1
          ? { ...server, label: `${server.label} (${occurrence})` }
          : server;
      });
    }
    const fallbackUrl = normalizeStreamUrl(src);
    return fallbackUrl ? [{ label: "Fallback Source", url: fallbackUrl }] : [];
  }, [cleanId, mediaType, sources, src, remoteConfig]);

  const activeSrc = useMemo(() => {
    const normalizedPreferredUrl = normalizeStreamUrl(autoSelectedServerUrl || preferredServerUrl);
    if (normalizedPreferredUrl && isSafeStreamUrl(normalizedPreferredUrl)) {
      return appendResumeParam(normalizedPreferredUrl, normalizedPreferredUrl === SAMPLE_STREAM_SOURCE.url ? 0 : resumeAt);
    }
    const server = servers[currentServerIndex];
    if (!server?.url) return "";
    return appendResumeParam(server.url, server.url === SAMPLE_STREAM_SOURCE.url ? 0 : resumeAt);
  }, [autoSelectedServerUrl, preferredServerUrl, servers, currentServerIndex, resumeAt]);
  const isNativeSource = /\.(?:m3u8|mp4|webm)(?:[?#]|$)/i.test(activeSrc);
  const isSampleSource = activeSrc.startsWith(SAMPLE_STREAM_SOURCE.url);

  useEffect(() => {
    setMediaReady(false);
    iframeLoadedRef.current = false;
    setPlaybackError(false);
    completionHandledRef.current = false;
  }, [activeSrc]);

  const showControls = useCallback(() => {
    setControlsVisible(true);
    if (controlsTimeoutRef.current) {
      window.clearTimeout(controlsTimeoutRef.current);
    }
    controlsTimeoutRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 1000);
  }, []);

  const saveResumeTime = useCallback(
    (seconds: number, duration = 0) => {
      if (!storageKey) return;
      try {
        window.localStorage.setItem(storageKey, JSON.stringify({
          currentTime: Math.max(0, seconds),
          duration: Math.max(0, duration),
          language: preferredLanguage,
          title,
          mediaType,
          accountId: accountId || null,
          tmdbId: cleanId,
          updatedAt: new Date().toISOString(),
        }));
      } catch {
        // ignore localStorage errors
      }
    },
    [accountId, cleanId, mediaType, preferredLanguage, storageKey, title],
  );

  useEffect(() => {
    currentTimeRef.current = currentTime;
  }, [currentTime]);

  useEffect(() => {
    let isMounted = true;
    const refreshRemoteConfig = async () => {
      try {
        const config = await getPlayerRemoteConfig();
        if (isMounted) {
          setRemoteConfig(config);
        }
      } catch {
        if (isMounted) {
          setRemoteConfig(null);
        }
      }
    };

    void refreshRemoteConfig();
    const interval = window.setInterval(() => void refreshRemoteConfig(), 60_000);

    return () => {
      isMounted = false;
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    try {
      const savedLanguage = window.localStorage.getItem(AUDIO_LANGUAGE_STORAGE_KEY);
      if (AUDIO_LANGUAGE_OPTIONS.some((option) => option.value === savedLanguage)) setPreferredLanguage(savedLanguage as PreferredAudioLanguage);
    } catch {
      // Local storage is optional.
    } finally {
      setAudioPreferenceReady(true);
    }
  }, []);

  useEffect(() => {
    if (!audioPreferenceReady) return;
    try {
      window.localStorage.setItem(AUDIO_LANGUAGE_STORAGE_KEY, preferredLanguage);
    } catch {
      // Local storage is optional.
    }
  }, [audioPreferenceReady, preferredLanguage]);

  useEffect(() => {
    if (!storageKey) return;
    try {
      const stored = window.localStorage.getItem(storageKey);
      if (!stored) return;
      let seconds = 0;
      try {
        const parsed = JSON.parse(stored) as { currentTime?: unknown };
        seconds = typeof parsed.currentTime === "number" ? parsed.currentTime : 0;
      } catch {
        seconds = Number(stored);
      }
      if (!Number.isNaN(seconds) && seconds > 0) {
        setCurrentTime(seconds);
        setResumeAt(seconds);
        setStatusText(`Resuming at ${formatTime(seconds)}...`);
      }
    } catch {
      // ignore
    }
  }, [storageKey]);

  useEffect(() => {
    if (!isPlaying) {
      if (trackingRef.current) {
        window.clearInterval(trackingRef.current);
      }
      return;
    }

    trackingRef.current = window.setInterval(() => {
      setCurrentTime((prev) => {
        const next = Math.max(0, prev + 1);
        if (next % 5 === 0) saveResumeTime(next);
        return next;
      });
    }, 1000);

    return () => {
      if (trackingRef.current) {
        window.clearInterval(trackingRef.current);
      }
    };
  }, [isPlaying, saveResumeTime]);

  useEffect(() => {
    if (!storageKey) return;
    const intervalId = window.setInterval(() => {
      saveResumeTime(currentTime);
    }, 5000);
    return () => window.clearInterval(intervalId);
  }, [currentTime, saveResumeTime, storageKey]);

  useEffect(() => {
    if (isHindiUnavailable) setLanguageNotice("Hindi audio was reported unavailable for this title. Choose another audio option or retry.");
  }, [isHindiUnavailable]);

  useEffect(() => {
    if (!preferredServerUrl) return;
    const preferredIndex = servers.findIndex((server) => server.url === preferredServerUrl);
    if (preferredIndex < 0) return;
    setCurrentServerIndex(preferredIndex);
    setStatusText(`Selected ${servers[preferredIndex].label}`);
  }, [preferredServerUrl, servers]);

  useEffect(() => {
    if (!servers.length || !audioPreferenceReady) return;
    if (!autoSelectServer) {
      const preferredIndex = preferredServerUrl ? servers.findIndex((server) => server.url === preferredServerUrl) : -1;
      const selectedIndex = preferredIndex >= 0 ? preferredIndex : 0;
      setCurrentServerIndex(selectedIndex);
      setAutoSelectedServerUrl(null);
      setStatusText(`Manual server: ${servers[selectedIndex]?.label || "Server 1"}`);
      sourceLockedRef.current = true;
      fallbackAttemptedRef.current = false;
      setProbeComplete(true);
      return;
    }
    let isActive = true;
    probeControllerRef.current?.abort();
    const controller = new AbortController();
    probeControllerRef.current = controller;
    sourceLockedRef.current = false;
    fallbackAttemptedRef.current = false;
    setProbeComplete(false);
    const candidates = prioritizeSourcesForLanguage(
      servers.filter((server) => server.url !== SAMPLE_STREAM_SOURCE.url),
      preferredLanguage,
    );
    if (candidates.length > 0) setStatusText(`Checking ${Math.min(candidates.length, 7)} sources in parallel...`);

    const catalog = createPlaybackCatalogEntry({
      tmdbId: cleanId,
      imdbId,
      title,
      year: releaseYear,
      mediaType,
      originalLanguage,
      sources: candidates,
    });
    void resolvePlaybackCatalog(catalog, preferredLanguage, 1800, controller.signal).then((resolution) => {
      if (!isActive) return;
      const winner = resolution.winner;
      if (!winner) {
        fallbackAttemptedRef.current = true;
        sourceLockedRef.current = true;
        setAutoSelectedServerUrl(SAMPLE_STREAM_SOURCE.url);
        setCurrentServerIndex(Math.max(0, servers.findIndex((server) => server.url === SAMPLE_STREAM_SOURCE.url)));
        setStatusText("No reachable title source; using the safe fallback sample.");
        setLanguageNotice(resolution.notice || "No playable title mirror responded. Using a sample clip instead.");
        if (preferredLanguage === "hi" && resolution.notice) setPreferredLanguage("en");
        setProbeComplete(true);
        return;
      }

      sourceLockedRef.current = true;
      setAutoSelectedServerUrl(winner.url);
      const winnerIndex = servers.findIndex((server) => server.url === winner.url);
      if (winnerIndex >= 0) setCurrentServerIndex(winnerIndex);
      setStatusText(`${winner.label} · ${winner.verified ? "media verified" : "reachable; playback unverified"}`);
      setLanguageNotice(resolution.notice);
      if (preferredLanguage === "hi" && resolution.notice) {
        setPreferredLanguage("en");
        setLanguageNotice("Hindi unavailable on current mirrors. Trying English.");
      }
      setProbeComplete(true);
    }).catch(() => {
      if (!isActive) return;
      fallbackAttemptedRef.current = true;
      sourceLockedRef.current = true;
      setAutoSelectedServerUrl(SAMPLE_STREAM_SOURCE.url);
      setCurrentServerIndex(Math.max(0, servers.findIndex((server) => server.url === SAMPLE_STREAM_SOURCE.url)));
      setStatusText("Source check unavailable; using the safe fallback sample.");
      setLanguageNotice("Unable to verify a title mirror. Using a sample clip instead.");
      setProbeComplete(true);
    });

    return () => {
      isActive = false;
      controller.abort();
      if (probeControllerRef.current === controller) probeControllerRef.current = null;
    };
  }, [audioPreferenceReady, autoSelectServer, preferredServerUrl, imdbId, mediaType, originalLanguage, preferredLanguage, releaseYear, servers, title, cleanId]);

  useEffect(() => {
    if (!videoRef.current) return;
    if (!isNativeSource) return;
    const video = videoRef.current;
    let hls: Hls | null = null;
    if (/\.m3u8(?:[?#]|$)/i.test(activeSrc) && !video.canPlayType("application/vnd.apple.mpegurl")) {
      if (Hls.isSupported()) {
        hls = new Hls({ enableWorker: true, lowLatencyMode: true });
        hlsRef.current = hls;
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (qualityRef.current === "Auto") {
            hls!.currentLevel = -1;
            return;
          }
          const targetHeight = Number.parseInt(qualityRef.current, 10);
          const closestIndex = hls!.levels.reduce((bestIndex, level, index, levels) => {
            const bestDistance = Math.abs(levels[bestIndex].height - targetHeight);
            return Math.abs(level.height - targetHeight) < bestDistance ? index : bestIndex;
          }, 0);
          hls!.currentLevel = closestIndex;
        });
        hls.loadSource(activeSrc);
        hls.attachMedia(video);
      }
    } else {
      video.src = activeSrc;
    }
    return () => {
      video.pause();
      video.removeAttribute("src");
      video.load();
      hls?.destroy();
      if (hlsRef.current === hls) hlsRef.current = null;
    };
  }, [activeSrc, isNativeSource, playbackAttempt]);

  useEffect(() => {
    if (!activeSrc || fullscreenAttemptedRef.current) return;
    fullscreenAttemptedRef.current = true;
    void requestAppFullscreen(videoRef.current || playerRootRef.current);
  }, [activeSrc]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isNativeSource) return;
    video.playbackRate = playbackRate;
  }, [playbackRate, isNativeSource]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isNativeSource) return;
    if (isPlaying) {
      hlsRef.current?.startLoad(-1);
      void video.play().catch(() => setIsPlaying(false));
    } else {
      hlsRef.current?.stopLoad();
      video.pause();
    }
  }, [isPlaying, isNativeSource]);

  useEffect(() => () => {
    if (controlsTimeoutRef.current) window.clearTimeout(controlsTimeoutRef.current);
    if (failoverWaitRef.current) window.clearTimeout(failoverWaitRef.current);
    if (trackingRef.current) window.clearInterval(trackingRef.current);
    if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    hlsRef.current?.destroy();
    hlsRef.current = null;
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.removeAttribute("src");
      video.load();
    }
  }, []);

  useEffect(() => {
    if (!poster || !activeSrc) {
      setShowPosterBackdrop(false);
      return;
    }
    const timer = window.setTimeout(() => setShowPosterBackdrop(true), 500);
    return () => window.clearTimeout(timer);
  }, [poster, activeSrc]);

  useEffect(() => {
    if (!isNativeSource || !hlsRef.current) return;
    if (quality === "Auto") {
      hlsRef.current.currentLevel = -1;
      return;
    }

    const targetHeight = Number.parseInt(quality, 10);
    let closestIndex = -1;
    let closestDistance = Number.POSITIVE_INFINITY;
    hlsRef.current.levels.forEach((level, index) => {
      const distance = Math.abs(level.height - targetHeight);
      if (distance < closestDistance) {
        closestDistance = distance;
        closestIndex = index;
      }
    });
    if (closestIndex >= 0) hlsRef.current.currentLevel = closestIndex;
  }, [quality, isNativeSource]);

  useEffect(() => {
    const originalOpen = window.open;
    const onBlur = () => {
      if (blurTimeoutRef.current) window.clearTimeout(blurTimeoutRef.current);
      blurTimeoutRef.current = window.setTimeout(() => {
        if (document.hidden) return;
        window.focus?.();
      }, 100);
    };

    const isAllowedNavigation = (url: string) => {
      if (!url || url.startsWith("#") || url.startsWith("mailto:") || url.startsWith("tel:")) return true;
      try {
        return new URL(url, window.location.href).origin === window.location.origin;
      } catch {
        return false;
      }
    };

    const blockExternalNavigation = (event: MouseEvent | KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest("a") as HTMLAnchorElement | null;
      if (!anchor?.href) return;
      if (!isAllowedNavigation(anchor.href)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    if (typeof window !== "undefined") {
      window.open = function guardedOpen(url, target, features) {
        const destination = url == null ? "" : String(url);
        if (!isAllowedNavigation(destination)) return null;
        return originalOpen.call(window, url, target, features);
      };
    }
    window.addEventListener("blur", onBlur);
    document.addEventListener("click", blockExternalNavigation, true);
    document.addEventListener("keydown", blockExternalNavigation, true);

    return () => {
      window.open = originalOpen;
      if (blurTimeoutRef.current) window.clearTimeout(blurTimeoutRef.current);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("click", blockExternalNavigation, true);
      document.removeEventListener("keydown", blockExternalNavigation, true);
    };
  }, []);

  const handleIframeLoad = () => {
    if (failoverWaitRef.current) {
      window.clearTimeout(failoverWaitRef.current);
      failoverWaitRef.current = null;
    }
    iframeLoadedRef.current = true;
    sourceLockedRef.current = true;
    setMediaReady(true);
    setStatusText(`Locked on ${servers[currentServerIndex]?.label || "selected source"}.`);
    showControls();
  };

  const handleSourceFailure = useCallback(() => {
    if (isSampleSource) {
      setStatusText("Safe fallback source unavailable.");
      setPlaybackError(true);
      return;
    }
    setStatusText("Playback interrupted; checking for a confirmed failure...");
    setLanguageNotice("Waiting for playback to recover before considering another source.");
    if (failoverWaitRef.current) window.clearTimeout(failoverWaitRef.current);
    failoverWaitRef.current = window.setTimeout(() => {
      const failedUrl = servers[currentServerIndex]?.url;
      const remaining = servers.filter((server) => server.url !== failedUrl && server.url !== SAMPLE_STREAM_SOURCE.url);
      void probeStreamSources(remaining, 1800).then((results) => {
        const winner = results.find((result) => result.status !== "unavailable")?.source;
        if (winner) {
          const index = servers.findIndex((server) => server.url === winner.url);
          if (index >= 0) setCurrentServerIndex(index);
          setAutoSelectedServerUrl(winner.url);
          setResumeAt(currentTimeRef.current);
          setStatusText(`Resuming on ${winner.label}.`);
          setLanguageNotice(null);
          setPlaybackError(false);
          setProbeComplete(true);
          return;
        }
        if (!fallbackAttemptedRef.current) {
          fallbackAttemptedRef.current = true;
          const sampleIndex = servers.findIndex((server) => server.url === SAMPLE_STREAM_SOURCE.url);
          if (sampleIndex >= 0) setCurrentServerIndex(sampleIndex);
          setAutoSelectedServerUrl(SAMPLE_STREAM_SOURCE.url);
          setProbeComplete(true);
          setStatusText("Using safe fallback source.");
          setLanguageNotice("Playing a safe fallback; the title mirror may not match.");
        } else {
          setStatusText("Playback source unavailable.");
          setPlaybackError(true);
        }
      });
    }, 8000);
  }, [currentServerIndex, isSampleSource, servers]);

  const handleRefresh = useCallback(async () => {
    const resume = currentTimeRef.current;
    saveResumeTime(resume);
    setResumeAt(resume);
    setPlaybackError(false);
    playbackStartedRef.current = false;
    setMediaReady(false);
    setIsPlaying(true);
    setCurrentServerIndex(0);
    sourceLockedRef.current = false;
    fallbackAttemptedRef.current = false;
    setProbeComplete(false);
    completionHandledRef.current = false;
    setPlaybackAttempt((attempt) => attempt + 1);
    setIsRefreshing(true);
    setStatusText("Refreshing playback link...");
    try {
      if (onRefresh) {
        await onRefresh(resume);
      } else {
        setStatusText("Retrying the selected playback source...");
      }
    } catch {
      setPlaybackError(true);
      setStatusText("Playback could not be refreshed.");
    } finally {
      setIsRefreshing(false);
      showControls();
    }
  }, [onRefresh, saveResumeTime, showControls]);

  const handleIframeError = () => {
    handleSourceFailure();
  };

  const handleNativeError = () => {
    handleSourceFailure();
  };

  useEffect(() => {
    if (!activeSrc || isNativeSource) return;
    iframeLoadedRef.current = false;
    const timeout = window.setTimeout(() => {
      if (!iframeLoadedRef.current) handleSourceFailure();
    }, 4500);
    return () => window.clearTimeout(timeout);
  }, [activeSrc, handleSourceFailure, isNativeSource]);

  const seekBy = (seconds: number) => {
    if (videoRef.current) videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime + seconds);
    setCurrentTime((current) => Math.max(0, current + seconds));
    setResumeAt((current) => Math.max(0, current + seconds));
    setSeekFeedback(seconds);
    showControls();
  };

  const handleTap = (event: React.MouseEvent<HTMLDivElement>) => {
    if (isNativeSource) return;
    if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    tapTimerRef.current = window.setTimeout(() => {
      const bounds = event.currentTarget.getBoundingClientRect();
      const position = event.clientX - bounds.left;
      if (position > bounds.width * 0.33 && position < bounds.width * 0.67) {
        setIsPlaying((playing) => !playing);
      }
      tapTimerRef.current = null;
    }, 220);
  };

  const handleDoubleTap = (event: React.MouseEvent<HTMLDivElement>) => {
    if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    const bounds = event.currentTarget.getBoundingClientRect();
    seekBy(event.clientX - bounds.left < bounds.width / 2 ? -10 : 10);
  };

  const handleLanguageChange = (language: PreferredAudioLanguage) => {
    setPreferredLanguage(language);
    setAutoSelectedServerUrl(null);
    sourceLockedRef.current = false;
    fallbackAttemptedRef.current = false;
    setProbeComplete(false);
    setPlaybackError(false);
    setLanguageNotice(null);
    setStatusText(`Checking sources for ${language === "auto" ? "Auto" : audioLanguageLabel(language)} audio...`);
    showControls();
  };

  const onContainerInteraction = () => {
    showControls();
    if (deviceType === "mobile") {
      const orientation = screen.orientation as ScreenOrientation & { lock?: (orientation: string) => Promise<void> };
      if (orientation.lock) void orientation.lock("landscape").catch(() => undefined);
    }
  };

  const unlockAndRestorePortrait = useCallback(() => {
    if (deviceType !== "mobile") return;
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (orientation: string) => Promise<void>;
      unlock?: () => void;
    };
    try {
      if (typeof orientation.unlock === "function") orientation.unlock();
      if (typeof orientation.lock === "function") void orientation.lock("portrait").catch(() => undefined);
    } catch {
      // Orientation policy is controlled by the browser/OS and may be unsupported.
    }
  }, [deviceType]);

  const handleClose = useCallback(() => {
    unlockAndRestorePortrait();
    onClose?.();
  }, [onClose, unlockAndRestorePortrait]);

  useEffect(() => () => unlockAndRestorePortrait(), [unlockAndRestorePortrait]);

  const handlePlayerKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const focusable = Array.from(playerRootRef.current?.querySelectorAll<HTMLElement>("button, select, [tabindex]:not([tabindex='-1'])") || []);
    const activeIndex = focusable.indexOf(document.activeElement as HTMLElement);
    if (isRemoteBackKey(event.nativeEvent) || event.key === "Backspace") {
      event.preventDefault();
      handleClose();
      return;
    }
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
      if (event.target instanceof HTMLSelectElement) {
        showControls();
        return;
      }
      event.preventDefault();
      if (focusable.length) {
        const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
        focusable[(activeIndex + step + focusable.length) % focusable.length]?.focus();
      }
      showControls();
    }
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") {
        event.preventDefault();
        setCurrentTime((prev) => {
          const next = Math.max(0, prev + 10);
          saveResumeTime(next);
          setResumeAt(next);
          return next;
        });
        setSeekFeedback(10);
        showControls();
      }

      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setCurrentTime((prev) => {
          const next = Math.max(0, prev - 10);
          saveResumeTime(next);
          setResumeAt(next);
          return next;
        });
        setSeekFeedback(-10);
        showControls();
      }

      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        setIsPlaying((prev) => !prev);
        showControls();
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        setStatusText("Focus up");
        showControls();
      }

      if (event.key === "ArrowDown") {
        event.preventDefault();
        setStatusText("Focus down");
        showControls();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("mousemove", showControls);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("mousemove", showControls);
    };
  }, [saveResumeTime, showControls]);

  useEffect(() => {
    if (seekFeedback == null) return;
    const timer = window.setTimeout(() => setSeekFeedback(null), 800);
    return () => window.clearTimeout(timer);
  }, [seekFeedback]);

  return (
    <div ref={playerRootRef} data-device={deviceType} data-media-type={mediaType} data-tmdb-id={cleanId} data-release-year={releaseYear || undefined} data-imdb-id={imdbId || undefined} className={`fixed inset-0 z-[60] flex flex-col bg-transparent ${deviceType === "tv" ? "[& button]:min-h-12 [& button]:min-w-12" : ""}`} style={{ transform: "translateZ(0)", backfaceVisibility: "hidden" }} onMouseMove={onContainerInteraction} onClick={onContainerInteraction} onKeyDown={handlePlayerKeyDown} tabIndex={-1}>
      {onClose && (
        <button type="button" onClick={handleClose} aria-label="Close player" title="Close player" className={`fixed right-3 top-3 z-[10001] flex h-11 w-11 items-center justify-center rounded-full bg-black/70 text-2xl leading-none text-white shadow-lg transition-opacity duration-200 hover:bg-black/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400 ${controlsVisible ? "opacity-100" : "pointer-events-none opacity-0"}`}>×</button>
      )}
      {languageNotice && (
        <div role="status" className="pointer-events-none fixed inset-x-0 bottom-20 z-[10000] mx-auto w-fit max-w-[min(92vw,40rem)] rounded bg-black/75 px-4 py-2 text-center text-xs text-white shadow-lg">
          {languageNotice}
        </div>
      )}
      <div className={`fixed bottom-4 right-4 z-[10000] flex items-center gap-2 transition-opacity duration-200 ${controlsVisible ? "opacity-100" : "opacity-0"}`}>
        <span className="max-w-[45vw] truncate rounded bg-black/65 px-3 py-2 text-xs text-white/80">{statusText}</span>
        {customUiEnabled && <div className="relative">
          <button
            type="button"
            onClick={() => setShowSettingsMenu((visible) => !visible)}
            className="rounded bg-black/70 p-2 text-white hover:bg-black/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400"
            aria-label="Playback audio and settings"
            title="Audio and settings"
          >
            <Settings className="h-4 w-4" />
          </button>
          {showSettingsMenu && <div className="absolute bottom-full right-0 mb-2 grid min-w-[220px] gap-2 rounded border border-white/10 bg-zinc-950/95 p-3 text-white shadow-xl">
            <label className="text-xs text-zinc-400">Audio<select value={preferredLanguage} onChange={(event) => handleLanguageChange(event.target.value as PreferredAudioLanguage)} className="mt-1 w-full rounded bg-zinc-900 px-2 py-1 text-white">{AUDIO_LANGUAGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.value === "hi" ? `${option.label} (default)` : option.label}</option>)}</select></label>
            <label className="text-xs text-zinc-400">Speed<select value={playbackRate} onChange={(event) => { const next = Number(event.target.value); playbackRateRef.current = next; setPlaybackRate(next); }} className="mt-1 w-full rounded bg-zinc-900 px-2 py-1 text-white"><option value="0.5">0.5x</option><option value="1">1.0x</option><option value="1.25">1.25x</option><option value="1.5">1.5x</option><option value="2">2.0x</option></select></label>
            <label className="text-xs text-zinc-400">Subtitles<select value={subtitleTrack} onChange={(event) => setSubtitleTrack(event.target.value)} className="mt-1 w-full rounded bg-zinc-900 px-2 py-1 text-white"><option>Off</option><option>English</option><option>Hindi</option></select></label>
            <label className="text-xs text-zinc-400">Quality<select value={quality} onChange={(event) => { const next = event.target.value; qualityRef.current = next; setQuality(next); }} className="mt-1 w-full rounded bg-zinc-900 px-2 py-1 text-white"><option>Auto</option><option value="2160">4K</option><option>1080p</option><option>720p</option><option>480p</option><option>128p</option></select></label>
          </div>}
        </div>}
      </div>
      <div className="z-50 relative w-screen h-screen overflow-hidden bg-transparent" style={{ transform: "translateZ(0)", backfaceVisibility: "hidden" }} onClick={handleTap} onDoubleClick={handleDoubleTap}>
        {!probeComplete && <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/70 text-sm text-white/80" role="status">Checking a playback source...</div>}
        {poster && showPosterBackdrop && !mediaReady && (
          <div className="absolute inset-0 z-10 bg-cover bg-center bg-no-repeat" style={{ backgroundImage: `url(${poster})`, filter: "brightness(0.45) saturate(1.1)" }} />
        )}
        {!activeSrc && <div className="absolute inset-0 z-40 flex items-center justify-center bg-transparent" role="status"><div className="h-10 w-10 animate-spin rounded-full border-4 border-yellow-400 border-t-transparent" /></div>}
        {probeComplete && !playbackError && activeSrc && isNativeSource && <video
          ref={videoRef}
          key={`${activeSrc}-${playbackAttempt}`}
          src={activeSrc}
          className="relative z-30 block h-screen w-screen object-cover opacity-100"
          style={{ transform: "translateZ(0)", backfaceVisibility: "hidden" }}
          autoPlay
          playsInline
          controls
          onError={handleNativeError}
          onEnded={() => {
            if (completionHandledRef.current) return;
            completionHandledRef.current = true;
            onComplete?.();
          }}
          onPlay={() => {
            playbackStartedRef.current = true;
            if (failoverWaitRef.current) {
              window.clearTimeout(failoverWaitRef.current);
              failoverWaitRef.current = null;
            }
            setIsPlaying(true);
            setMediaReady(true);
            if (deviceType === "mobile") {
              const orientation = screen.orientation as ScreenOrientation & { lock?: (orientation: string) => Promise<void> };
              if (orientation.lock) void orientation.lock("landscape").catch(() => undefined);
            }
            void requestAppFullscreen(videoRef.current || playerRootRef.current);
          }}
          onPause={() => setIsPlaying(false)}
          onLoadedMetadata={(event) => {
            if (!isSampleSource && resumeAt > 0 && event.currentTarget.currentTime < 1) {
              event.currentTarget.currentTime = resumeAt;
              setCurrentTime(resumeAt);
            }
          }}
          onTimeUpdate={(event) => {
            const current = event.currentTarget.currentTime;
            const duration = event.currentTarget.duration;
            setCurrentTime(current);

            if (!isSampleSource && duration > 0 && current / duration >= 0.92 && !completionHandledRef.current) {
              completionHandledRef.current = true;
              onComplete?.();
            }
            if (!isSampleSource && current - progressSyncRef.current >= 5) {
              progressSyncRef.current = current;
              onProgress?.(current, event.currentTarget.duration);
              saveResumeTime(current, duration || 0);
              if (accountId && cleanId) {
                void (async () => {
                  try {
                    const result = await upsertPlaybackProgress({ user_id: accountId, profile_id: activeProfileId, movie_id: Number(cleanId), progress: current, duration: duration || 0, updated_at: new Date().toISOString() });
                    if (!result.ok) saveResumeTime(current, duration || 0);
                  } catch {
                    saveResumeTime(current, duration || 0);
                  }
                })();
              }
            }
          }}
        />}
        {probeComplete && !playbackError && activeSrc && !isNativeSource && <iframe
          key={`${currentServerIndex}-${playbackAttempt}`}
          src={activeSrc}
          className={`relative z-30 block h-screen w-screen border-0 bg-transparent transition-opacity duration-300 ${mediaReady ? "opacity-100" : "opacity-0"}`}
          style={{ transform: "translateZ(0)", backfaceVisibility: "hidden" }}
          referrerPolicy="no-referrer"
          title={title}
          onLoad={handleIframeLoad}
          onError={handleIframeError}
        />}
        {playbackError && <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/85 p-6 text-center text-white">
          <div className="max-w-md">
            <h2 className="text-xl font-bold">Playback could not start</h2>
            <p className="mt-2 text-sm text-zinc-300">The selected source is unavailable. Retry to reconnect or choose another server.</p>
            <button type="button" onClick={() => void handleRefresh()} disabled={isRefreshing} className="mt-5 rounded bg-yellow-400 px-5 py-3 font-semibold text-black disabled:opacity-60">{isRefreshing ? "Retrying..." : "Retry playback"}</button>
          </div>
        </div>}
        {seekFeedback !== null && (
          <div className="pointer-events-none absolute inset-x-0 top-1/2 z-20 flex justify-center text-2xl font-semibold text-white">
            <span className="rounded-full bg-black/70 px-4 py-2">{seekFeedback > 0 ? `+${seekFeedback}s` : `${seekFeedback}s`}</span>
          </div>
        )}
      </div>
    </div>
  );
}
