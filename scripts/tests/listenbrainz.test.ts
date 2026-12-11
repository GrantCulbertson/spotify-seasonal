import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fetchScrobbles, toScrobble, type Listen } from '../listenbrainz.js';

function listen(listenedAt: number, over: Partial<Listen['track_metadata']> = {}): Listen {
  return {
    listened_at: listenedAt,
    track_metadata: {
      track_name: `Track ${listenedAt}`,
      artist_name: 'Mac Miller',
      release_name: 'Macadelic',
      additional_info: { artist_names: ['Mac Miller'] },
      ...over,
    },
  };
}

/**
 * Fake ListenBrainz: holds listens and answers `max_ts` queries the way the
 * real API does — newest first, strictly below max_ts, at most `count`.
 */
function fakeApi(all: Listen[]) {
  const urls: string[] = [];
  const fetchFn = async (input: string | URL): Promise<Response> => {
    const url = new URL(String(input));
    urls.push(url.toString());
    const maxTs = Number(url.searchParams.get('max_ts'));
    const count = Number(url.searchParams.get('count'));
    const listens = all
      .filter((l) => l.listened_at < maxTs)
      .sort((a, b) => b.listened_at - a.listened_at)
      .slice(0, count);
    return new Response(JSON.stringify({ payload: { count: listens.length, listens } }), { status: 200 });
  };
  return { fetchFn, urls };
}

describe('toScrobble', () => {
  it('uses the first artist, not the comma-joined credit', () => {
    const s = toScrobble(listen(1_797_010_464, {
      track_name: "Ho' Is Short for Honey",
      artist_name: '88-Keys, Kid Cudi',
      additional_info: { artist_names: ['88-Keys', 'Kid Cudi'] },
    }));
    assert.equal(s.artistName, '88-Keys');
    assert.equal(s.trackName, "Ho' Is Short for Honey");
  });

  it('keeps an artist whose own name contains a comma intact', () => {
    const s = toScrobble(listen(1, {
      artist_name: 'Now, Now',
      additional_info: { artist_names: ['Now, Now'] },
    }));
    assert.equal(s.artistName, 'Now, Now');
  });

  it('falls back to artist_name when there is no artist list', () => {
    const s = toScrobble(listen(1, { artist_name: 'Bladee', additional_info: {} }));
    assert.equal(s.artistName, 'Bladee');
  });

  it('converts listened_at seconds to a Date and maps a missing album to null', () => {
    const s = toScrobble(listen(1_797_010_983, { release_name: undefined }));
    assert.equal(s.playedAt.toISOString(), '2026-12-11T17:43:03.000Z');
    assert.equal(s.albumName, null);
  });
});

describe('fetchScrobbles', () => {
  it('returns only listens inside [from, to], both ends inclusive', async () => {
    const { fetchFn } = fakeApi([listen(99), listen(100), listen(150), listen(200), listen(201)]);
    const got = await fetchScrobbles(100, 200, { fetchFn, pageSize: 10 });
    assert.deepEqual(got.map((s) => s.playedAt.getTime() / 1000).sort(), [100, 150, 200]);
  });

  it('pages backwards until it passes the start of the window', async () => {
    const all = Array.from({ length: 25 }, (_, i) => listen(1000 + i * 10));
    const { fetchFn, urls } = fakeApi(all);
    const got = await fetchScrobbles(1000, 1240, { fetchFn, pageSize: 10 });
    assert.equal(got.length, 25);
    assert.ok(urls.length >= 3, `expected several pages, got ${urls.length}`);
  });

  it('does not drop plays that share a timestamp across a page boundary', async () => {
    const all = [
      listen(300), listen(290),
      listen(280, { track_name: 'A' }), listen(280, { track_name: 'B' }),
      listen(270),
    ];
    const { fetchFn } = fakeApi(all);
    const got = await fetchScrobbles(0, 1000, { fetchFn, pageSize: 3 });
    assert.deepEqual(
      got.map((s) => s.trackName).sort(),
      ['A', 'B', 'Track 270', 'Track 290', 'Track 300'],
    );
  });

  it('returns an empty list for a window with no listens', async () => {
    const { fetchFn } = fakeApi([listen(5000)]);
    assert.deepEqual(await fetchScrobbles(100, 200, { fetchFn, pageSize: 10 }), []);
  });

  it('throws with the response body on an API error', async () => {
    const fetchFn = async () => new Response('{"code":404,"error":"Cannot find user"}', { status: 404 });
    await assert.rejects(fetchScrobbles(0, 1, { fetchFn }), /HTTP 404.*Cannot find user/);
  });

  it('waits and retries when rate limited', async () => {
    let calls = 0;
    const fetchFn = async () => {
      calls++;
      if (calls === 1) {
        return new Response('rate limited', { status: 429, headers: { 'X-RateLimit-Reset-In': '0' } });
      }
      return new Response(JSON.stringify({ payload: { count: 0, listens: [] } }), { status: 200 });
    };
    assert.deepEqual(await fetchScrobbles(0, 1, { fetchFn }), []);
    assert.equal(calls, 2);
  });
});
