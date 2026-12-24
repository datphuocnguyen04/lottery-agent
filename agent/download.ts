/** Opens a result page. Returns "" on any failure, so a site that is down never reads as "lost". */
export async function download(url: string, headers: Record<string, string> = {}): Promise<string> {
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; results-reader/1.0)", ...headers },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) return await response.text();
    console.warn("source failed", url, response.status);
  } catch (error) {
    console.warn("source failed", url, (error as Error).name);
  }
  return "";
}
