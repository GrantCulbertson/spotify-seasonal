// Play history comes from ListenBrainz, which imports plays from Spotify on its
// own servers (connect Spotify at listenbrainz.org/settings/music-services).
// Reading a user's listens is free and needs no key or token.
//
// Last.fm was the source until 2026-12-01, when its read API started requiring
// a paid Pro subscription on the API key's account. Rows logged before then
// came from Last.fm; see the README for the naming differences.

const LISTENBRAINZ_BASE = 'https://api.listenbrainz.org/1';
const LISTENBRAINZ_USER = 'GrantCulbertson';

const DEFAULT_PAGE_SIZE = 100;
const MAX_RATE_LIMIT_RETRIES = 5;

export interface Scrobble {
  trackName: string;
  artistName: string;
  albumName: string | null;
  playedAt: Date;
}

export interface Listen {
  listened_at: number;
  track_metadata: {
    track_name: string;
    artist_name: string;
    release_name?: string;
    additional_info?: { artist_names?: string[] };
  };
}

interface FetchOptions {
  fetchFn?: (url: string) => Promise<Response>;
  pageSize?: number;
}

/**
 * ListenBrainz credits every artist in one comma-joined string ("88-Keys, Kid
 * Cudi"). Last.fm logged only the main artist, so take the first entry of the
 * separate artist list to keep artist stats consistent across both sources.
 * Splitting the joined string would break names like "Now, Now".
 */
export function toScrobble(listen: Listen): Scrobble {
  const meta = listen.track_metadata;
  return {
    trackName: meta.track_name,
    artistName: meta.additional_info?.artist_names?.[0] ?? meta.artist_name,
    albumName: meta.release_name || null,
    playedAt: new Date(listen.listened_at * 1000),
  };
}

async function getPage(
  maxTs: number,
  pageSize: number,
  fetchFn: (url: string) => Promise<Response>,
): Promise<Listen[]> {
  const url = new URL(`${LISTENBRAINZ_BASE}/user/${LISTENBRAINZ_USER}/listens`);
  url.searchParams.set('max_ts', String(maxTs));
  url.searchParams.set('count', String(pageSize));

  for (let attempt = 0; ; attempt++) {
    const res = await fetchFn(url.toString());
    if (res.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
      const waitSeconds = Number(res.headers.get('X-RateLimit-Reset-In') ?? 5);
      await new Promise((r) => setTimeout(r, (waitSeconds + 1) * 1000));
      continue;
    }
    if (!res.ok) {
      const body = (await res.text()).slice(0, 300);
      throw new Error(`ListenBrainz API error: HTTP ${res.status} ${body}`);
    }
    const data = await res.json() as { payload?: { listens?: Listen[] } };
    return data.payload?.listens ?? [];
  }
}

/**
 * All plays with fromUnix <= played_at <= toUnix (seconds).
 *
 * ListenBrainz returns listens newest first, strictly below max_ts, so page
 * backwards from the end of the window. Each next page starts one second above
 * the oldest listen seen, so plays sharing that timestamp across a page
 * boundary aren't lost; the overlap is de-duplicated here.
 */
export async function fetchScrobbles(
  fromUnix: number,
  toUnix: number,
  { fetchFn = fetch, pageSize = DEFAULT_PAGE_SIZE }: FetchOptions = {},
): Promise<Scrobble[]> {
  const seen = new Set<string>();
  const results: Scrobble[] = [];
  let maxTs = toUnix + 1;

  while (true) {
    const page = await getPage(maxTs, pageSize, fetchFn);
    let added = 0;

    for (const listen of page) {
      if (listen.listened_at < fromUnix) continue;
      const key = `${listen.listened_at}|${listen.track_metadata.artist_name}|${listen.track_metadata.track_name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(toScrobble(listen));
      added++;
    }

    const oldest = page.at(-1)?.listened_at;
    // Stop at the end of history, once past the window, or if a page was all
    // overlap (more same-second plays than a page holds — not realistic). A
    // short page alone isn't the end: the server may cap the page size.
    if (oldest === undefined || oldest < fromUnix || added === 0) break;
    maxTs = oldest + 1;
  }

  return results;
}
