import { pickBestMatch, type SpotifyCandidate } from './track-match.js';

let tokenPromise: Promise<string> | null = null;

async function refreshAccessToken(): Promise<string> {
  const { SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET, SPOTIFY_REFRESH_TOKEN } = process.env;
  const creds = Buffer.from(`${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`).toString('base64');
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${creds}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: SPOTIFY_REFRESH_TOKEN!,
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Spotify token refresh failed (${res.status}): ${body}`);
  }
  const data = await res.json() as { access_token: string };
  return data.access_token;
}

async function getToken(): Promise<string> {
  if (!tokenPromise) tokenPromise = refreshAccessToken();
  return tokenPromise;
}

const MAX_RATE_LIMIT_RETRIES = 5;
/** Longer waits than this mean a penalty box, not a burst limit: fail loudly. */
const MAX_RETRY_AFTER_SECONDS = 120;

/**
 * Spotify answers bursts with 429 + Retry-After (seconds). Wait as asked and
 * retry, so a rate limit slows the run down instead of failing it — the Dec
 * 2026 Fall'26 run died on exactly this. Transient 5xx errors (e.g. a one-off
 * 503 "Turnstile Unavailable") are retried with a short backoff.
 */
async function spotifyFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const token = await getToken();

  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`https://api.spotify.com/v1${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(options.headers ?? {}),
      },
    });
    if (attempt >= MAX_RATE_LIMIT_RETRIES) return res;

    if (res.status >= 500) {
      const backoff = 2 ** attempt;
      console.warn(`  Spotify ${res.status} on ${path.split('?')[0]} — retrying in ${backoff}s (retry ${attempt + 1}/${MAX_RATE_LIMIT_RETRIES})`);
      await new Promise((r) => setTimeout(r, backoff * 1000));
      continue;
    }
    if (res.status !== 429) return res;

    const header = res.headers.get('Retry-After');
    const retryAfter = header !== null && Number.isFinite(Number(header)) ? Number(header) : 1;
    if (retryAfter > MAX_RETRY_AFTER_SECONDS) {
      throw new Error(
        `Spotify rate limit: asked to wait ${retryAfter}s (${path}). ` +
        'Too long to wait inside a run — re-run the workflow later.',
      );
    }
    console.warn(`  Spotify rate limit on ${path.split('?')[0]} — waiting ${retryAfter}s (retry ${attempt + 1}/${MAX_RATE_LIMIT_RETRIES})`);
    await new Promise((r) => setTimeout(r, retryAfter * 1000 + 250));
  }
}

export async function getSpotifyUserId(): Promise<string> {
  const res = await spotifyFetch('/me');
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Spotify /me failed (${res.status}): ${body}`);
  }
  const data = await res.json() as { id: string };
  return data.id;
}

interface SearchItem {
  uri: string;
  name: string;
  explicit: boolean;
  popularity: number;
  artists: Array<{ name: string }>;
  album: { name: string };
}

async function search(q: string): Promise<SpotifyCandidate[]> {
  const res = await spotifyFetch(`/search?q=${encodeURIComponent(q)}&type=track&limit=20`);
  // A failed request is not "no results": returning [] here used to log
  // rate-limited tracks as "no confident match" and silently drop them.
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    throw new Error(`Spotify search failed (${res.status}): ${body}`);
  }
  const data = await res.json() as { tracks?: { items?: SearchItem[] } };
  return (data.tracks?.items ?? []).map((i) => ({
    uri: i.uri,
    name: i.name,
    artists: i.artists.map((a) => a.name),
    album: i.album?.name ?? '',
    explicit: i.explicit,
    popularity: i.popularity ?? 0,
  }));
}

export async function searchTrackUri(
  trackName: string,
  artistName: string,
  albumName?: string | null,
): Promise<string | null> {
  // Field-filtered search first; fall back to a loose query, which recalls
  // tracks whose logged metadata doesn't line up with Spotify's fields (e.g.
  // a "Without U" scrobble vs Spotify's "Without You"). Fall back whenever
  // the field search produced no usable match, not only when it was empty.
  const target = { trackName, artistName, albumName };
  let candidates = await search(`track:${trackName} artist:${artistName}`);
  let match = pickBestMatch(target, candidates);
  if (!match) {
    const loose = await search(`${trackName} ${artistName}`);
    candidates = [...candidates, ...loose];
    match = pickBestMatch(target, candidates);
  }

  if (!match) {
    console.warn(
      `  No confident match for "${trackName}" by "${artistName}" ` +
      `(${candidates.length} candidates considered) — skipping`,
    );
    return null;
  }
  return match.uri;
}

export async function createPlaylist(
  userId: string,
  name: string,
  description: string,
): Promise<{ id: string; externalUrl: string }> {
  const res = await spotifyFetch(`/users/${userId}/playlists`, {
    method: 'POST',
    body: JSON.stringify({ name, public: true, collaborative: false, description }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Create playlist failed (${res.status}): ${body}`);
  }
  const data = await res.json() as { id: string; external_urls: { spotify: string } };
  return { id: data.id, externalUrl: data.external_urls.spotify };
}

export async function getPlaylistCoverImage(playlistId: string): Promise<string | null> {
  const res = await spotifyFetch(`/playlists/${playlistId}/images`);
  if (!res.ok) return null;
  const data = await res.json() as Array<{ url: string; height: number | null; width: number | null }>;
  return data[0]?.url ?? null;
}

export async function addTracksToPlaylist(playlistId: string, uris: string[]): Promise<void> {
  for (let i = 0; i < uris.length; i += 100) {
    const chunk = uris.slice(i, i + 100);
    const res = await spotifyFetch(`/playlists/${playlistId}/tracks`, {
      method: 'POST',
      body: JSON.stringify({ uris: chunk }),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Add tracks failed (${res.status}): ${body}`);
    }
  }
}

export async function resolveUris(
  tracks: Array<{ trackName: string; artistName: string; albumName?: string | null }>,
  concurrency = 4,
): Promise<Array<string | null>> {
  const results: Array<string | null> = new Array(tracks.length).fill(null);
  const queue = tracks.map((t, i) => ({ ...t, i }));
  let failed = 0;

  async function worker(): Promise<void> {
    while (true) {
      const item = queue.shift();
      if (!item) break;
      try {
        results[item.i] = await searchTrackUri(item.trackName, item.artistName, item.albumName);
      } catch (err) {
        console.error(`Failed to resolve URI for "${item.trackName}" by "${item.artistName}":`, err);
        failed++;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker));

  // "No match" (null) is a real answer; a failed lookup is not. Better to fail
  // the run and re-run it than to create a season's playlist with holes.
  if (failed > 0) {
    throw new Error(`${failed} of ${tracks.length} track lookups failed — not creating a partial playlist. Re-run the workflow.`);
  }
  return results;
}
