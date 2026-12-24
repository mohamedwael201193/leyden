/**
 * Asks a Lightning address straight from this browser. Services that do not answer browsers are asked again
 * through a small reader on this site (api/ask.ts), never through the provider.
 */
export async function reach(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    if (init.signal?.aborted) throw e;
    return fetch(`/api/ask?url=${encodeURIComponent(url)}`, { cache: 'no-store', signal: init.signal });
  }
}
