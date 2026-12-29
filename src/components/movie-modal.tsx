"use client";

import { useEffect, useRef, useState } from "react";
import type { MovieItem } from "@/types";
import Image from "next/image";
import { Volume2, VolumeX, X } from "lucide-react";
import { MyListButton } from "./my-list-button";
import { cloudApi } from "@/lib/cloud-api";
import { getNativeAvailability, getNativeMovieDetails, getNativeOfficialTrailer } from "@/lib/mobile-media";

interface MovieModalProps {
  item: MovieItem | null;
  onClose: () => void;
}

interface AvailabilityProvider {
  name: string;
  type: string;
  region: string;
  url?: string;
}

export function MovieModal({ item, onClose }: MovieModalProps) {
  const [details, setDetails] = useState<MovieItem | null>(item);
  const [trailerKey, setTrailerKey] = useState<string | null>(null);
  const [trailerMuted, setTrailerMuted] = useState(true);
  const [trailerUnavailable, setTrailerUnavailable] = useState(false);
  const [providers, setProviders] = useState<AvailabilityProvider[]>([]);
  const [availabilityLoaded, setAvailabilityLoaded] = useState(false);
  const trailerFrameRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    if (!item) return;
    let active = true;
    const movieId = item.id;
    const mediaType = item.mediaType;
    setDetails(item);
    setTrailerKey(null);
    setTrailerMuted(true);
    setTrailerUnavailable(false);
    setProviders([]);
    setAvailabilityLoaded(false);

    void getNativeMovieDetails(movieId, mediaType).then(async (nativeDetails) => {
      if (nativeDetails && !Array.isArray(nativeDetails)) {
        if (active && Number(nativeDetails.id) === movieId) setDetails({ ...item, ...nativeDetails } as MovieItem);
        return;
      }
      try {
        const response = await fetch(cloudApi(`/api/tmdb?id=${movieId}&type=${mediaType}&mediaType=${mediaType}`), { cache: "no-store" });
        if (!response.ok) return;
        const payload = await response.json() as { result?: MovieItem };
        if (active && payload.result?.id === movieId && payload.result.mediaType === mediaType) {
          setDetails({ ...item, ...payload.result });
        }
      } catch {
        // The list metadata remains available if detail lookup is unavailable.
      }
    }).catch(() => undefined);

    void getNativeAvailability(movieId, mediaType, "IN").then((result) => {
      if (!active) return;
      if (!result || Array.isArray(result) || result.tmdbId !== String(movieId) || result.mediaType !== mediaType) {
        setProviders([]);
        setAvailabilityLoaded(true);
        return;
      }
      const entries = Array.isArray(result.providers) ? result.providers : [];
      setProviders(entries.filter((entry): entry is AvailabilityProvider =>
        Boolean(entry)
        && typeof entry === "object"
        && typeof (entry as AvailabilityProvider).name === "string"
        && (entry as AvailabilityProvider).region === "IN"
        && (!(entry as AvailabilityProvider).url || (entry as AvailabilityProvider).url?.startsWith("https://") === true),
      ));
      setAvailabilityLoaded(true);
    }).catch(() => {
      if (active) {
        setProviders([]);
        setAvailabilityLoaded(true);
      }
    });

    const trailerTimer = window.setTimeout(() => {
      void (async () => {
        try {
          const native = await getNativeOfficialTrailer(movieId, mediaType);
          let key: unknown = native && !Array.isArray(native) ? native.trailerKey : null;
          if (native === null) {
            const response = await fetch(cloudApi(`/api/tmdb?type=videos&id=${movieId}&mediaType=${mediaType}`), { cache: "no-store" });
            if (response.ok) key = (await response.json() as { trailerKey?: unknown }).trailerKey;
          }
          if (active && typeof key === "string" && /^[A-Za-z0-9_-]{6,20}$/.test(key)) {
            setTrailerKey(key);
          } else if (active) {
            setTrailerUnavailable(true);
          }
        } catch {
          if (active) setTrailerUnavailable(true);
        }
      })();
    }, 1500);

    return () => {
      active = false;
      window.clearTimeout(trailerTimer);
    };
  }, [item?.id, item?.mediaType]);

  if (!item) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={onClose}>
      <div
        className="relative max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-white/10 bg-[#111217] shadow-2xl shadow-black/60 backdrop-blur-xl"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="movie-details-title"
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3 top-3 z-20 rounded-full bg-black/65 p-2 text-white hover:bg-black focus:outline-none focus:ring-2 focus:ring-yellow-400"
          aria-label="Close movie details"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="relative aspect-video w-full overflow-hidden bg-zinc-900">
          {(details?.backdropPath || item.backdropPath || item.posterPath) && (
            <Image
              src={details?.backdropPath || item.backdropPath || item.posterPath || ""}
              alt=""
              fill
              className="object-cover"
              unoptimized
            />
          )}
          {trailerKey && (
            <iframe
              ref={trailerFrameRef}
              key={`${item.mediaType}:${item.id}:${trailerKey}:${trailerMuted}`}
              className="absolute inset-0 h-full w-full"
              src={`https://www.youtube-nocookie.com/embed/${trailerKey}?autoplay=1&mute=${trailerMuted ? 1 : 0}&controls=1&playsinline=1&rel=0`}
              title={`Official ${item.title} trailer`}
              allow="autoplay; encrypted-media; picture-in-picture"
              referrerPolicy="strict-origin-when-cross-origin"
            />
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#111217] via-transparent to-black/20" />
          {trailerKey && (
            <button
              type="button"
              onClick={() => setTrailerMuted((muted) => !muted)}
              className="absolute bottom-4 right-4 z-10 flex items-center gap-2 rounded-full border border-white/20 bg-black/65 px-3 py-2 text-xs font-semibold text-white backdrop-blur"
              aria-label={trailerMuted ? "Unmute official trailer" : "Mute official trailer"}
            >
              {trailerMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              {trailerMuted ? "Unmute" : "Mute"}
            </button>
          )}
        </div>

        <div className="space-y-5 p-5 sm:p-7">
          <div>
            <h2 id="movie-details-title" className="text-2xl font-bold text-white">{details?.title || item.title}</h2>
            <p className="mt-2 text-sm text-zinc-300">
              {details?.releaseDate?.slice(0, 4) || item.releaseDate?.slice(0, 4) || "Release date unavailable"}
              {" · "}★ {(details?.voteAverage ?? item.voteAverage).toFixed(1)}
              {details?.runtime ? ` · ${details.runtime} min` : ""}
              {details?.contentRating ? ` · ${details.contentRating}` : ""}
            </p>
            <p className="mt-4 leading-relaxed text-zinc-300">{details?.overview || item.overview || "Overview unavailable."}</p>
          </div>

          <div className="flex flex-wrap gap-3">
            <MyListButton item={item} />
          </div>

          <section aria-labelledby="where-to-watch-title">
            <h3 id="where-to-watch-title" className="text-sm font-semibold text-white">Where to Watch · India</h3>
            {!availabilityLoaded ? (
              <p role="status" className="mt-2 text-sm text-zinc-400">Checking official provider availability…</p>
            ) : providers.length ? (
              <ul className="mt-2 flex flex-wrap gap-2">
                {providers.map((provider, index) => (
                  <li key={`${provider.name}:${provider.type}:${provider.region}:${index}`}>
                    {provider.url
                      ? <a href={provider.url} target="_blank" rel="noopener noreferrer" className="inline-flex rounded-lg border border-white/10 bg-white/[0.06] px-3 py-2 text-sm text-white hover:bg-white/10">{provider.name} · {provider.type}</a>
                      : <span className="inline-flex rounded-lg border border-white/10 bg-white/[0.06] px-3 py-2 text-sm text-white">{provider.name} · {provider.type}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-zinc-400">Not listed. Check official platforms for current availability.</p>
            )}
          </section>

          <p role="status" className="text-xs text-zinc-500">
            {trailerKey ? "Official YouTube trailer preview" : trailerUnavailable ? "No official trailer available for this title." : "Checking for this movie’s official trailer…"}
          </p>
        </div>
      </div>
    </div>
  );
}
