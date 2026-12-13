export const CLOUD_API_BASE = "https://flix-casa-pro-v2.vercel.app";

export function cloudApi(path: string) {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const configuredBase = process.env.NEXT_PUBLIC_API_BASE_URL;

  // Local Next.js API routes must stay same-origin to avoid CORS and stale deployment data.
  if (typeof window !== "undefined" && /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname)) {
    return normalizedPath;
  }

  return `${configuredBase || CLOUD_API_BASE}${normalizedPath}`;
}
