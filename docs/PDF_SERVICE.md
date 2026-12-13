# The PDF service — spec

**Status: DRAFT 2026-12-14, revised the same day** with the cold review's
findings and the user's rulings on them. Not built. Direction: BLUEPRINT
*Documents and email* (2026-10-10). First user: inspections Part 2's report
(`solutions/inspections/docs/SPEC.md`).

## What this adds, in one paragraph

A hook calls `services.pdf.render(template, data)`. The service fills the
named template — HTML and CSS with Handlebars placeholders — with the data,
has DocRaptor turn it into a PDF, and hands the PDF back to the script, which
can only pass it on to be saved. Templates are part of the solution's model.
Photos reach the converter as short-lived links to a copy at the size the
template asks for; the server makes each size the first time it is asked for
and keeps it in storage, where it is deleted after six months unless asked for
again. Saving the PDF onto a record is not this service — that is the
server-side file save, its own spec.

## Rulings this spec rests on

From the blueprint (2026-10-10): a service called from a hook; hand-written
HTML templates with Handlebars; **DocRaptor now, Gotenberg later, the
converter hidden inside the service**; templates belong to the solution; not a
page as the template (if a second solution's authors should not write HTML,
the page builder writing into the same template store is the likely way back).

The user, 2026-12-13/14:

1. **Templates are part of the model** — `sdm_templates`, a seventh model
   table; ids with a `tpl_` prefix.
2. **Photos reach the converter as short-lived links** — DocRaptor downloads
   them from storage.
3. **Photos are resized on request, and the sizes kept as a cache** (the
   user's design, from an image cache he built before). A size is made the
   first time it is asked for, from a short fixed list of widths, and kept in
   storage; sizes are deleted after six months and simply made again if
   asked for. This replaced a print copy made at upload (`print_key`), which
   gave one fixed size and nothing for photos uploaded before it. Prince
   embeds a JPEG as it receives it and has no setting that reduces its
   pixels (Prince forum and docs, older versions, to confirm), so full-size
   photos would make a report of 100 MB and more.
4. **`services.pdf.render(template, data)`**, returning the PDF.
5. **Dates and amounts formatted in the template with the page columns'
   codes**; the currency named by the template (`{{format amount "C2"
   "AUD"}}`); month names in English for now.
6. **A PDF left behind by a failed activity run is accepted**, and an earlier
   report replaced by a new one stays in storage (the history links to it; it
   is what the customer was sent). **A cleanup of stored files nothing points
   to is to be built later.**
7. **A failed activity run says so plainly** — for every activity, not only
   this one (*§6*). The history entry of the attempt stays.
8. **The PDF is protected inside scripts** (*§2.3*).
9. **Templates load only when `render` runs**, not with the model.
10. **The header and footer on every page use Prince's paged-media CSS**,
    rewritten if Gotenberg replaces DocRaptor.
11. **The Console section is "Document templates"** — "template" alone
    already names the page builder's templates folder.
12. **Real documents in production only**, told by Vercel's own
    `VERCEL_ENV=production`; test documents everywhere else.

## 1. Templates in the model

### 1.1 Storage

`sdm_templates`, shaped like `sdm_functions` (`server/src/db/schema.ts:362`):
solution id, template id, the definition as JSON, created/updated at and by.
One row per template; saved one at a time, like every model entity since
2026-10-10.

| Field | Notes |
| --- | --- |
| `id` | `tpl_…`, unique in the solution; what a hook names |
| `name` | for people |
| `description` | optional |
| `body` | HTML and CSS with Handlebars placeholders — one document, styles in a `<style>` element |

**Templates are not loaded with the model.** The model is loaded whole for
every request (`getSolutionModel`, `server/src/host.ts:99-122` — a known cost,
BLUEPRINT *Loading the whole model*), and only `render` needs a template. So
`getSolutionModel` leaves templates out, and `render` reads the one template
it is asked for. They sit on `SolutionModel`, never on the browser's
projection (`server/src/projection.ts:318-325` already keeps
`SolutionModel`-only parts server-side).

**Checked on save, on the server**: the body compiles as Handlebars with
`knownHelpersOnly`, so a helper the service does not have is refused. The
check lives in the server's model validation (`validateModelGraph`,
`server/src/host.ts:634`), not the engine's `validateModel` — the engine goes
to every browser, and Handlebars must not. The `pdf` module owns its helper
names.

