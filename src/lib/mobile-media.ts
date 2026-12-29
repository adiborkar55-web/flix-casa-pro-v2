import type { MovieItem } from "@/types";

type NativeMediaApi = {
  getCatalog: (category: string, query: string, callbackId: string) => void;
  getMovieDetails: (id: string, mediaType: string, callbackId: string) => void;
  getOfficialTrailer: (id: string, mediaType: string, callbackId: string) => void;
  getAvailability: (id: string, mediaType: string, region: string, callbackId: string) => void;
};

declare global {
  interface Window {
    FlixCasaMediaApi?: NativeMediaApi;
    __flixCasaNativeResponse?: (callbackId: string, result: string) => void;
  }
}

type NativeResult = Record<string, unknown> | unknown[];

const pendingCalls = new Map<string, { resolve: (value: NativeResult) => void; reject: (error: Error) => void }>();

function callNative(invoke: (api: NativeMediaApi, callbackId: string) => void): Promise<NativeResult> | null {
  if (typeof window === "undefined" || !window.FlixCasaMediaApi) return null;

  if (!window.__flixCasaNativeResponse) {
    window.__flixCasaNativeResponse = (callbackId, serialized) => {
      const pending = pendingCalls.get(callbackId);
      if (!pending) return;
      pendingCalls.delete(callbackId);
      try {
        const result = JSON.parse(serialized) as Record<string, unknown>;
        if (typeof result.error === "string") {
          pending.reject(new Error(result.error));
        } else {
          pending.resolve(result);
        }
      } catch {
        pending.reject(new Error("The Android metadata service returned an invalid response."));
      }
    };
  }

  const callbackId = `media_${crypto.randomUUID().replace(/-/g, "")}`;
  const api = window.FlixCasaMediaApi;
  return new Promise<NativeResult>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      pendingCalls.delete(callbackId);
      reject(new Error("The Android metadata request timed out."));
    }, 12000);
    pendingCalls.set(callbackId, {
      resolve: (value) => {
        window.clearTimeout(timeout);
        resolve(value);
      },
      reject: (error) => {
        window.clearTimeout(timeout);
        reject(error);
      },
    });
    try {
      invoke(api, callbackId);
    } catch (error) {
      window.clearTimeout(timeout);
      pendingCalls.delete(callbackId);
      reject(error instanceof Error ? error : new Error("Unable to start the Android metadata request."));
    }
  });
}

export async function getNativeCatalog(category: "home" | "search" | "kids", query = "") {
  const result = callNative((api, callbackId) => api.getCatalog(category, query, callbackId));
  return result ? await result : null;
}

export async function getNativeMovieDetails(id: number, mediaType: MovieItem["mediaType"]) {
  const result = callNative((api, callbackId) => api.getMovieDetails(String(id), mediaType, callbackId));
  return result ? await result : null;
}

export async function getNativeOfficialTrailer(id: number, mediaType: MovieItem["mediaType"]) {
  const result = callNative((api, callbackId) => api.getOfficialTrailer(String(id), mediaType, callbackId));
  return result ? await result : null;
}

export async function getNativeAvailability(id: number, mediaType: MovieItem["mediaType"], region = "IN") {
  const result = callNative((api, callbackId) => api.getAvailability(String(id), mediaType, region, callbackId));
  return result ? await result : null;
}
