# Fluxus — Deployment

Where the platform runs outside a dev machine, and why. Companion to
[STACK.md](STACK.md) (what we depend on) and [ARCHITECTURE.md](ARCHITECTURE.md)
(how the parts connect).

## Decision (2026-07-16): Vercel now, raw AWS Lambda later if needed

**Ruling (user, 2026-07-16):** `@fluxus/server` deploys to **Vercel**
(serverless functions, Sydney `syd1`, Neon stays the database). The original
plan — raw AWS Lambda with self-managed deploy tooling (SAM/CDK/zip) — is
**deferred, not rejected**: `src/lambda.ts` stays in the repo as the warm exit
path.

### Why Vercel first

- **MVP-first:** the goal of this step is "the platform lives on a URL so real
  POCs can happen", not "own AWS infrastructure". Vercel removes the entire
  deploy-tooling decision (no SAM vs CDK vs zip) — git push deploys.
- Vercel functions **are** AWS Lambda underneath; same runtime economics,
  scale-to-zero, and the code stays fetch-native Hono either way.
- The frontends (workbench, page builder) are static Vite builds Vercel can
  host on the same push — raw Lambda leaves that unsolved.
- Free (Hobby) to start; **the moment a POC is in front of a real client or
  organisation that's commercial use — upgrade to Pro** (US$20/month) and treat
  it as the pilot's cost.

### Why the exit stays cheap (and the rules that keep it so)

The app is vendor-neutral Hono + tRPC; Neon is independent of the compute; the
API URL is client config. Moving to raw AWS later = redoing only the deploy
plumbing we skipped, plus one URL + CORS change.

**Seam rules (binding):**

1. Everything Vercel-specific lives in exactly two places:
   `packages/server/src/vercel.ts` (the entry) and
   `packages/server/vercel.json`. At deploy time `npm run build:vercel`
   (esbuild) bundles the entry into a single ESM file, `api/index.mjs` —
   Vercel serves that. The file is **committed** even though it's generated:
   Vercel discovers functions from the source checkout *before* the build
   command runs, so it must exist in git; the build regenerates it on every
   deploy, so the committed copy is only a discovery marker (stale content
   never ships). Bundling is not optional
   polish: Node's strict ESM resolution can't follow the repo's extensionless
   imports, and the workspace packages (engine, dsl) are consumed as
   TypeScript source.
2. `src/lambda.ts` is kept compiling — it is the exit, not dead code.
3. No Vercel-proprietary services (KV, cron, queues, edge middleware, blob)
   without an explicit ruling first — each is a new lock-in decision, same
   posture as adding a dependency (STACK.md rules).

**Flip triggers** (revisit the ruling if any occurs): Fluxus must run inside a
client's AWS account; we need AWS neighbours next to the compute (SQS for the
outbox, cron, etc. — currently deferred behind the unified-log design); Vercel
pricing/limits start to bite.

## Dev workflow (unchanged)

Local development stays local: root `npm run dev` (server :8787 + both hosts
on Vite) — hot reload, no deploy in the loop. The deployed instance is the
**shared/POC** instance, not where development happens.

## Environments (posture, 2026-07-16)

No formal dev/test/prod pipeline yet — deliberately (MVP-first). The tools
give us environments almost free when we want them:

- **prod** = Vercel production deployment (main branch) + the Neon main branch.
- **dev** = local `npm run dev` + a **separate Neon branch** (or PGlite).
  Splitting local dev off the deployed database is required from the first
  deploy — see below.
- **preview/test** = Vercel's automatic preview deployments per push/PR;
  Neon branch-per-preview can be automated later if ever needed. **Previews
  use the Neon `dev` branch** (2026-12-16): `fluxus-server` has two
  `DATABASE_URL`s, Production → `production`, Preview → `dev` (the same
  string as `packages/server/.env`); the rest is in *Dev, deployed*. Until that day one value served both, so
  a preview of a feature branch ran against the production database —
  unmigrated for that branch, and real data.