**Two consequences to accept**, not visible from the code:

- Templates are part of a published version (the version stores the whole
  model, `schema.ts:403-415`), so **rolling the model back to a version saved
  before templates existed deletes every template** (`putModel`'s
  `removeExcept`, `host.ts:724-726`).
- Operations run on the draft model (`host.ts:150`), so **a saved template is
  live in every operation at once**; publishing is history only — as for
  every other model entity.

### 1.2 Editing — the Console

A **Document templates** section in the Console's model group: a list on the
left; the selected template's id, name, description and body (a code editor,
as the DSL Editor has) on the right; Save and Delete. It is the first model
editor with a code body and its own save (the model group's other editors
save through `saveEntities`); nothing comparable exists to copy — there is no
Functions editor. No preview in this spec.

Claude writes the first template — the Pre-Purchase Inspection report — once
this is built.

## 2. `services.pdf.render(template, data)`

### 2.1 Where and what kind

The server's hosts only, registered with the other server modules
(`server/src/host.ts:152`, `:667`). It needs the solution id (to read a
template), the file store (for photo links) and, later, the operation's time
zone — so these are passed into the host where it is built; the file store
lives on the request today (`router.ts:1058`) and is passed at the four places
a host is loaded (`router.ts:859, 1236, 1394, 1496`).

**Kind: `effect`** — it costs money, so it cannot run in a condition or a
before hook. **Called and waited for in an after hook, never queued** (*§2.3*).
The validator's "prefer `queue`" warning on a waiting effect call
(`dsl/src/validator.ts:315`) is expected there and left as it is.

### 2.2 Arguments and steps

- `template` — a `tpl_` id in the solution. Unknown → fails: "No template
  '<id>'". The hook picks it (inspections: by job type).
- `data` — an object of values built by the hook with ordinary queries and
  `select`: text, numbers, true/false, dates (as stored text — ISO with offset,
  `YYYY-MM-DD`), lists and objects of them, and photo descriptors.
  - **A whole record is refused** — select what the template needs.
  - **A reference** (an `FkPointer`, which an object literal does not
    unwrap — `dsl/src/evaluator.ts:612-618`) is refused too, with a message to
    select the field.
  - **A photo is an object with a `thumb_key`** — every photo has one, no
    file does, so a file in the data (an earlier report) is never mistaken for
    a photo.

In order: read the template; for every photo in `data` at every width the
template asks for, get a link to that size (§4 — all before filling, since it
waits and Handlebars does not); fill the template; send the HTML to DocRaptor
and wait; return the PDF, or fail.

**Fails** — and so fails the hook — when: the template is unknown; the service
or file store is not configured (`server/src/services/blob.ts:8-10`);
DocRaptor refuses or times out; **any photo cannot be made or downloaded**
(§4.4).

### 2.3 The PDF inside a script

`render` returns the PDF as a **PDF value**: a value of its own kind that a
script can hold in a variable and pass to the server-side file save, and
nothing else. The evaluator refuses to store it in a field or attribute,
compare it, join it into text or serialise it — so a mistake can never write
megabytes into a record and, through it, into history, which is never edited.
Today nothing would stop that: the evaluator returns whatever a service
returns (`evaluator.ts:1143-1151`) and `serializeFieldValue` walks any object
(`engine/src/bridge.ts:115-129`).

**`queue services.pdf.render(…)` is refused** at save: a queued call runs
after the activity run, where nothing can use its result, and DocRaptor would
still charge for it. (Today it passes, `validator.ts:309`.)

## 3. Template helpers

Handlebars as it comes (`{{value}}`, `{{#each}}`, `{{#if}}`), plus:

| Helper | Does |
| --- | --- |
| `format value "pattern"` / `format value "pattern" "currency"` | a date, time or number formatted with the page columns' codes (`dd/MM/yyyy`, `d MMMM yyyy`, `h:mm a`, `C2`, `N0`, `P1`…). A currency code (`"AUD"`) gives `C` its symbol. Dates in the operation's time zone. Blank in, blank out. |
| `photo descriptor width` | the short-lived link to that photo at that width — `<img src="{{photo this 1200}}">`. The width must be one of the list in §4.1, or the template is refused at save. |

