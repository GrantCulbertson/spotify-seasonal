import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { logWindow, LOOKBACK_DAYS } from '../log-window.js';

const iso = (unix: number) => new Date(unix * 1000).toISOString();

describe('logWindow', () => {
  it('covers the last LOOKBACK_DAYS full UTC days, ending at the end of yesterday', () => {
    const w = logWindow(new Date('2026-12-14T00:42:39Z'));
    assert.equal(LOOKBACK_DAYS, 3);
    assert.equal(iso(w.fromUnix), '2026-12-11T00:00:00.000Z');
    assert.equal(iso(w.toUnix), '2026-12-13T23:59:59.000Z');
    assert.equal(w.label, '2026-12-11 → 2026-12-13');
  });

  it('gives the same window wherever in the UTC day the run starts', () => {
    const early = logWindow(new Date('2026-12-14T00:00:01Z'));
    const late = logWindow(new Date('2026-12-14T23:59:59Z'));
    assert.deepEqual(early, late);
  });

  it('does not skip a day when a late run lands just before midnight and the next lands after the following midnight', () => {
    // Real Dec 2026 pattern: runs at Dec 9 23:58 and Dec 11 02:28, none on Dec 10.
    const first = logWindow(new Date('2026-12-09T23:58:28Z'));
    const second = logWindow(new Date('2026-12-11T02:28:47Z'));
    const dec9 = Date.UTC(2026, 11, 9, 12) / 1000;
    const covered = (w: { fromUnix: number; toUnix: number }) => dec9 >= w.fromUnix && dec9 <= w.toUnix;
    assert.ok(covered(first) || covered(second), 'Dec 9 must be covered by one of the two runs');
  });

  it('handles month and year boundaries', () => {
    const w = logWindow(new Date('2027-01-01T03:00:00Z'));
    assert.equal(iso(w.fromUnix), '2026-12-29T00:00:00.000Z');
    assert.equal(iso(w.toUnix), '2026-12-31T23:59:59.000Z');
  });

  it('accepts a custom lookback', () => {
    const w = logWindow(new Date('2026-12-14T09:00:00Z'), 1);
    assert.equal(iso(w.fromUnix), '2026-12-13T00:00:00.000Z');
    assert.equal(w.label, '2026-12-13');
  });
});
