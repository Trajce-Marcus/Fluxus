# The PDF service — spec

**Status: DRAFT 2026-12-14.** Not reviewed, not built. Direction:
BLUEPRINT *Documents and email* (2026-10-10). First user: inspections Part 2's
report (`solutions/inspections/docs/SPEC.md`). Settled with the user in
discussion 2026-12-13/14 (*Rulings*).

## What this adds, in one paragraph

A hook calls `services.pdf.render(template, data)`. The service fills the
named template — HTML and CSS with Handlebars placeholders — with the data,
has DocRaptor turn it into a PDF, and hands the PDF back to the script.
Templates are part of the solution's model, stored and edited like named
functions. Photos reach the converter as short-lived links to a print-sized
copy made at upload, so the PDF stays small enough to email. Saving the PDF
onto a record is not this service — that is the server-side file save, its
own spec.

## Rulings this spec rests on

From the blueprint (2026-10-10): a service called from a hook; hand-written
HTML templates with Handlebars; **DocRaptor now, Gotenberg later, the
converter hidden inside the service**; templates belong to the solution; not a
page as the template (revisit if a second solution's authors should not write
HTML — the page builder writing into the same template store is the likely
way back).

The user, 2026-12-13/14:

1. **Templates are part of the model** — a seventh model table beside
   attributes, activities, workflows, record types, functions and roles.
2. **Photos reach the converter as short-lived links**, not embedded — the
   converter downloads them from storage; their bytes never pass through our
   server.
3. **A print-sized copy of every photo is made at upload**, in the browser
   beside the thumbnail, and the report uses it. Prince embeds a JPEG as it
   receives it and has no setting that reduces its pixels (found 2026-12-14,
   Prince forum and docs — older versions, to confirm), so full-size photos
   would make a report of 100 MB and more.
4. **The name: `services.pdf.render(template, data)`**, returning the PDF.
5. **Dates and amounts are formatted in the template with the page columns'
   format codes** — `{{format inspected_at "d MMMM yyyy, h:mm a"}}`,
   `{{format amount "C2"}}` — dates in the operation's time zone.
6. **A PDF left behind by a failed activity run is accepted.** The person
   reruns; the stray file is cleaned up later. An earlier report replaced by
   a new one stays in storage on purpose: the history links to it, and it is
   what the customer was sent. **The cleanup is to be built later** (*Not in
   this spec*).

## 1. Templates in the model

### 1.1 Storage

A new table beside the six model tables, shaped like `sdm_functions`
(`server/src/db/schema.ts:362`): solution id, template id, the definition as
JSON, created/updated at and by. One row per template; saved one at a time,
like every other model entity since 2026-10-10.

A template's definition:

| Field | Notes |
| --- | --- |
| `id` | unique in the solution; what a hook names |
| `name` | for people |
| `description` | optional |
| `body` | HTML and CSS with Handlebars placeholders — one document, styles inline in a `<style>` element |

**Checked on save** (`validateModel`): the body compiles as Handlebars, and
every helper it uses is one the service has (§3). A template that does not
compile is refused, so a hook never meets one at run time.

Templates travel with the solution's model wherever the model goes —
the same save, version and publish path as functions. (Whether
`sdm_model_versions` snapshots need anything for a new entity is for the
cold review to check.)

### 1.2 Editing — the Console

A **Templates** section in the Console's model group, beside Functions: a list
on the left, the selected template's id, name, description and body (a code
editor, as the DSL Editor has) on the right, Save. No preview in this spec
(*Not in this spec*).

Templates are written by hand — Claude writes the first, the Pre-Purchase
Inspection report, once this is built.

## 2. `services.pdf.render(template, data)`

**Where:** the server's hosts only — registered with the other server
modules (`server/src/host.ts:152`, `:667`). A browser host has no `pdf`
module, so a script calling it there fails as any unknown service does.

