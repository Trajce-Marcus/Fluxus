# A time zone per operation — spec

**Status: agreed with the user 2026-12-31, and reviewed by a separate agent the same day. Built 2026-12-31 (§8), not cold-tested.** Drafted
2026-11-23 (BLUEPRINT *Operation time zone*) for inspections Part 2's report,
and parked by the user 2026-12-13 until something needed it. **Customer booking
does** ([BOOKING](../solutions/inspections/docs/BOOKING.md) §8), so it is that
work's first step: its scripts compare days, and until 11 each morning in
Melbourne (10 in winter) the server is still on the day before. §1 was checked
against the code again 2026-12-31.

## What this changes, in one paragraph

Each operation names its time zone — `Australia/Melbourne` for every operation
there is today. Wherever the platform turns a calendar date into a moment, or
a moment into a calendar date, it uses that zone. Today it uses UTC on the
server's queries and whatever zone the computer happens to be in everywhere
else. So an expiry date of 11 October stops counting at midnight in
Melbourne instead of 10–11am, and a server that prints a date prints
Melbourne's. Scripts do not change and never name the zone: it is injected,
like the rest of the scope.

## Rulings this spec rests on

- **A named zone per operation**, not one zone for the platform (the user,
  2026-11-23): a fixed zone is wrong for a Perth firm and ignores daylight
  saving.
- **A record's own zone is later**, only if an operation working across zones
  needs it (2026-11-23).
- **Scripts are scope-blind** (DSL_SPEC §3): a script never names an
  organisation or operation, so it never names the zone either.

## 1. How dates work today

Measured in code, 2026-11-23, and again 2026-12-31, before the build.

**Stored values.** A `date` field holds `YYYY-MM-DD` — no time, no zone. A
`datetime` field holds the moment with the offset of the browser that entered
it (`2026-11-23T09:00:00+11:00`, `toOffsetIso` in `attributeWidgets.tsx`), so it is
already an exact moment. `now()` is an exact moment.

**Reading a date as a moment** happens in these places, and they disagree:

| Where | A `YYYY-MM-DD` becomes | File |
| --- | --- | --- |
| A query sent to the database (a filter in a GET, a picker's search) | midnight **UTC** — "dates and times are read in UTC" | `server/src/recordQuery.ts:252-260`; SERVER_DATA_LOADING ruling 18 |
| A query run in memory | midnight **UTC**, to match | `dsl/src/queryValues.ts:26-48` |
| Everywhere else in a script — an activity's value, `date('…')`, a stored date compared or moved (since 2026-12-31) | midnight in **the computer's own zone** | `engine/src/bridge.ts:618`; `dsl/src/evaluator.ts:1252`; `dsl/src/evaluator.ts:855-862` |

The computer's own zone is Melbourne on the user's Mac and UTC on Vercel, so
the same script can give a different answer in development than on the
server. An activity's values are read this way in three places: when it runs
(`engine/src/engine.ts:439, 644`), when they are checked
(`engine/src/validateSubmission.ts:105, 190`), and in the form in the browser
(`page-runtime/src/capture/AttributesForm.tsx:233, 314, 880, 1013`).

**Date arithmetic** (`adddays`, `addmonths`, `addyears`) is UTC calendar
arithmetic in a query (`recordQuery.ts:192-198`, `queryValues.ts:201-208`) and
the computer's own zone elsewhere (`evaluator.ts:1166-1175`). It matters across
a daylight-saving change.

**Turning a moment back into a date** — a script saving a moment into a field
(`bridge.ts:116-126`), handing one to an activity it starts (`toFormValue`,
`bridge.ts:666-683`), or the DSL Editor showing one (`wallClock`, `router.ts`) —
writes `YYYY-MM-DD` when the moment is midnight in the computer's own zone, the
full moment otherwise. **A GET that answers with a moment loses it**: it
arrives as `{}` (`toComponentValue`, `bridge.ts:71-90`). A stored date or time
is text, and arrives whole.

**What a person sees on screen** — a page column, an activity's history, a
`datetime` input — is in the browser's zone (`columnFormat.ts`,
`ActivityCard.tsx:81`, `toLocalInput` in `attributeWidgets.tsx`).

**A date in words** is written by the engine's formatter (`format.ts`, since
2026-12-16), which takes a zone. A PDF gives it UTC until this is built
(`server/src/services/pdf.ts:58`), and a page column none, so the browser's own.
A script cannot call it yet (BOOKING §8.2): a moment turned into text there
comes out as `toISOString()` — UTC (`evaluator.ts:894`).

