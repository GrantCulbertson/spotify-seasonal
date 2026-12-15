/**
 * How many full UTC days each daily run re-checks.
 *
 * GitHub starts scheduled runs hours late (the 09:00 cron has fired as late
 * as 02:28 the next day), and on some days not at all. A run that logged only
 * "yesterday" therefore skipped a day whenever one run started just before
 * midnight UTC and the next just after the following midnight. Re-checking a
 * few days closes that gap and catches listens ListenBrainz imports late;
 * the table's ON CONFLICT DO NOTHING makes the overlap harmless.
 */
export const LOOKBACK_DAYS = 3;

const SECONDS_PER_DAY = 86_400;

/** The last `lookbackDays` full UTC days before `now`, as an inclusive window. */
export function logWindow(
  now: Date,
  lookbackDays = LOOKBACK_DAYS,
): { fromUnix: number; toUnix: number; label: string } {
  const startOfToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 1000;
  const fromUnix = startOfToday - lookbackDays * SECONDS_PER_DAY;
  const toUnix = startOfToday - 1;

  const day = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 10);
  const label = lookbackDays === 1 ? day(fromUnix) : `${day(fromUnix)} → ${day(toUnix)}`;
  return { fromUnix, toUnix, label };
}