- **tests** = in-memory PGlite (unchanged).

Hard rule from the first deploy: **local dev must not share a database with
the deployed instance.** Neon branching makes this a one-command split — the
deployed app keeps the current data (main), local `.env` repoints to a `dev`
branch.

**Done 2026-07-17:** Neon branch `dev` created from `production`
(copy-on-write snapshot, all tables + data). Local
`packages/server/.env` points at the `dev` branch's pooled endpoint; the
production connection string lives only in Vercel's env vars. Manage branches
with `npx neonctl` (browser OAuth).

The trigger for formalising more than that: the first POC holding data that
can't be trashed. Until then, one deployed instance + local dev is the whole
story.

**Live since 2026-07-17:** https://fluxus-server.vercel.app (health at
`/health`, tRPC at `/trpc`; verified end-to-end incl. an activity write with
its after-hook). First-deploy lessons that are now baked into the setup and
must not be "cleaned up": `framework: null` (Vercel auto-detects Hono and
hijacks the build otherwise), the **committed** `api/index.mjs` (function
discovery runs pre-build), the non-empty `public/`, and the **hand-rolled
(req, res) bridge in `src/vercel.ts`** — both off-the-shelf Hono adapters
hang on this runtime (`hono/vercel` is Edge-only; `@hono/node-server/vercel`
waits on a body stream Vercel's pre-parsing already consumed, and
`api.bodyParser: false` is not honored). Added 2026-07-26: the esbuild
`--banner:js` in `build:vercel` defining a real `require` via
`createRequire` — CJS deps in the ESM bundle (first hit: `@aws-sdk/client-s3`
→ `@smithy/node-http-handler`) dynamically `require('node:https')` at module
evaluation, and esbuild's `__require` shim throws
`Dynamic require of "node:https" is not supported` unless a real `require`
is in scope, taking the whole function down as
`FUNCTION_INVOCATION_FAILED` on every request.

## Where everything lives on Vercel (checked 2026-12-30)

Team `trajce-marcus-projects`. CLI access: `npx vercel login`.

| Project | Production | Dev | Deploys |
| --- | --- | --- | --- |
| `fluxus-server` | https://fluxus-server.vercel.app | https://fluxus-server-git-feat-apps-part2-trajce-marcus-projects.vercel.app | from Git |
| `fluxus-runtime` | https://fluxus-runtime.vercel.app | https://fluxus-runtime-dev.vercel.app | from Git, since 2026-12-30 |
| `fluxus-console` | https://fluxus-console.vercel.app | none | by hand (below) |
| `fluxus-platform` | https://fluxus-platform.vercel.app | none | by hand (below) |

The Runtime and Console were `fluxus-sdm` and `fluxus-page-builder`; those
addresses no longer answer. **The production Console was built with the old
Runtime address**, so its **Open** leads nowhere until it is built again.
Production's Runtime, Console and Platform date from 2026-08-04.

## Dev, deployed (2026-12-30)

**A push to `feat/apps-part2` deploys the server and the Runtime to dev**, on the
Neon `dev` branch and the dev bucket. **A push to `main` deploys both to
production**; production's database changes are still applied by hand first
(*How to deploy*).

- **The branch's name is in three places**, to change when dev moves to another
  branch: the `fluxus-runtime-dev` address (Runtime project → Domains), the
  Runtime's Preview `VITE_FLUXUS_API_URL`, which holds the branch's server
  address, and the server's `NEON_AUTH_URL` for that branch.
- **Settings** are Vercel's *Preview* ones, copied from `packages/server/.env` and
  `packages/runtime/.env.local`: a new one is added in both places.
  `FLUXUS_RUNTIME_URL` differs: the dev address, so emailed links open there.
- **`NEON_AUTH_URL`** has one value shared by Production and Preview, which is
  production's sign-in. The dev one is set for `feat/apps-part2` only and wins
  there. **Any other branch's preview has production's sign-in with the dev
  database**, so dev accounts are refused on it.