**Kind: `effect`.** It costs money on every call and must not run in a
condition or a before hook. It is meant to be **called and waited for in an
after hook, never queued** — inspections' Finalise Report depends on that, so
a failed conversion fails the activity run and rolls it back. The validator's
warning for a waiting effect call ("prefer `queue`", `dsl/src/validator.ts:315`)
is expected there and left as it is.

**Arguments:**

- `template` — a template id in the solution. Unknown → the call fails:
  "No template '<id>'". The hook picks it (inspections: by job type); a hook
  cannot look templates up itself (DSL_SPEC §3 — `model` exists only in the
  DSL Editor).
- `data` — an object of plain values: text, numbers, true/false, dates, lists
  and objects of them, and photo descriptors. Built by the hook with ordinary
  queries and `select`. A record handed in whole is refused — select what the
  template needs.

**What it does, in order:**

1. Finds the template in the solution's model.
2. Walks `data` for photo descriptors and gets a short-lived link for each
   (§4) — all before filling, since getting a link waits and Handlebars does
   not.
3. Fills the template (Handlebars, strict about missing helpers; a missing
   *value* prints blank).
4. Sends the HTML to DocRaptor and waits for the PDF.
5. Returns the PDF — an opaque value a script can only pass on, to the
   server-side file save (its spec decides how it is received) — or fails.

**Fails** — and so fails the hook — when: the template is unknown; the
service is not configured (as the file store answers today,
`server/src/services/blob.ts:8-10`); DocRaptor refuses or times out; **any
photo cannot be downloaded** (§4.2).

## 3. Template helpers

Handlebars as it comes (`{{value}}`, `{{#each}}`, `{{#if}}`), plus:

| Helper | Does |
| --- | --- |
| `format value "pattern"` | a date or number formatted with the page columns' codes (`dd/MM/yyyy`, `d MMMM yyyy`, `h:mm a`, `C2`, `N0`, `P1`…). Dates in the operation's time zone. Blank in, blank out. |
| `photo descriptor` | the short-lived link to that photo's print copy — `<img src="{{photo this}}">` |

**`format` is the page columns' formatter, moved where both can use it.**
Today it lives in `page-runtime/src/components/columnFormat.ts` and reads a
date's parts with `getHours()` and friends — the browser's own zone. It moves
to `@fluxus/engine` (core; both page-runtime and the server already depend on
it), and reads a date's parts with `Intl.DateTimeFormat` in a given zone.
Page columns keep their behaviour: they pass the browser's zone.

**Until the operation time zone is built** (OPERATION_TIME_ZONE, parked) the
service formats in UTC. **No real report goes out before it is built.**

## 4. Photos

### 4.1 The print copy, made at upload

In the browser, beside the 320px thumbnail it already makes
(`client/src/upload.ts:179-190`), the upload makes a **print copy**: a JPEG,
1200px on the long edge (≈ 180 dpi at half an A4 page; roughly 200–300 KB —
estimates, to be measured). It is uploaded as a third object in the photo's
folder, beside the original and the thumbnail.

