// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.

/**
 * The address a clicked link in an answer should open in the browser, or null
 * when there is nothing to open.
 *
 * Models write placeholder addresses all the time ("open http://localhost:PORT",
 * "http://your-server-ip:port/api"), and marked turns them into links whose
 * address does not parse. `new URL` threw on those, the page's startup error
 * handler caught it, and the whole Chat window was replaced by "Startup error".
 * An address that does not parse is not a link to anywhere, so it opens nothing.
 */
export function externalLinkTarget(href: string, base: string): string | null {
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  let own: string | null = null;
  try {
    own = new URL(base).origin;
  } catch {
    own = null;
  }
  return url.origin === own ? null : url.href;
}
