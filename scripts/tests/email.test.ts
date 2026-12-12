import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderSeasonEmail, type SeasonStats } from '../email.js';

const baseStats: SeasonStats = {
  seasonYear: "Summer'26",
  totalScrobbles: 3824,
  topArtists: [{ name: 'Mac Miller', count: 261 }],
  topTracks: [{ name: 'Long Time', artist: 'oliver archive ~', count: 52 }],
  mostActiveDay: 'Monday',
  vsLastSeasonPct: -14,
  playlistUrl: 'https://open.spotify.com/playlist/abc',
  playlistTrackCount: 59,
};

describe('renderSeasonEmail — tracks to add by hand', () => {
  it('lists tracks that were not found on Spotify, with artist and play count', () => {
    const html = renderSeasonEmail(
      {
        ...baseStats,
        manualTracks: [
          { name: 'LAUNDRY DAY', artist: '~', album: 'pond scum ~ unreleased', count: 52 },
          { name: 'boof', artist: 'Oliver~2', album: null, count: 13 },
        ],
      },
      'narrative',
    );

    assert.match(html, /Add these by hand/);
    assert.match(html, /LAUNDRY DAY/);
    assert.match(html, /pond scum ~ unreleased/);
    assert.match(html, /boof/);
    assert.match(html, /Oliver~2/);
    assert.match(html, />52</);
    assert.match(html, />13</);
  });

  it('says how many tracks need adding', () => {
    const html = renderSeasonEmail(
      {
        ...baseStats,
        manualTracks: [
          { name: 'A', artist: 'x', album: null, count: 10 },
          { name: 'B', artist: 'y', album: null, count: 11 },
        ],
      },
      'narrative',
    );
    assert.match(html, /Add these by hand \(2\)/);
  });

  it('leaves the section out when every track was found', () => {
    assert.doesNotMatch(renderSeasonEmail({ ...baseStats, manualTracks: [] }, 'n'), /Add these by hand/);
    assert.doesNotMatch(renderSeasonEmail(baseStats, 'n'), /Add these by hand/);
  });

  it('escapes HTML in track names', () => {
    const html = renderSeasonEmail(
      { ...baseStats, manualTracks: [{ name: '<b>x</b>', artist: 'A & B', album: null, count: 10 }] },
      'n',
    );
    assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
    assert.match(html, /A &amp; B/);
  });
});