- **The dev address is allowed** in Neon's `dev` branch (Auth → Domains), the
  `fluxus-blobs-dev` bucket's CORS and the `fluxus-dev` Turnstile widget.
- **Vercel's own login in front of previews** (Settings → Deployment Protection →
  Vercel Authentication) is **turned off to test and on again after** (the user,
  2026-12-30), on `fluxus-server` and `fluxus-runtime`. While it is on, the dev
  Runtime cannot reach the server. While it is off, every preview of the two is
  public, with Fluxus's sign-in alone in front of the data. From the CLI:
  `npx vercel project protection disable <project> --vercel-authentication`, and
  `enable` with `--deployment-type standard`.
- **An iPhone needs iOS 26.2 or later to sign in** (18.4 also had it): the session
  is a cookie of Neon's address, which other versions block. Public forms and
  magic links do not use it. From browser data, not tried on a phone.

## The hosts (Runtime app + Console)

**The Runtime deploys from Git since 2026-12-30** (above; project root
`packages/runtime`, installed from the repo root). What follows on deploying by
hand is the Console and Platform.

They are **static CLI deploys of the locally built `dist`**, not Git
integration: their workspace deps (engine, dsl, client) are consumed as
TypeScript source, so a Vercel cloud build would need the whole monorepo +
root install — the exact per-project plumbing the server already fought.
Building locally sidesteps it entirely.

- The API URL is baked at build time via `VITE_FLUXUS_API_URL`
  (`https://fluxus-server.vercel.app/trpc`); unset (local dev) the hosts fall
  back to `http://localhost:8787/trpc` — the dev workflow is untouched.
- **Console only**: `VITE_FLUXUS_RUNTIME_URL` (2026-07-26) is where the
  Operations list's **Open** sends you — the Runtime host
  (`https://fluxus-runtime.vercel.app`), unset falls back to
  `http://localhost:5173`. The Console build needs it set, or Open on a
  deployed Console points at the user's own machine. The Runtime host reads
  `?operation=<id>` from its URL; absent, it runs the client's default
  operation.
- To redeploy a host: build with the env var set, copy `dist/` to a directory
  **outside the repo** (the CLI walks up to the nearest package.json/git root
  and would upload package source instead of the bundle), add the static
  `vercel.json` (`framework: null`, empty install/build commands,
  `outputDirectory: "."`), then `npx vercel link --yes --project <name>` +
  `npx vercel deploy --prod --yes` from that directory.
- CORS: the server runs wide-open `cors()` — deliberate for the
  unauthenticated POC phase (origin checks add nothing without auth);
  preflight verified against the live server.
- Auth (RBAC phase 1, 2026-07-19; docs/archive/RBAC_COMPACT.md): env-driven on both
  sides. Server: `NEON_AUTH_URL` (Neon Auth / Managed Better Auth base URL,
  per environment — `neon_auth` branches with the DB) unset ⇒ demo stub,
  everything open; set ⇒ bearer JWT required on every tRPC call. Hosts:
  `VITE_NEON_AUTH_URL` baked at build time like the API URL; unset ⇒ no
  sign-in gate. Set both or neither for an environment — a configured server
  rejects tokenless hosts.
- **Open sign-up is turned off at Neon Auth, on every branch** (2026-12-29,
  CODE_SIGN_IN §4): `disable_sign_up: true`, `PATCH …/projects/<id>/branches/<id>/auth/email_and_password`
  on Neon's API; the Neon Console has no switch for it. The server makes
  the accounts and the codes, so its database user must be able to insert into
  `neon_auth."user"`, and insert into and delete from `neon_auth.verification`
  (SIGN_IN_EMAILS). Deploy the apps before the server: it refuses accounts
  whose email is not proven, and only the new apps can set a password by code.
