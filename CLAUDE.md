# Fluxus — Working Conventions

## What this repo is

A model-first platform monorepo in three tiers (restructured 2026-08-01):

- **Apps** — `@fluxus/console` (the design plane: author the SDM, build pages, host the workbench, administer operations/roles/publishing), `@fluxus/runtime` (the runtime plane: what end users sign into — their operation's menu and published pages) and `@fluxus/platform` (the platform plane: **ours**, above every org — registers orgs and their owners; usage and billing later). **Apps never import apps.**
- **Libraries** — `@fluxus/workbench` (the out-of-the-box record UI every SDM gets for free; the Console mounts it) and `@fluxus/page-runtime` (the run-a-page cluster both apps embed).
- **Core** — `@fluxus/engine` (the shared activity engine every host drives), `@fluxus/dsl` (the scripting language), `@fluxus/server` (activities as the API surface; Postgres), `@fluxus/client` (the apps' snapshot/run door to the server).

`solutions/` is **not** part of the platform — it holds design notes for
solutions built *on* Fluxus (their models are authored in the Console and live
in the database, never in this repo). Provisional home; may move.

Read [docs/BLUEPRINT.md](docs/BLUEPRINT.md) for the platform at a glance (built vs direction), [docs/VISION.md](docs/VISION.md) for why, [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the parts connect, [docs/GLOSSARY.md](docs/GLOSSARY.md) for canonical terminology, [docs/ROADMAP.md](docs/ROADMAP.md) for what's built and what's next. [docs/archive/](docs/archive/) holds specs of finished work — history, not current truth.

UI packages export css **as a string** — no stylesheet imports, because the Console mounts its shell in a shadow root a document-level stylesheet never reaches.

## Design discussions start at the blueprint (binding)

Before any design discussion — a new mechanism, a direction, a ruling, anything
beyond ordinary implementation — **read [docs/BLUEPRINT.md](docs/BLUEPRINT.md) first**.
It is the authoritative statement of what the platform is and where it is going,
and half of it is *Direction*: decisions already taken that a fresh session will
otherwise re-litigate or silently contradict. Check the proposal against it,
and say plainly when the two disagree.

**The blueprint holds platform decisions only** (ruled 2027-01-01). How a solution
works, and where it is going, is never written there: it lives in that solution's own
docs, `solutions/<name>/docs/` (its SPEC.md is its blueprint), and a design discussion
about a solution starts there. A solution may be named in the blueprint in a line, as
an example or as the reason for a platform feature. Read the blueprint as well when
the solution's design asks something of the platform.

When a discussion settles something that changes the platform's direction, the
blueprint is updated in the same session — including reversals, which are
recorded as reversals (what was dropped, and why) rather than quietly deleted.

## Docs-with-code rule (binding)

- A package's `docs/SPEC.md` is the living truth, **together with its pending file if it has one** (next section) — a new session must be able to read them and know the current design.
- Completing a build phase produces a summary in the package's `docs/phases/`. Phase summaries are point-in-time snapshots: **append-only, never edited** after the phase closes.
- Cross-package changes update the relevant root doc (ARCHITECTURE / ROADMAP / GLOSSARY), and new recurring terms get a GLOSSARY entry, when the docs are finalized.
- Docs about one package live in that package; docs spanning packages live in root `docs/`. Never both.

## Docs while iterating (binding)

Agreed 2027-01-01; replaces updating the SPEC in the same commit. A new build still starts from a spec. When changing something already built, don't update specs or docs until the user says "finalize the docs".

- **At the start of a session**, look for `*.pending.md` files in the repo. If any relate to the work, raise them in the first reply, before starting: name each one, say in a line what is waiting, and ask whether to finalize now or carry on with it pending. The last session may have been closed by accident, so check the log against the actual code and say what is unfinished or not logged.
- Log each change and its reason in `<spec-name>.pending.md` beside the spec (no spec: name it after the doc or feature), **as the change is made**, not at the end. Commit it with the code.
- It shows where things stand now: amend or remove reversed entries, keeping "not X, because Y" where it matters.
- Whoever reads a spec reads its pending file too, cold reviewers and testers included.
- If a change alters another spec's behaviour, ask first. Log it in both, each naming the other. A name or wording only: log it and say so.
- Tell the user at once if a change affects platform tables, the API, the scope or CLAUDE.md, to decide whether that doc is updated immediately. Blueprint decisions are still recorded in the same session.
- "Finalize the docs": list the specs if there are several and confirm which, update them from the log and the actual code, then delete the log.
- Remind once, in one line, when a piece of work looks finished. When the user ends the session, list what is pending and ask. If it stays pending, complete the log first, with open questions and unfinished work.

## Package skeleton (every package follows this)

```
packages/<name>/
  README.md          — what it is, current status, how to run (½ page, links to docs/)
  docs/
    SPEC.md          — living spec: current design truth
    phases/          — append-only per-phase build summaries
    *                — reference material (schemas, sample configs)
  src/
```

## Naming

- Packages are named by **role**, not phase — never suffix with "poc"; phase status belongs in the README.
- npm scope `@fluxus/*`; localStorage keys prefixed `fluxus:<package>:`.
- SDM entities: record types / workflows plural (`rt_assets`, `wf_assets`, "Assets"); activity IDs `act_<verb>_<plural>`; activity display names singular. Collections are plural; actions act on one instance.
- Platform-owned ids start with **`sys_`** (ruled 2026-12-28): `sys_<kind>_<name>`, e.g. `sys_role_public`. A solution may never use an id starting `sys_`. `rt_sys_apps` / `wf_sys_apps` predate the rule — renaming them (`sys_rt_apps`, `sys_wf_apps`; a migration for stored records) is pending.

## Domain rules that look like bugs but aren't

- Records are never edited directly — all mutation flows through activities. Do not add direct write paths to custom fields; fields like `status` change only through an activity — its record map or its hooks.
- Activity attribute → custom field mapping is exact-key only; unmatched captured attributes are **intentionally** dropped.
- DSL scripts are scope-blind: they must never name an organisation/operation/project — scope is injected via the four roots (`ctx`, `attrs`, `records`, `services`).

## Module authoring

See [docs/conventions.md](docs/conventions.md) for tree-shaking and module rules.