- **Server:** the upload presign hands out a third URL for it
  (`server/src/router.ts:1103-1108`, as the thumbnail's), ledgered like the
  thumbnail.
- **The descriptor gains `print_key`**, beside `thumb_key`.
- **Photos uploaded before this** have no print copy: the report uses the
  original. Today that is test data only.
- Screens are unchanged — thumbnail and original as now.

### 4.2 Links for the converter

For each photo descriptor in `data`, the service gets a presigned GET for
`print_key`, or `storage_key` when there is none, valid **15 minutes** — the
file store's 5 (`blob.ts:25`) is short for a report with many photos. The
`photo` helper prints it. DocRaptor's servers download the photos from
storage while converting; our server sends only the HTML.

**A photo that does not download must fail the conversion**, not leave a gap
in a report a customer pays for. Whether DocRaptor can be told to fail on a
missing image is **to confirm** before the build; if it cannot, the service
checks each link answers before sending.

## 5. The converter — DocRaptor

- Called from the server over HTTPS with an API key from the environment
  (proposed name in §8). Not set → the service answers "not configured".
- **Test documents in development** — DocRaptor offers free watermarked test
  documents (to confirm); anything but production uses them.
- **Hidden inside the service.** Nothing outside the module names DocRaptor;
  Gotenberg later replaces one function.
- **What goes to DocRaptor:** the filled HTML — customer details included —
  and, by download, the photos. Accepted while DocRaptor is in place
  (blueprint).
- **To confirm before the build:** how long DocRaptor keeps documents and
  fetched images, and whether keeping can be turned off (we keep the PDF
  ourselves); its time limit for a document; and that Prince does not reduce
  image pixels in the current version (*Rulings* 3).

## 6. Time and failure

**The activity run's transaction stays open while DocRaptor works**, since
the call is waited for inside the after hook. A report with 30 photos may
take some seconds. Accepted for one report at a time; the server's function
time limit on Vercel is **to confirm** against DocRaptor's worst case.

**A failure after the PDF is made** — the PDF saved, then something later in
the activity run fails — rolls the record changes back but not the file in
storage. The file stays, pointed at by nothing, and the uploads ledger shows
it as never committed (ATTRIBUTE_TYPES_FILES_SCALARS §8: "orphans are rows
still `pending` after N days"). For that, its ledger row must be written
outside the activity run's transaction — the server-side file save's spec.
The person runs Finalise again.

## 7. Changes by package

- **server** — the template table and its migration; model save/load carries
  templates; `services.pdf` (Handlebars, DocRaptor, photo links); the third
  upload URL; a presigned GET with a 15-minute life. SPEC updated.
- **engine** — the template entity in the model types and `validateModel`
  (compiles, known helpers); the shared formatter, zone-aware. SPEC updated.
- **page-runtime** — columns use the moved formatter.
- **client** — the print copy at upload; `print_key` on the descriptor.
- **console** — the Templates section.
- **dependency** — `handlebars` (mature and widely used; established
  dependencies are preferred).
- **docs** — BLUEPRINT *Documents and email* points here, "where a solution
  stores its templates" and "how the converter reaches photos" closed;
  GLOSSARY "template", "print copy"; ATTRIBUTE_TYPES_FILES_SCALARS gains the
  print copy.

## 8. Names — approved

Approved by the user 2026-12-14, with `services.pdf.render`, `print_key` and
templates as a model table agreed earlier. The DocRaptor key is set in
`packages/server/.env` (dev).

1. **The table name: `sdm_templates`**, like the other six.
2. **Template ids: a `tpl_` prefix** (`tpl_pre_purchase_report`), like
   `rt_`, `wf_`, `act_`.
3. **The helper names: `format` and `photo`.**
4. **The environment variable: `FLUXUS_DOCRAPTOR_API_KEY`**, like
   `FLUXUS_R2_*`.

## 9. Decided while writing — check these

Claude's calls, not discussed:

- `render` is an `effect`, so it cannot run in a condition or a before hook;
  the "prefer `queue`" warning on a waiting call is left standing.
- A record handed to `render` whole is refused.
- A missing value prints blank; a missing helper is an error at save.
- One template is one HTML document with its CSS inside it — no shared
  stylesheets or partials between templates yet.
- Print copy at 1200px, links valid 15 minutes.
- No real report before the time zone is built; until then dates format in
  UTC.

## Not in this spec

- **Saving the PDF onto a record** — the server-side file save spec.
- **Emailing it** — the email spec.
- **The cleanup of stored files nothing points to — to be built later**
  (the user, 2026-12-14). Until then they count against the 8 GB storage
  limit; at ~10 MB each and rare, not a concern for a long time.
- **A preview** of a template in the Console with sample data.
- **Gotenberg** — where it is hosted, and the swap.
- **A page as the template** (blueprint, *Considered and not chosen*).
- **Partials or shared styles** between templates.