- Verified e2e from a real browser (headless Chrome, 2026-07-17): both hosts
  boot against the live API; a city created through the deployed workbench
  landed in Neon `production` (and the `dev` branch stayed untouched). Note
  for future probes: the page builder renders inside a **shadow root** on
  `#shell-root` — `document.body.innerText` is blind to it; screenshot or
  pierce the shadow DOM instead.

## How to deploy

Vercel Git integration on the GitHub repo, project root `packages/server`
(npm-workspace aware — install runs at the repo root). Push to main → deploy:
the build command (`npm run build:vercel`, set in `vercel.json`) produces
`api/index.mjs`, the one serverless function. The function does **not**
migrate at cold start (`applyMigrations: false` — no migrations/ on disk next
to the bundle): schema changes are applied from a dev machine with
`npm run db:migrate` **before** pushing code that needs them. `DATABASE_URL`
(Neon
**pooled** connection string) is set in the Vercel project's environment
variables. Region `syd1` lives in `vercel.json`. **A migrated database is
empty** (ruled 2026-08-05): there is no seed step, and no deploy installs
content. Register the first org through `@fluxus/platform`, then
`npm run bootstrap -- you@example.com` against the same `DATABASE_URL` to
appoint its first admin; everything else is authored in the Console.

## Blob storage — Cloudflare R2 (files & photos)

File/photo attributes store their bytes in an S3-compatible bucket, reached
only through presigned URLs (`packages/server/src/services/blob.ts`). R2 on the
free tier: 10 GB storage / 1M writes / 10M reads per month, permanent, zero
egress — comfortably POC-sized. The only activation friction is a payment
method on file. Until the env vars are set the server runs with blob uploads
disabled (`files.*` return a clean "not configured" error) — nothing else is
blocked.

**One private bucket per environment** (mirrors the Neon dev/prod split).
**State, 2026-12-16:** `fluxus-blobs-dev` (in `packages/server/.env`) and
`fluxus-blobs-prod`, created that day — private, CORS for the two deployed
hosts, its own Object Read & Write token scoped to it alone, and the four
`FLUXUS_R2_*` set on the `fluxus-server` project for **Production only**.
They take effect with the next production deploy (the merge of
`feat/apps-part2`).
Setup, per environment:

1. Cloudflare dashboard → **R2** → *Create bucket* (private; never enable
   public access). Suggested names: `fluxus-blobs-dev`, `fluxus-blobs-prod`.
2. **R2 → Manage R2 API Tokens → Create API token**, permission *Object Read &
   Write*, scoped to that one bucket. Copy the **Access Key ID** and **Secret
   Access Key** (shown once).
3. Note your **Account ID** (R2 overview page / bucket S3 endpoint
   `https://<accountid>.r2.cloudflarestorage.com`).
4. (Optional, recommended) **Billing → Notifications**: add a spend/usage alert
   as the backstop cost cap — R2 has no native hard spend limit, so the
   platform's own fuse (per-file 20 MB ceiling + 8 GB environment fuse) is the
   primary guard.

**Env vars** (all four required to activate; set per environment):

| var | value |
| :-- | :-- |
| `FLUXUS_R2_ACCOUNT_ID` | Cloudflare account id |
| `FLUXUS_R2_ACCESS_KEY_ID` | the API token's access key id |
| `FLUXUS_R2_SECRET_ACCESS_KEY` | the API token's secret |
| `FLUXUS_R2_BUCKET` | bucket name for this environment |

- **Local dev**: add them to `packages/server/.env` (gitignored, alongside
  `DATABASE_URL`); the dev server loads it. Point at the **dev** bucket.
- **Vercel (prod)**: set them in the `fluxus-server` project's environment
  variables. Point at the **prod** bucket.

**CORS** on each bucket must allow the host origins to `PUT` (upload) and `GET`
(display) directly. In the bucket's *Settings → CORS policy*, allow the
Runtime/Console origins (e.g. `http://localhost:5173` for dev and the
Vercel host URLs for prod) with methods `PUT, GET`, `AllowedHeaders: *`.

