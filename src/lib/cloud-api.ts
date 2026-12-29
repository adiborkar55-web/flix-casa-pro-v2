export const CLOUD_API_BASE = "https://flix-casa-pro-v2.vercel.app";

export function cloudApi(path: string) {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const configuredBase = process.env.NEXT_PUBLIC_API_BASE_URL;

  // Use same-origin APIs in browser development, but not inside the native Capacitor WebView.
  const isNativeApp = typeof window !== "undefined"
    && Boolean((window as Window & { FlixCasaMediaApi?: unknown }).FlixCasaMediaApi);
  if (typeof window !== "undefined" && !isNativeApp && /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname)) {
    return normalizedPath;
  }

  return `${configuredBase || CLOUD_API_BASE}${normalizedPath}`;
}
