# Spotify Seasonal Playlists

Automatically creates a Spotify playlist each season from your listening history, then emails you a recap with stats and a Claude-generated narrative.

## How It Works

1. **Daily logging** — a GitHub Action runs every morning and pulls the last 3 days' plays from [ListenBrainz](https://listenbrainz.org/user/GrantCulbertson/) (which imports them from Spotify) into a Neon Postgres database (re-checking earlier days covers GitHub's late or skipped runs; duplicates are ignored)
2. **Seasonal playlist** — on March 1, June 1, September 1, and December 1, another Action queries for tracks with ≥10 plays that season, creates a Spotify playlist, generates a narrative with Claude Haiku, and emails you a recap via Resend

## Management Dashboards

| Service | URL | What you manage there |
|---|---|---|
| **GitHub** | [github.com/GrantCulbertson/spotify-seasonal](https://github.com/GrantCulbertson/spotify-seasonal) | Source code, GitHub Secrets, Actions workflows |
| **Neon** (database) | [console.neon.tech](https://console.neon.tech) | Postgres database, connection string, usage |
| **Spotify Developer** | [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) | App credentials (Client ID, Client Secret, Redirect URIs) |
| **ListenBrainz** | [listenbrainz.org/settings/music-services](https://listenbrainz.org/settings/music-services/details/) | Spotify connection that feeds the daily log (no API key needed to read) |
| **Anthropic** | [console.anthropic.com](https://console.anthropic.com) | API key, usage, billing |
| **Resend** | [resend.com](https://resend.com) | API key, email logs, domain verification |

## GitHub Secrets

All secrets are stored at [github.com/GrantCulbertson/spotify-seasonal/settings/secrets/actions](https://github.com/GrantCulbertson/spotify-seasonal/settings/secrets/actions).

| Secret | Where to get it |
|---|---|
| `DATABASE_URL` | Neon dashboard → Connect |
| `SPOTIFY_CLIENT_ID` | Spotify Developer dashboard |
| `SPOTIFY_CLIENT_SECRET` | Spotify Developer dashboard |
| `SPOTIFY_REFRESH_TOKEN` | Run `npm run get-spotify-token` locally (one-time setup) |
| `RESEND_API_KEY` | Resend dashboard → API Keys |
| `RESEND_TO_EMAIL` | The email address to send recaps to (must match your Resend account email in sandbox mode) |
| `ANTHROPIC_API_KEY` | console.anthropic.com → API Keys |

## Scheduled Workflows

| Workflow | Schedule | What it does |
|---|---|---|
| `daily-log.yml` | 9am UTC every day | Pulls the last 3 days of ListenBrainz plays into Neon, alerts if the feed has gone stale |
| `seasonal-playlist.yml` | 9am UTC on Mar 1, Jun 1, Sep 1, Dec 1 | Creates Spotify playlist, generates narrative, sends email |
| `keepalive.yml` | 8am UTC every day | Commits a timestamp once the repo has gone 50 days without a commit (see below) |
| `backfill.yml` | Manual only | Refills scrobbles from a start date through yesterday |

## Keepalive

GitHub disables scheduled workflows in public repos after **60 days without a
commit**. That's what stopped the daily log on 2026-10-05 — and since the
staleness alert runs *inside* that workflow, nothing warned about it.

`keepalive.yml` checks daily and commits to `.github/keepalive` once the last
commit is 50 days old — a 10-day margin, since scheduled runs can be delayed or skipped. Real commits reset the clock, so it usually does nothing.

If a workflow does get disabled anyway, re-enable it and backfill the gap:

```bash
gh workflow enable daily-log.yml
gh workflow run backfill.yml -f from=YYYY-MM-DD
```

## Staleness Alerts

A broken Spotify → ListenBrainz connection is indistinguishable from a quiet day: both
report zero scrobbles and both pass. So when the daily log finds nothing, it checks
how long the silence has run.

After **3 consecutive scrobble-free days**, the run emails you and exits non-zero so
it shows up red in Actions. It re-alerts weekly (day 3, 10, 17, …) until scrobbles
resume, rather than emailing daily or going quiet after one message.

Requires `RESEND_API_KEY` and `RESEND_TO_EMAIL`; without them the outage is logged
loudly and the run still fails, but no email goes out.

**Most data lost during an outage cannot be backfilled from ListenBrainz** — on
reconnecting it only picks up Spotify's last 50 plays. Fix the connection at
[listenbrainz.org/settings/music-services](https://listenbrainz.org/settings/music-services/details/).
Spotify's extended streaming history export (spotify.com/account/privacy) is the
only other source for the gap.

## Data Source History

| Period | Source | Notes |
|---|---|---|
| up to 2026-11-30 | Last.fm (`user.getRecentTracks`) | Last.fm-corrected track/artist names |
| 2026-12-01 → 2026-12-10 | not yet logged | Last.fm's read API became Pro-only on 2026-12-01; ListenBrainz connected 2026-12-10 |
| from 2026-12-10 | ListenBrainz (Spotify import) | Spotify's names. `artist_name` stores the **first** credited artist, matching how Last.fm logged them |

The Last.fm fetcher (`scripts/lastfm.ts`) was removed in the switch; it's in git
history if a Last.fm Pro key is ever used again.

## Manual Testing

To trigger a playlist for any season from the GitHub UI:

1. Go to [Actions → Seasonal Playlist Creator](https://github.com/GrantCulbertson/spotify-seasonal/actions/workflows/seasonal-playlist.yml)
2. Click **Run workflow**
3. Enter a season in the **Season override** field (e.g. `Spring'26`)
4. Click **Run workflow**

## Local Development

```bash
npm install

# Run tests
npm test

# Type check
npm run typecheck:scripts

# Backfill all ListenBrainz history (safe to re-run)
DATABASE_URL=<url> npm run backfill

# Backfill only from a given date through yesterday
DATABASE_URL=<url> npm run backfill -- --from=2026-12-10

# Get a new Spotify refresh token (one-time setup)
SPOTIFY_CLIENT_ID=<id> SPOTIFY_CLIENT_SECRET=<secret> npm run get-spotify-token
```

## Seasons

| Season | Months | Label format |
|---|---|---|
| Winter | Dec – Feb | `Winter'24-25` |
| Spring | Mar – May | `Spring'25` |
| Summer | Jun – Aug | `Summer'25` |
| Fall | Sep – Nov | `Fall'25` |