**`format` is the page columns' formatter, moved where both can use it** —
from `page-runtime/src/components/columnFormat.ts` to `@fluxus/engine`
(already a dependency of both). What changes as it moves:

- **Date parts are read with `Intl.DateTimeFormat` in a given zone**, not
  `getHours()` and friends, which only answer in the machine's own zone. Page
  columns pass the browser's zone and behave as now.
- **A `time` value (`HH:MM`) is laid out from its text**, never through a
  `Date` — today it is built as a local `Date` (`drawTime`), which a zone would
  shift.
- **The value's kind is read from its text** — ISO date-time, `YYYY-MM-DD`,
  `HH:MM`, number — because a template has no column type to go on.
- **The language is fixed: English (`en-AU`)**, not the machine's — on the
  server today it would be US order.

**Until the operation time zone is built** (OPERATION_TIME_ZONE, parked) the
service formats in UTC. **No real report goes out before it is built.**

**Every-page header and footer** — the firm's logo and name at the top, "Page
X of Y" at the foot — are written with Prince's paged-media CSS (`@page`
margin boxes, running elements, page counters) in the template's `body`. This
is Prince-only; Gotenberg takes a separate header and footer instead, so the
swap rewrites that part of each template (BLUEPRINT notes the exception to
"plain HTML and CSS").

## 4. Photos

### 4.1 Sizes made on request

A photo at a given width is asked for by `render` (and later, if wanted, by
pages). The widths are a **fixed list: 320, 800, 1200, 2000** pixels on the
long edge — so storage holds a few copies of a photo at most, never one per
pixel width.

1. The server looks in storage for that size, kept apart from the photos
   themselves under `sizes/`: `sizes/<photo's storage key>/w<width>.jpg`.
2. **Not there**: the server downloads the original from storage, makes the
   size (`sharp`, JPEG, white background — a transparent logo would otherwise
   print on black), and saves it at that path.
3. It returns a short-lived link to the size.

Asking storage whether a size exists is one small request per photo; storage
is asked, not the uploads ledger, because sizes are deleted by storage itself
(§4.2). Two requests making the same size at once both write the same file —
harmless.

