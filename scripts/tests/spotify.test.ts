import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { getSpotifyUserId, resolveUris, searchTrackUri } from '../spotify.js';

process.env.SPOTIFY_CLIENT_ID = 'test-id';
process.env.SPOTIFY_CLIENT_SECRET = 'test-secret';
process.env.SPOTIFY_REFRESH_TOKEN = 'test-refresh';

type Handler = (url: string) => Response;

const realFetch = globalThis.fetch;
let apiCalls: string[] = [];

/** Route Spotify API calls through `handler`; token refreshes always succeed. */
function stubFetch(handler: Handler): void {
  apiCalls = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.startsWith('https://accounts.spotify.com/')) {
      return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 });
    }
    apiCalls.push(url);
    return handler(url);
  }) as typeof fetch;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

const rateLimited = (retryAfter: string) =>
  json({ error: { status: 429, message: 'API rate limit exceeded' } }, 429, { 'Retry-After': retryAfter });

const englishLane = {
  tracks: {
    items: [{
      uri: 'spotify:track:englishlane',
      name: 'English Lane',
      explicit: true,
      popularity: 60,
      artists: [{ name: 'Mac Miller' }],
      album: { name: 'Balloonerism' },
    }],
  },
};

describe('Spotify rate limiting', () => {
  beforeEach(() => { apiCalls = []; });
  afterEach(() => { globalThis.fetch = realFetch; });

  it('waits and retries a rate-limited search instead of treating it as no results', async () => {
    // Two 429s: before the fix, both the field search and the loose fallback
    // came back "empty" and the track was dropped as unmatched.
    let n = 0;
    stubFetch(() => (n++ < 2 ? rateLimited('0') : json(englishLane)));
    const uri = await searchTrackUri('English Lane', 'Mac Miller', 'Balloonerism');
    assert.equal(uri, 'spotify:track:englishlane');
    assert.equal(apiCalls.length, 3);
  });

  it('retries /me after a 429', async () => {
    let n = 0;
    stubFetch(() => (n++ === 0 ? rateLimited('0') : json({ id: 'shura' })));
    assert.equal(await getSpotifyUserId(), 'shura');
  });

  it('fails fast with a clear error when Spotify asks for a long wait', async () => {
    stubFetch(() => rateLimited('3600'));
    await assert.rejects(getSpotifyUserId(), /rate limit.*3600/i);
    assert.equal(apiCalls.length, 1);
  });

  it('retries a transient 5xx (Spotify returned 503 "Turnstile Unavailable" mid-run)', async () => {
    let n = 0;
    stubFetch(() => (n++ === 0 ? new Response('Turnstile Unavailable', { status: 503 }) : json({ id: 'shura' })));
    assert.equal(await getSpotifyUserId(), 'shura');
    assert.equal(apiCalls.length, 2);
  });

  it('does not retry a 4xx other than 429', async () => {
    stubFetch(() => json({ error: { status: 403, message: 'Forbidden' } }, 403));
    await assert.rejects(getSpotifyUserId(), /403/);
    assert.equal(apiCalls.length, 1);
  });

  it('gives up after repeated 429s', async () => {
    stubFetch(() => rateLimited('0'));
    await assert.rejects(getSpotifyUserId(), /429/);
    assert.ok(apiCalls.length > 1 && apiCalls.length <= 6, `made ${apiCalls.length} calls`);
  });
});

describe('searchTrackUri errors', () => {
  afterEach(() => { globalThis.fetch = realFetch; });

  it('throws on a failed search rather than reporting "no confident match"', async () => {
    stubFetch(() => json({ error: { status: 400, message: 'bad query' } }, 400));
    await assert.rejects(searchTrackUri('English Lane', 'Mac Miller'), /Spotify search failed \(400\)/);
  });

  it('resolveUris fails the run instead of building a playlist with tracks missing', async () => {
    stubFetch((url) => (url.includes('Hood') ? json({ tracks: { items: [] } }) : json({}, 400)));
    await assert.rejects(
      resolveUris([
        { trackName: 'English Lane', artistName: 'Mac Miller' },
        { trackName: 'Roads Lead Northwards', artistName: 'Hood' },
      ]),
      /1 of 2 track lookups failed/,
    );
  });

  it('still returns null when Spotify genuinely has no match', async () => {
    stubFetch(() => json({ tracks: { items: [] } }));
    assert.equal(await searchTrackUri('Roads Lead Northwards', 'Hood'), null);
    assert.equal(apiCalls.length, 2, 'field search, then loose search');
  });

  it('falls back to the loose search when the field search finds only non-matches', async () => {
    const tribute = {
      uri: 'spotify:track:tribute', name: 'Without You (Spooky Black Tribute)', explicit: false,
      popularity: 10, artists: [{ name: 'Ziyaad Luceō' }], album: { name: 'Tribute' },
    };
    const real = {
      uri: 'spotify:track:withoutyou', name: 'Without You', explicit: false,
      popularity: 40, artists: [{ name: 'Spooky Black' }, { name: 'Corbin' }], album: { name: 'Without You' },
    };
    stubFetch((url) => json({
      tracks: { items: decodeURIComponent(url).includes('track:') ? [tribute] : [tribute, real] },
    }));
    assert.equal(await searchTrackUri('Without U', 'Spooky Black'), 'spotify:track:withoutyou');
    assert.equal(apiCalls.length, 2);
  });

  it('skips the loose search when the field search already matched', async () => {
    stubFetch(() => json(englishLane));
    assert.equal(await searchTrackUri('English Lane', 'Mac Miller'), 'spotify:track:englishlane');
    assert.equal(apiCalls.length, 1);
  });
});