Applying the attachments table: migration `0002_*` adds `attachments`. Run
`npm run db:migrate` against each `DATABASE_URL` before deploying code that
uploads — the same pre-deploy step as any schema change.

### Photo sizes — the R2 rule that deletes them (set up by hand, per bucket)

The server makes smaller copies of photos for PDFs and keeps them under
`sizes/` (PDF_SERVICE §4; server SPEC *Photo sizes*). **They are not counted
toward the 8 GB fuse** — safe only because a storage rule deletes them, so
**this rule must exist on every bucket, dev and prod.** Without it sizes grow
unseen in the headroom the fuse protects. A size still in use is simply made
again the next time it is asked for.

1. Cloudflare dashboard → **R2 object storage** → select the bucket →
   **Settings**.
2. Under **Object Lifecycle Rules**, **Add rule**: prefix **`sizes/`**
   (exactly — originals and thumbnails live under `<yyyy>/`, and the rule must
   not reach them), delete objects **180 days** after upload.
3. **Save changes.**

**Set on both buckets, 2026-12-16** — `fluxus-blobs-dev` and
`fluxus-blobs-prod`. A new bucket needs it before any size is made in it.

What Cloudflare's page says (checked 2026-12-14,
developers.cloudflare.com/r2/buckets/object-lifecycles/): a rule can be limited
to a prefix and delete after a number of days; objects are typically removed
within 24 hours after that. **It does not say the age counts from upload** — that
is S3's meaning (R2 speaks S3's API; not confirmed for R2), under which reading
an object does not restart it and remaking a size (a new write) does.

## `sharp` on Vercel (photo sizes)

The server resizes photos with `sharp`, which loads a compiled binary
(libvips) it finds at run time by platform. So `build:vercel` leaves it **out
of the single-file bundle** (`--external:sharp`, as `pg` is), and the function
loads it from `node_modules`. The Vercel build machine installs from the
lockfile, so **`package-lock.json` must list sharp's Linux packages**
(`@img/sharp-linux-x64`, `@img/sharp-libvips-linux-x64`) — npm records every
platform's optional package, so an install on a Mac keeps them; check the
lockfile still has them after any change to sharp's version.

**Proven on a preview deploy, 2026-12-16** (the worry: sharp finds its binary
through a computed `require`, and Vercel's file tracing might not copy it into
the function — a bundled S3 client failed every request in July, above). A
throwaway branch, never merged, answered one address that ran
`photoSizeLinks` in memory: an 800 size from a 3000×2000 original in 224 ms,
`linux-x64`, Node 24.24, sharp 0.35.6 / libvips 8.18.8 — with nothing added
to `vercel.json`. If a later sharp version stops loading there, the fix
belongs in `vercel.json` (`functions` → `includeFiles`), the one other place
Vercel settings may live. The same day the file store's
`exists`/`read`/`write` and a size made through it were run from a dev
machine against the dev bucket (objects written, sized, linked, downloaded,
deleted).

## Anthropic (the AI assistant)

The Console's assistant ([AI_ASSISTANT](AI_ASSISTANT.md)) calls Claude from the server.

- **Key:** `FLUXUS_ANTHROPIC_API_KEY`, in `packages/server/.env` for dev. Not on
  Vercel yet. Not set → the panel says the assistant is not set up.
- **Buy credit and leave auto-reload off** (Claude Console → Billing): calls stop
  when it is used up. The server also stops at US$5 a day
  (`ASSISTANT_DAILY_LIMIT_USD`), which needs performance logging switched on.
- **A call may take up to 280 seconds** (`ASSISTANT_TIME_LIMIT_MS`), under Vercel's
  300.
- **Its replies are streamed** (`src/respond.ts`). Not yet tried on Vercel: if the
  answer there comes all at once, look there first.
- Anthropic may keep what it is sent for up to 30 days.

## Google Routes (driving times)