**The resizing sits behind one function**, as the converter does. If making
sizes on our server proves too slow, Cloudflare's image service can take it
over — a Worker beside the bucket, reading private photos through a binding;
it needs a paid Images subscription and our own access check (checked
2026-12-14, Cloudflare's docs) — and nothing outside that function changes.

**The first report with new photos is slower** — each size is made once. Every
later report reuses them.

### 4.2 Sizes are deleted after six months

An R2 rule deletes everything under `sizes/` six months after it was made. A
size still in use is simply made again the next time it is asked for. No
tracking, no cleanup code of ours, and storage for sizes cannot grow without
bound. Originals and thumbnails are never touched by it. (That R2's rules go
by an object's age and a path prefix is **to confirm** before the build.)

**Sizes are not counted toward the 8 GB storage limit** (Claude's call): the
limit guards uploads (`blob.ts:15-21`), and sizes delete themselves.

### 4.3 The upload rule, restated

"Bytes never transit our server" (ATTRIBUTE_TYPES_FILES_SCALARS §6, 2026-07-18)
was written about **uploads** — a Vercel function accepts a request of about
4.5 MB, and photos are larger. It becomes: **uploads never pass through our
server; the server may read a photo from storage to make a size of it.** The
email attachment (BLUEPRINT) is the other exception.

### 4.4 Links for the converter

The link to each size is a presigned GET valid **15 minutes** — the file
store's 5 (`blob.ts:26`) is short for a report with many photos;
`presignGet` gains a lifetime argument. DocRaptor's servers download the
sizes from storage while converting; our server sends only the HTML.

**A photo that does not download must fail the conversion**, not leave a gap
in a report a customer pays for. Whether DocRaptor can be told to fail on a
missing image is **to confirm**; if it cannot, the service checks each link
answers before sending.

## 5. The converter — DocRaptor

- Called from the server over HTTPS with `FLUXUS_DOCRAPTOR_API_KEY` (set in
  `packages/server/.env` for dev). Not set → "not configured".
- **Test documents unless `VERCEL_ENV` is `production`** — DocRaptor's free
  watermarked test documents (to confirm). `VERCEL_ENV` is set by Vercel
  itself; nothing new is named.
- **Hidden inside the service.** Nothing outside the module names DocRaptor.
- **What goes to DocRaptor:** the filled HTML — customer details included —
  and, by download, the photo sizes. Accepted while DocRaptor is in place.
- **To confirm before the build:** how long DocRaptor keeps documents and
  fetched images, and whether that can be turned off; its time limit for a
  document; free test documents; failing on a missing image; that Prince
  does not reduce image pixels in the current version.

## 6. Time and failure

**The activity run's transaction stays open while DocRaptor works** — the call
is waited for inside the after hook. A report with 30 photos may take some
seconds, more when its sizes are made for the first time. The server's
function time limit on Vercel is **to confirm** against the worst case.

**When `render` fails, the activity run does not disappear.** A failing after
hook undoes only the hook's own changes; the activity's entry in the history
stays (`engine/src/engine.ts:604-650`, `server/src/router.ts:1333-1342`). For
Finalise Report: the job stays Inspected (its status is set by the hook), no
PDF is saved, and the history shows the attempt. The person runs Finalise
again.

**The message changes, for every activity** (the user, 2026-12-14). Today:
"After hook failed — the activity was recorded but no changes were applied:
…" (`engine.ts:56`). It becomes: "<Activity name> could not be completed: …
Nothing was changed." The engine's SPEC and DSL_SPEC §6 are updated with it.

**A PDF saved before a later failure** stays in storage, pointed at by
nothing; the uploads ledger shows it as never committed
(ATTRIBUTE_TYPES_FILES_SCALARS §8). Writing that ledger row so the rollback
does not erase it is the server-side file save's to work out — tests run on
PGlite, which serves one transaction at a time (`server/docs/SPEC.md:89-91`).

## 7. Changes by package

- **server** — `sdm_templates` and its migration; model save, publish and
  validation carry templates, `getSolutionModel` leaves them out; router and
  client calls to save and delete one; `services.pdf` (Handlebars, DocRaptor,
  photo links); making sizes (`sharp`); `presignGet` with a lifetime; the
  file store passed into hosts. SPEC updated.
- **dsl** — the PDF value (refused in fields, attributes, comparison, text,
  serialisation); `queue render` refused. DSL_SPEC updated.
- **engine** — the template entity in `SolutionModel`; the shared formatter;
  the after-hook failure message. SPEC updated.
- **page-runtime** — columns use the moved formatter.
- **console** — the Document templates section.
- **dependencies** — `handlebars` and `sharp` (both long-established).
- **storage** — the R2 rule deleting `sizes/` after six months.
- **docs** — BLUEPRINT *Documents and email*; ATTRIBUTE_TYPES_FILES_SCALARS:
  §6's rule restated (§4.3), §12's "local offset is the report-facing truth"
  retired (dates print in the operation's zone); GLOSSARY "document template",
  "photo size"; inspections SPEC's Finalise failure wording.

## 8. Names — approved

By the user, 2026-12-14: `services.pdf.render`, `sdm_templates`, `tpl_` ids,
the `format` and `photo` helpers, `FLUXUS_DOCRAPTOR_API_KEY`, "Document
templates". The storage path `sizes/<storage key>/w<width>.jpg` follows the
existing `thumb.jpg` naming.

## 9. Decided while writing — check these

Claude's calls, not discussed:

- `render` is an `effect`; the "prefer `queue`" warning on a waiting call stays.
- A whole record or a reference in the data is refused; a missing value prints
  blank; an unknown helper or width is refused at save.
- One template is one HTML document with its CSS inside it.
- Widths 320, 800, 1200, 2000; links valid 15 minutes.
- Sizes are not counted toward the 8 GB limit.
- No real report before the time zone is built; until then dates format in
  UTC.

## Not in this spec

- **Saving the PDF onto a record** — the server-side file save spec.
- **Emailing it** — the email spec.
- **A cleanup of stored files nothing points to — to be built later.**
- **Operation settings** — a maximum photo size among them; `max_size_mb` per
  photo field stays as it is (BLUEPRINT).
- **Loading only the parts of the model a request needs** — BLUEPRINT, after
  the Part 2 build.
- **Pages showing photo sizes** — they could; not part of this.
- **A preview** of a template in the Console.
- **Gotenberg**, and **Cloudflare resizing**.
- **Partials or shared styles** between templates.