## 2. The design

### 2.1 The operation holds its zone

The `operations` table gains a column holding an IANA zone name
(`Australia/Melbourne`, `Australia/Perth`, `UTC`). **Required** — every
operation has one, so nothing has to guess.

- **Existing operations**: the migration sets `Australia/Melbourne` on all
  seven. All are Victorian (measured 2026-11-23, the same seven 2026-12-31: demo/sdm, inspections-dev,
  lower-pelnt-primary, lower-plenty-primary, nicks-inspection-business,
  projects-dev, thomastown-primary). Migrations here are hand-written and
  apply on connect.
- **Creating an operation**: the Console's create dialog has a zone field,
  filled in with the browser's own zone
  (`Intl.DateTimeFormat().resolvedOptions().timeZone`), which the person can
  change. `operations.create` refuses a missing or unknown name.
- **Changing it later is not in this spec.** Nothing about an operation can be
  changed after creation today — there is no rename either (measured
  2026-11-23) — so changing the zone would mean building operation settings
  first. The blueprint's *Operation settings* (agreed 2026-12-14) names the zone
  as the first of them. Booking needs only a zone that is there and right, so
  the screen for changing it stays with that work. Until someone needs it, a wrong zone is corrected in the database by
  hand. (Changing it would move every stored `YYYY-MM-DD` to midnight in the
  new zone; stored moments would not move.)
- **A name is valid** when both the server's runtime and Postgres know it.
  The list offered in the Console is the runtime's
  (`Intl.supportedValuesOf('timeZone')`).

### 2.2 Every evaluation gets the zone

The host hands the zone to the evaluator with the other things it supplies
(`EvalHost`, beside `now`). Every host that runs scripts for an operation
passes the operation's zone: the server (hooks, GET activities, availability
conditions, the DSL Editor), and the browser's client (attribute show
conditions, the values typed into a form, page expressions). If the form is
missed, it reads a date in the browser's zone while the server reads it in the
operation's. The client receives the zone on connect, alongside the operation's
name (`operations.get`).

A host that passes none — a test, a script with no operation — gets **UTC**,
which is what queries do today. No evaluation reads the computer's own zone
any more.

### 2.3 What the zone decides

One rule, applied in every place §1 lists: **a calendar date is midnight in the
operation's zone, and calendar arithmetic is done in the operation's zone.**

| Where | Today | After |
| --- | --- | --- |
| A query sent to the database | `YYYY-MM-DD` → midnight UTC; a date-time without an offset → UTC; `adddays` etc. in UTC | midnight in the zone; a date-time without an offset → in the zone; `adddays` etc. in the zone (`AT TIME ZONE <zone>`) |
| A query run in memory | the same as the database, in UTC | the same as the database, in the zone |
| A field read, `date('…')` | midnight in the computer's own zone | midnight in the zone |
| `adddays` etc. outside a query | the computer's own zone | the zone |
| A moment saved into a field, handed to an activity, or shown in the DSL Editor | `YYYY-MM-DD` when midnight in the computer's zone | `YYYY-MM-DD` when midnight in the zone |
| A moment in a GET's answer | lost: `{}` | the same as when it is saved |

Ruling 18 in SERVER_DATA_LOADING changes from "read in UTC" to "read in the
operation's zone" — recorded there as a reversal.

**Effect on inspections:** `expires_on <= now()` turns true at midnight
Melbourne on the expiry date. An inspector's finish date likewise.

### 2.4 Server services get the zone

A service module the server builds for an activity run is given the
operation's zone, so a service that prints a date — the PDF service, an
email — prints it in the zone. The PDF service already takes one
(`PdfServiceDeps.timeZone`), so it only has to be handed over. How a date is
formatted as words is the formatter's, not this spec's.

`services.time` needs it too, for booking's `format` and `at` (BOOKING §8.2).
`buildTimeModule()` takes nothing today and is built in four places. Two run
scripts for an operation and pass its zone: the server's host for a call
(`server/src/host.ts`) and `workbench/src/WorkbenchContext.tsx`. Two only check
a model, where UTC will do: when one is saved (`server/src/host.ts`) and when
the Runtime opens (`runtime/src/host.ts`).

### 2.5 How the conversion is done