`services.travel` asks Google's Routes API (SCHEDULING §8.1).

- **Key:** `FLUXUS_GOOGLE_ROUTES_API_KEY`: in `packages/server/.env` for dev; on
  Vercel for Preview and Production. Not set: "Travel times are not available
  just now".
- **One Google Cloud project per environment**, each with billing on, the Routes
  API enabled, and a key restricted to that API. Google's daily limits belong to
  the project, not to the key.
- **A daily limit of 300** on Compute Route Matrix elements, if Google allows one
  (Google Maps Platform → Quotas; the user's dev account would not let it be
  edited, 2026-12-31, perhaps because it is on the free trial): 10,000 a month are free, and Google says a limit takes a
  little while to bite, so it is set below 322. Past it nobody can book until the
  next day.
- **To try it:** `npx tsx --env-file=.env scripts/try-travel.ts` in
  `packages/server`.

## DocRaptor (PDF reports)

The PDF service (docs/archive/PDF_SERVICE.md) sends report HTML to DocRaptor.

- **Key:** `FLUXUS_DOCRAPTOR_API_KEY` — in `packages/server/.env` for dev; on
  Vercel for Preview and Production. Not set → the service says "not
  configured".
- **Real documents only when `VERCEL_ENV` is `production`** — every other
  place sends free, watermarked test documents. Nothing to set; Vercel sets
  `VERCEL_ENV` itself.
- **Data retention — set by hand in DocRaptor's account settings to "as
  short as possible"** (input deleted once consumed, output once downloaded).
  The default keeps documents — customer details included — for up to a week.
  Not done as of 2026-12-16.
- Limits (2026-12-16): 60 seconds per document, 10 seconds per image download,
  30 documents at once.

## Amazon SES (email)

`services.notify.email` sends through Amazon SES v2 in Sydney
(docs/EMAIL_SERVICE.md). `services/email.ts` is the only file that names SES.

- **Region `ap-southeast-2`.** For now **SES's sandbox**: the user's Gmail is
  verified as sender and recipient, so mail only goes to verified addresses,
  and mail sent "from" Gmail through SES may land in spam — accepted for
  testing. **Before customers**: a domain of ours verified (DKIM, SPF, DMARC
  records) and **production access** requested. Pricing: new SES use in
  Sydney starts on the Essentials plan; no free tier.
- **An IAM user allowed only `ses:SendEmail`** (simple content carries the
  attachments, so `ses:SendRawEmail` is not needed).
- **Per environment** (dev, prod): a **configuration set**, an **SNS topic**
  (Standard, Sydney), and on the configuration set an **event destination**
  of type Amazon SNS for Deliveries, Hard bounces and Complaints, pointing at
  the topic — so SES reports delivered/bounced/complained (EMAIL_SERVICE
  Part 2). Dev's are set up (2026-12-24).
- **The subscription**, once the environment's server is deployed: on the
  topic, an HTTPS subscription to `https://<server>/ses/events` — prod
  `https://fluxus-server.vercel.app/ses/events`. The server confirms it by
  itself, for its own topic only (`FLUXUS_SES_TOPIC_ARN`). A local server has
  no public address, so it receives no reports: its rows stay `sent`. Not yet
  done for any environment — dev waits for a deployed dev server.
- **Server variables** — in `packages/server/.env` for dev (all set
  2026-12-24); on Vercel per environment:

| Variable | Holds |
| --- | --- |
| `FLUXUS_SES_ACCESS_KEY_ID` | the IAM user's access key id |
| `FLUXUS_SES_SECRET_ACCESS_KEY` | its secret |
| `FLUXUS_SES_REGION` | `ap-southeast-2` |
| `FLUXUS_SES_CONFIGURATION_SET` | this environment's configuration set |
| `FLUXUS_SES_TOPIC_ARN` | this environment's SNS topic (Part 2) |
| `FLUXUS_EMAIL_FROM` | the address mail is sent from, under the org's name |

