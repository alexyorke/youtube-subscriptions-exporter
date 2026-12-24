# Invidious harness — parser-proof seeding + import retry

Date: 2026-12-24 (local run). Fixes weekly verify-clients run 51535558616:
Invidious job FAILED with retention 0/3 for csv/opml/newpipe after ~120 s
polls per format, although imports (POST /data_control → 302) and the
export API (200) were healthy.

## Root cause (verified in upstream source @1ee5530)

Every importer ends with `user.subscriptions = get_batch_channels(...)`
(`src/invidious/user/imports.cr`). `get_batch_channels` →
`get_channel(id)` (`src/invidious/channels/channels.cr:150-159`):

```crystal
channel = Invidious::Database::Channels.select(id)
if channel.nil? || (Time.utc - channel.updated) > 2.days
  channel = self.fetch_channel(id, pull_all_videos: false)  # GET youtube.com/feeds/videos.xml?channel_id=...
  ...
end
```

No fresh DB row ⇒ live YouTube RSS fetch; fetch failure ⇒ the ID is
silently dropped (`finished_channel.send(nil)`). On GitHub runners
YouTube RSS often returns 503/bot-wall, so a *correctly parsed* file
retains 0/3. The earlier spike (`preview-mockup/invidious-spike/REPORT.md`)
proved the same: real IDs imported 1/3 live (Google), 2/3 503; with
`channels` rows seeded, 10/10 retained for every format.

## Fix in `verify.mjs`

1. **DB seeding (preferred path).** Before importing, the harness parses
   `subscriptions.csv` (proper quoted-CSV parse; id = col 1, title =
   col 3) and upserts one row per fixture channel via
   `docker compose -f <this dir>/docker-compose.yml exec -T
   -e PGPASSWORD=… invidious-db psql -h 127.0.0.1 -U invidious
   -d invidious -v ON_ERROR_STOP=1 -c <sql>`:

   ```sql
   INSERT INTO public.channels(id, author, updated, deleted, subscribed)
   VALUES ('<UC id>', '<CSV title>', now(), false, NULL), …
   ON CONFLICT (id) DO UPDATE
     SET author=EXCLUDED.author, updated=now(), deleted=false;
   ```

   Schema from `config/sql/channels.sql` (spike clone):
   `id text NOT NULL UNIQUE, author text, updated timestamptz,
   deleted boolean, subscribed timestamptz`. The Crystal
   `InvidiousChannel` struct requires non-null `author`/`updated`/
   `deleted`, hence those columns are always set; `subscribed` is NULL,
   mirroring rows Invidious itself inserts (`fetch_channel` sets
   `subscribed: nil`). Fresh `updated=now()` makes `get_channel`
   resolve from the DB — no live YouTube fetch — so the assertion
   isolates **parser acceptance**. Tables are created by
   `check_tables: true` on Invidious' first boot, so seeding runs after
   the stack is up, with up to 5 attempts × 3 s to ride out the
   first-boot race. It is idempotent (UPSERT) and re-run before each
   import retry.
2. **Graceful degradation.** Seeding is automatic when docker is
   reachable; if `docker compose exec` fails (no docker, stack down,
   table missing) the harness logs a warning and continues unseeded —
   never a new hard failure. Opt out with `SEED_CHANNELS=0`.
3. **Import retry with bounded budget.** Per format: up to
   `INVIDIOUS_IMPORT_RETRIES` (default 2) extra imports of the same file
   with 5 s/10 s backoff (re-import replaces `user.subscriptions`
   upstream, so it is idempotent), each followed by polling
   `GET /api/v1/auth/export/invidious` for the expected set. Total per
   format is capped at `INVIDIOUS_FORMAT_BUDGET_MS` (default 180000 ≈
   3 min); per-attempt poll defaults to budget/attempts (60 s) unless
   `INVIDIOUS_POLL_MS` is set explicitly.

No `docker-compose.yml` change was needed: the existing
`invidious-db` service name + `check_tables: true` are sufficient;
seeding uses `exec`, so no DB port is published. `docker compose config`
validates (rc=0); `node --check verify.mjs` passes.

## Workflow wiring needed (main agent — not edited here)

The workflow job for Invidious should set **`SEED_CHANNELS=1`** when it
runs `verify.mjs` (seeding is already automatic when docker is
reachable, so this is belt-and-braces/documentation; the harness needs
nothing else — it derives the compose file path from its own location
and uses service `invidious-db`, user/db `invidious`, password from
`INVIDIOUS_DB_PASSWORD` default `invidious-test-password`, overridable
via `INVIDIOUS_DB_USER`/`INVIDIOUS_DB_NAME`/`INVIDIOUS_COMPOSE_FILE`).
The job must run `verify.mjs` on a host where `docker compose` can exec
into the stack it started (true when the job starts the stack with
`docker compose -f tools/verification/clients/invidious/docker-compose.yml up -d`
on the runner).

## Local evidence (2026-12-24, seeded flow)

Fixtures: `verification-out-live/` (Linus `UCXuqSBlHAE6Xw-yeJA0Tunw`,
Google `UC_x5XG1OV2P6uZZ5FSM9Ttw`, Veritasium `UCHnyfMqiRRG1u-2MsSQLbXA`).
Stack: `docker compose up -d` (invidious:latest + postgres:14), waited
for `/api/v1/stats` 200 and `channels` table present, then:

```
FIXTURES_DIR=…/verification-out-live SEED_CHANNELS=1 node tools/verification/clients/invidious/verify.mjs
seeding: inserted/refreshed 3 channels row(s) via psql (attempt 1/5)
[1/3] csv:     PASS (3 subscriptions, 0.1s)
[2/3] opml:    PASS (3 subscriptions, 0.1s)
[3/3] newpipe: PASS (3 subscriptions, 0.1s)
done in 1.1s failures=0        (rc=0)
```

DB rows confirmed before teardown
(`SELECT id, author, updated, deleted, subscribed FROM public.channels`
→ 3 rows, `deleted=f`, `subscribed=NULL`). Stack torn down with
`down -v` (containers/volume/network removed). Unseeded behaviour is
unchanged and remains the documented failure mode (CI run 51535558616:
0/3; spike Phase C: 1/3 live).

## Re-run

```
docker compose -f tools/verification/clients/invidious/docker-compose.yml up -d
# wait for http://127.0.0.1:3000/api/v1/stats == 200
FIXTURES_DIR=<repo>/verification-out-live SEED_CHANNELS=1 \
  node tools/verification/clients/invidious/verify.mjs
docker compose -f tools/verification/clients/invidious/docker-compose.yml down -v
```