With the runtime's own `Intl` — in every browser and in Node, no dependency.
Finding midnight in a zone, and adding a day across a daylight-saving change,
is a few lines on top of `Intl.DateTimeFormat`, kept in one module in
`@fluxus/dsl` that the evaluator, the in-memory query and the engine all use.
`services.time`'s comment already names this as where zones would go. If it
grows past a few functions, an established library (Luxon, date-fns-tz) slots
in behind that module and nothing else changes.

On the database side, Postgres's own zone data: `(... )::timestamp AT TIME
ZONE <zone>`, the zone passed as a parameter.

## 3. What does not change

- **Screens.** Page columns, the activity history and the `datetime` input
  show the viewer's own clock, as now. Someone in Perth looking at a
  Melbourne operation sees Perth times on screen — the zone governs what the
  operation *decides* and what the server *prints*, not what a browser shows.
- **Stored values.** Nothing stored is rewritten. A `datetime` already carries
  its offset; a `date` stays `YYYY-MM-DD` and simply means midnight in the
  zone.
- **Scripts.** None changes; none can name the zone.
- **`time` fields** (`HH:MM`, no date) and `services.time.hoursBetween` — they
  have no date to place.

## 4. Changes by package

- **server** — the column and its migration; `operations.create` takes and
  checks the zone; `operations.get`
  returns it; `recordQuery.ts` uses the zone for dates and calendar
  arithmetic; every host it builds passes the zone; `wallClock` uses it;
  service modules receive it. SPEC updated.
- **dsl** — the zone on `EvalHost`; the one zone module; the evaluator's
  `date()`, date methods and in-memory query (`queryValues.ts`) use it;
  DSL_SPEC updated.
- **engine** — `coerceValue`, `serializeFieldValue`, `toFormValue` and
  `toComponentValue` (`bridge.ts`), `validateSubmission` and `buildTimeModule`
  take the zone. SPEC updated.
- **page-runtime** — the form passes it (`AttributesForm.tsx`), and so do the
  hosts a page builds for its expressions, forms and callbacks
  (`pageHost.ts:297, 326, 360`). SPEC updated.
- **workbench** — passes it to `services.time`. SPEC updated.
- **client** — holds the zone from connect and passes it to the browser
  evaluator.
- **console** — the zone in the create-operation dialog.
- **docs** — SERVER_DATA_LOADING ruling 18 reversed; GLOSSARY entry
  "operation time zone"; BLUEPRINT *Operation time zone* points here.

## 5. Not in this spec

- **A record's own zone**, for an operation across zones (BLUEPRINT, later).
- **Changing an operation's zone** after creation (§2.1).
- **Formatting dates as words** — the engine's formatter (§1).
- **Screens in the operation's zone** — §3; raised only if someone asks.
- **A script reading the zone's name.** Nothing needs it; scripts are
  scope-blind.

## 6. Agreed by the user, 2026-12-31

Claude proposed these:

1. **The column name**: `time_zone` on `operations`.
2. **The host field**: `timeZone` on `EvalHost`.
3. **Existing operations set to `Australia/Melbourne`** by the migration.
4. **The fallback for a host with no operation: UTC.**

## 7. Decided while writing — check these

Claude's calls, not discussed:

- The zone is **required**, not defaulted — no operation runs on a guess.
- The create dialog **prefills the browser's zone**.
- The zone is set at creation only; no way to change it is built (§2.1).
- **Screens keep the viewer's clock** (§3).
- `Intl`, no dependency (§2.5).

## 8. As built, 2026-12-31

As §2 to §4, with these details settled in the build:

- **The query carries the zone** (`RecordQuery.timeZone`, from the evaluator), so
  the database store is told nothing separately and cannot disagree.
- **A clock time that daylight saving skips or repeats** reads as Postgres reads
  it: a skipped one by the offset before the change, a repeated one as the second.
  A test compares the two every quarter hour around the changes in seven zones.
- **Where daylight saving skips midnight**, the day starts at its first moment.
- **`date('…')` still reads other wordings** ('1 July 2026'), now on the zone's
  clock.
- **A public app's page gets the zone too** (`publicAccess.open`), which §2.2 left
  out: a visitor's page never calls `operations.get`.
- **The database is migration `0036`**, applied to dev the same day.

**Found, and settled 2026-12-31:** `addMonths` and `addYears` past the end of a
month. Moving the record's own date inside a filter, the database gave the month's
last day (31 January plus one month was 28 February), while everywhere else the
days run over (3 March). The user ruled that the script's answer is the one, so a
filter now gives it too.