- **Not configured** (any of the key id, secret, region or from address
  unset): an email's row turns `failed`, "Email is not configured", and the
  email goes to the server log. Nothing else changes.
- **Sent after the answer**: `src/vercel.ts` passes Vercel's `waitUntil`
  (`@vercel/functions`) to the app, so a send that outlasts the response is
  not cut short. `src/lambda.ts` (not deployed) passes none — its sends may be.

## Cloudflare Turnstile (public forms)

A visitor's form on a public app asks for a one-time code; sending one is
behind a Turnstile check (PUBLIC_ACCESS §8.5). One Turnstile widget per
environment, in the Cloudflare dashboard, its hostname the Runtime's.

| Variable | Where | Holds |
| --- | --- | --- |
| `FLUXUS_TURNSTILE_SECRET_KEY` | server | the widget's secret key |
| `VITE_FLUXUS_TURNSTILE_SITE_KEY` | Runtime build | the widget's site key |
| `FLUXUS_RUNTIME_URL` | server | the Runtime's address, which a magic link and the code sign-in address start with (`http://localhost:5173` for local work) |

- **Not configured** (the secret unset): sending a code is refused, "The
  CAPTCHA is not configured" — never let through unchecked. For local work,
  Cloudflare's documented test keys (always pass) do.
- **`FLUXUS_RUNTIME_URL` unset:** a visitor's form is refused before its code
  is sent, and a script's `services.users.signInLink()` fails. Renaming the Runtime's project changes it, as it does the Console's
  `VITE_FLUXUS_RUNTIME_URL`.
- The code emails go through Amazon SES like any other (above).

## AWS End User Messaging SMS (text messages)

`services.notify.sms` sends through AWS End User Messaging SMS in Sydney
(docs/SMS_SERVICE.md). `services/sms.ts` is the only file that names it.

- **Region `ap-southeast-2`.** For now **the sandbox**, with the user's own
  mobile verified as a destination. **Before customers**: production access,
  and the spending limit raised to fit. To confirm at setup: the price per
  Australian message; that delivery reports are given for Australian numbers.
- **SMS is parked (2026-12-25), not set up.** The code is built; nothing is
  configured on any environment.
- **The sender**: for testing, **a number** — which **must be registered**
  first: Australian carriers require every long code to be (a form in the
  console, business details passed to the carriers; pending until complete).
  Only then can the sandbox verify a destination mobile (the verification
  code is sent from that number; the AWS CLI does it if the console does
  not offer it). Before customers a **sender ID** ("Fluxus") may replace it: it
  needs an Australian registration with AWS (weeks, per region) and ACMA's
  SMS Sender ID Register — an unregistered name shows on the phone as
  "Unverified" (ACMA's current position on blocking to confirm). The code
  works with either.
- **An IAM user allowed only `sms-voice:SendTextMessage`**, separate from the
  SES one.
- **Per environment** (dev, prod): a **configuration set** with an SNS event
  destination; the SNS topic and its HTTPS subscription to `/sms/events` come
  with SMS_SERVICE Part 3.
- **Server variables** — in `packages/server/.env` for dev; on Vercel per
  environment (none set as of 2026-12-24):

| Variable | Holds |
| --- | --- |
| `FLUXUS_SMS_ACCESS_KEY_ID` | the IAM user's access key id |
| `FLUXUS_SMS_SECRET_ACCESS_KEY` | its secret |
| `FLUXUS_SMS_REGION` | `ap-southeast-2` |
| `FLUXUS_SMS_SENDER` | the number (or registered sender ID) messages are sent from |
| `FLUXUS_SMS_CONFIGURATION_SET` | this environment's configuration set (optional) |
| `FLUXUS_SMS_TOPIC_ARN` | this environment's SNS topic (Part 3) |

- **Not configured** (any of the key id, secret, region or sender unset): a
  text message's row turns `failed`, "SMS is not configured", and the message
  goes to the server log.
