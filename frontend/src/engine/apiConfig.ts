/**
 * Resolves `/api/...` endpoint paths against an optional hosted backend base URL.
 *
 * - Local development & preview: leave `VITE_API_BASE_URL` unset so requests stay
 *   relative (`/api/v1/...`) and flow through Vite's `/api` proxy to `127.0.0.1:8000`.
 * - Hosted production (e.g., Vercel frontend + Render FastAPI backend): set
 *   `VITE_API_BASE_URL=https://<service>.onrender.com` at build time.
 */
function readEnvApiBase(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return (env?.VITE_API_BASE_URL ?? "").trim();
}

export function getApiBaseUrl(override?: string): string {
  const raw = override !== undefined ? override : readEnvApiBase();
  return raw.trim().replace(/\/+$/, "");
}

export function apiUrl(path: string, baseOverride?: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getApiBaseUrl(baseOverride);
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return base ? `${base}${normalizedPath}` : normalizedPath;
}
