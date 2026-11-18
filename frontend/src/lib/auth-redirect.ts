/**
 * Where to go after signing in or up: a same-site `?next=/path`, else create.
 * Parsed against a dummy origin; anything that resolves off-site, or contains control characters or backslashes, falls back to /create.
 */
export function postAuthPath(search: string): string {
  const next = new URLSearchParams(search).get("next");
  if (!next) return "/create";
  if (!next.startsWith("/")) return "/create";
  if (/[\u0000-\u001F\u007F\\]/.test(next)) return "/create";
  let url: URL;
  try {
    url = new URL(next, "http://x.invalid");
  } catch {
    return "/create";
  }
  if (url.origin !== "http://x.invalid") return "/create";
  const out = url.pathname + url.search + url.hash;
  // Dot segments can normalize to "//host", which browsers treat as another site.
  if (out.startsWith("//")) return "/create";
  return out;
}

/** Sign-in page that returns to `path` (pathname plus search) afterwards. */
export function signInPath(path: string): string {
  return `/sign-in?${new URLSearchParams({ next: path })}`;
}
