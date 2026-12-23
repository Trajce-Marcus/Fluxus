# The PDF service — spec

**Status: DRAFT 2026-12-14, revised the same day** with the cold review's
findings and the user's rulings on them. **§4 (photo sizes) BUILT 2026-12-16**
(62e2215 — server code with tests, no caller yet; sharp proven on a Vercel
preview; the `sizes/` R2 rule set on both buckets — server SPEC *Photo sizes*,
DEPLOYMENT.md). **§5 checked 2026-12-16. §1 storage, §2 `render`, §3
helpers and the formatter's move, §1.2 the Console's Document templates
section, §6's message BUILT 2026-12-16** (packages' SPECs: server *Document
templates* and *`pdf`*, engine *Formatting values*, DSL_SPEC §7a, console
*Document templates*). Not yet: the first real template (Claude writes it with
inspections Part 2), and a real report — the time zone first. Direction: BLUEPRINT
*Documents and email* (2026-10-10). First user: inspections Part 2's report
(`solutions/inspections/docs/SPEC.md`).

## What this adds, in one paragraph

A hook calls `services.pdf.render(template, data)`. The service fills the
named template — HTML and CSS with Handlebars placeholders — with the data,
has DocRaptor turn it into a PDF, and hands the PDF back to the script, which
can only pass it on to be saved. Templates are part of the solution's model.
Photos reach the converter as short-lived links to a copy at the size the
template asks for; the server makes each size the first time it is asked for
and keeps it in storage, where it is deleted six months after it was made —
and made again if it is asked for after that. Saving the PDF onto a record is not this service — that is the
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
   storage; sizes are deleted six months after they were made and simply made
   again if asked for. **Built first, on its own, as server code with tests —
   no web address of its own yet**; `render` is its first caller (the user,
   2026-12-14, after the section's own cold review). This replaced a print copy made at upload (`print_key`), which
   gave one fixed size and nothing for photos uploaded before it. Prince
   embeds a JPEG as it receives it and has no setting that reduces its
   pixels (confirmed with a DocRaptor test document 2026-12-16, §5), so
   full-size photos would make a report of 100 MB and more.
4. **`services.pdf.render(template, data)`**, returning the PDF.
5. **Dates and amounts formatted in the template with the page columns'
   codes**; the currency named by the template (`{{format amount "C2"
   "AUD"}}`); month names in English for now.
6. **A PDF left behind by a failed activity run is accepted**, and an earlier
   report replaced by a new one stays in storage (the history links to it; it
   is what the customer was sent). **A cleanup of stored files nothing points
   to is to be built later.**
7. **A failed activity run says so plainly** — for every activity, not only
   this one (*§6*). ~~The history entry of the attempt stays.~~ *Reversed
   2026-12-21*: nothing of a failed run is kept (FILES_AND_AUTOMATION_ENTRIES 4.1).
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

In order: read the template; **fill it once with a `photo` helper that only
notes each photo and width it is asked for** — so only sizes the report will
print are made, not every photo at every width the template mentions; get a
link to each of those sizes (§4 — before the real fill, since it waits and
Handlebars does not); fill the template for real; send the HTML to DocRaptor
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
| `photo descriptor width` | the short-lived link to that photo at that width — `<img src="{{photo this 1200}}">`. The width is written as a number, one of 320, 800, 1200, 2000 (§4.1), or the template is refused at save. A missing photo prints blank; a file that is not a photo (no `thumb_key`) fails the render. |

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

A photo at a given width is asked for by `render` — its only caller for now.
**"Width" means the long edge**: a portrait photo at 800 is 800 tall. The
widths are a **fixed list: 320, 800, 1200, 2000** — so storage holds a few
copies of a photo at most, never one per pixel width. **320 is the photo's
existing thumbnail** (`thumb_key`, made at upload, `client/src/upload.ts:181`);
nothing is made for it.

For each photo, with all the widths the template asks for:

1. **Ask storage whether each size exists** —
   `sizes/<photo's storage key>/w<width>.jpg`, apart from the photos
   themselves, e.g. `sizes/2026/12/<uuid>/IMG_1.jpg/w800.jpg`. The checks for
   all photos run together. Storage is asked, not `attachments`, because
   storage deletes sizes itself (§4.2).
2. **For the sizes not there**: read the original's size first and **refuse
   one over 20 MB** (`PLATFORM_MAX_BYTES`) — an upload link is signed for the
   file's type, not its length (`server/src/services/blob.ts:100-105`), so a
   larger object can exist. Download the original **once**, for all the widths
   it needs. With `sharp`: **apply the photo's rotation first** (phones store
   it as a flag, which `sharp` ignores unless told — an upright photo would
   print sideways), cap the pixel count, **never enlarge** (an original
   smaller than the width is kept at its own size), white background (a
   transparent logo would otherwise print on black), JPEG. Save each size at
   its path.
3. Return a short-lived link to each size.

**At most 4 photos are resized at once.** A first report with 30 new photos —
about 90–180 MB of originals — may take roughly 10–25 seconds to resize
(estimate, not measured), on top of DocRaptor's time, while the activity run's
transaction is open (§6). Every later report only asks whether the sizes exist.

Two requests making the same size at once both write the same file —
harmless.

**HEIC photos are refused at upload** (the user, 2026-12-14). A desktop browser
can upload an iPhone `.heic`, and the resizer most likely cannot read one (not
checked), which would fail the whole report. Photo fields accept JPEG, PNG and
WebP; the upload check refuses anything else with a clear message.

**Who may ask for a size.** Only `render`, for the photos its hook put in the
data — the hook's own reads are the check. A web address for pages to ask for
sizes needs a real permission check first (*Not in this spec*).

**The resizing sits behind one function**, as the converter does. If making
sizes on our server proves too slow, Cloudflare's image service can take it
over — a Worker beside the bucket, reading private photos through a binding;
it needs a paid Images subscription and our own access check (checked
2026-12-14, Cloudflare's docs) — and nothing outside that function changes.

**The first report with new photos is slower** — each size is made once. Every
later report reuses them.

### 4.2 Sizes are deleted after six months

An R2 rule deletes everything under `sizes/` six months after it was made —
reusing a size does not restart its six months. A size still in use is simply
made again the next time it is asked for. No tracking, no cleanup code of
ours, and storage for sizes cannot grow without bound. Originals and
thumbnails are never touched by it.

**The rule carries weight**, so it is flagged clearly:

- That R2's rules go by an object's age and a path prefix — **confirmed
  2026-12-16** (Cloudflare's docs: a prefix and a number of days; that the age
  counts from upload is S3's meaning, not stated by Cloudflare — DEPLOYMENT.md).
- **Sizes are not counted toward the 8 GB storage limit** (Claude's call) —
  safe only because the rule deletes them. Without the rule, sizes would grow
  unseen in the headroom the limit protects.
- The rule is **set up by hand on each bucket**, dev and prod — written into
  DEPLOYMENT.md.
- A size deleted between the existence check and DocRaptor's download fails
  that report (§4.4). Rare; the person runs Finalise again.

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
in a report a customer pays for. DocRaptor does this when sent
`ignore_resource_errors: false` (checked 2026-12-16, §5) — so the service does
not check links itself.

## 5. The converter — DocRaptor

- Called from the server over HTTPS with `FLUXUS_DOCRAPTOR_API_KEY` (set in
  `packages/server/.env` for dev). Not set → "not configured".
- **Test documents unless `VERCEL_ENV` is `production`** — DocRaptor's free
  watermarked test documents (to confirm). `VERCEL_ENV` is set by Vercel
  itself; nothing new is named.
- **Hidden inside the service.** Nothing outside the module names DocRaptor.
- **What goes to DocRaptor:** the filled HTML — customer details included —
  and, by download, the photo sizes. Accepted while DocRaptor is in place.
- **The call:** `POST https://api.docraptor.com/docs`, JSON body, the key as
  the Basic-auth user name with a blank password; `type: "pdf"`,
  `document_content`, `test`, `ignore_resource_errors: false`. The PDF comes
  back in the response; a failure comes back as a 4xx with an XML
  `<errors><error>…</error></errors>` body, whose text goes into the message.

**Checked 2026-12-16** — DocRaptor's docs, and free test documents sent from
the dev key (marked *test* below):

| Question | Answer |
| --- | --- |
| Fail on a missing image? | **Yes**, with `ignore_resource_errors: false` (by default errors are ignored). *Test:* an image answering 404 → **422**, "Error with resource(s): [[<url>, The requested URL returned error: 404]]"; without the setting, a PDF with the gap. Also fails on 5xx, DNS, timeouts, TLS. |
| Time limit per document | **60 seconds** for an ordinary (synchronous) call; 10 minutes asynchronous. Over it, the document is killed and an error returned. **Each image download: 10 seconds** by default (`prince_options.http_timeout`, up to 60). At most 30 documents at once per account. |
| Free test documents | **Yes, unlimited, on every plan**, not counted against the plan; watermarked. `test: true`. *Test:* four sent, all answered. |
| How long DocRaptor keeps documents | An **account setting**, from a week down to **"as short as possible"**: input deleted once consumed, output once downloaded (15 minutes if never downloaded). Cannot be turned off entirely. Logs hold metadata only. How long fetched images are kept — not stated. **The account must be set to "as short as possible" by hand** — DEPLOYMENT.md. |
| Does Prince reduce image pixels? | **No.** *Test:* a 4000×3000 JPEG of 7.0 MB printed 8 cm wide → a 7.0 MB PDF (35 s, mostly upload); the same at 800 px → 44 KB (3 s). §4's sizes are needed. |

**What follows for the time limit:** a report's DocRaptor call must finish
in 60 seconds, and every photo size must download in 10. Sizes are small
(800 px ≈ 25–100 KB), so the second is not a worry; the first holds for the
reports planned. If a report ever runs over, DocRaptor's asynchronous mode
(10 minutes) is the way, behind the same function.

## 6. Time and failure

**The activity run's transaction stays open while DocRaptor works** — the call
is waited for inside the after hook. A report with 30 photos may take some
seconds, more when its sizes are made for the first time. DocRaptor's own
limit is 60 seconds (§5). The server's function time limit on Vercel (Hobby)
is **to confirm** against the worst case — first sizes (≈10–25 s, §4.1) plus
DocRaptor's time.

**When `render` fails, nothing of the activity run is kept** (*revised
2026-12-21* — all-or-nothing runs, FILES_AND_AUTOMATION_ENTRIES 4.1; until then
the run's entry stayed and only the hook's changes were undone). For Finalise
Report: the job stays Inspected, no PDF is saved, no entry is written. The
person runs Finalise again.

**The message changes, for every activity** (the user, 2026-12-14). Today:
"After hook failed — the activity was recorded but no changes were applied:
…" (`engine.ts:56`). It becomes: "<Activity name> could not be completed: …
Nothing was changed." The engine's SPEC and DSL_SPEC §6 are updated with it.

**A PDF saved before a later failure** stays in storage, pointed at by
nothing; `attachments` shows it as never committed
(ATTRIBUTE_TYPES_FILES_SCALARS §8). Writing that attachment so the rollback
does not erase it is the server-side file save's to work out — tests run on
PGlite, which serves one transaction at a time (`server/docs/SPEC.md:89-91`).

## 7. Changes by package

- **server** — `sdm_templates` and its migration; model save, publish and
  validation carry templates, `getSolutionModel` leaves them out; router and
  client calls to save and delete one; `services.pdf` (Handlebars, DocRaptor,
  photo links); making sizes (`sharp`); the file store gains **exists, read
  (with size) and write** — `blob.ts` stays the only module touching storage,
  and a stub in memory (as `test/files.test.ts:18-21`) lets sizes be tested
  without R2; `presignGet` with a lifetime; the file store passed into hosts;
  the upload check refuses HEIC. SPEC updated.
- **deployment** — **`sharp` is left out of the single-file Vercel bundle**
  (`build:vercel`, as `pg` is), since it loads a compiled binary it finds at
  run time; the lockfile must carry its Linux binaries; DEPLOYMENT.md updated;
  **one resize smoke-tested on a preview deploy before anything else** — a
  bundled S3 client failed every request in July (DEPLOYMENT.md).
- **dsl** — the PDF value (refused in fields, attributes, comparison, text,
  serialisation); `queue render` refused. DSL_SPEC updated.
- **engine** — the template entity in `SolutionModel`; the shared formatter;
  the after-hook failure message. SPEC updated.
- **page-runtime** — columns use the moved formatter; photo inputs accept
  JPEG, PNG and WebP only.
- **console** — the Document templates section.
- **dependencies** — `handlebars` and `sharp` (both long-established).
- **storage** — the R2 rule deleting `sizes/` after six months.
- **docs** — BLUEPRINT *Documents and email*; ATTRIBUTE_TYPES_FILES_SCALARS:
  §6's rule restated (§4.3), §6's "signed for the declared content length"
  corrected (the code signs the type only), §12's "local offset is the
  report-facing truth" retired (dates print in the operation's zone);
  DEPLOYMENT.md (`sharp`, the R2 rule); GLOSSARY "document template",
  "photo size"; inspections SPEC's Finalise failure wording.

## 8. Names — approved

By the user, 2026-12-14: `services.pdf.render`, `sdm_templates`, `tpl_` ids,
the `format` and `photo` helpers, `FLUXUS_DOCRAPTOR_API_KEY`, "Document
templates". The storage path `sizes/<storage key>/w<width>.jpg` was in the
design the user agreed; it sits apart from the photo's own folder, where the
thumbnail is, so one storage rule can delete sizes and nothing else.

## 9. Decided while writing — check these

Claude's calls, not discussed:

- `render` is an `effect`; the "prefer `queue`" warning on a waiting call stays.
- A whole record or a reference in the data is refused; a missing value prints
  blank; an unknown helper or width is refused at save.
- One template is one HTML document with its CSS inside it.
- Widths 320 (the thumbnail), 800, 1200, 2000 — 320 and HEIC by the user;
  links valid 15 minutes; at most 4 photos resized at once; an original over
  20 MB refused.
- Sizes are not counted toward the 8 GB limit.
- No real report before the time zone is built; until then dates format in
  UTC.

## Not in this spec

- **Saving the PDF onto a record** — the server-side file save spec;
  **built 2026-12-23** as `services.files.save` (FILES_AND_AUTOMATION_ENTRIES
  Part 5). The gap below is closed there too (Part 3, 3.6).
- **Emailing it** — the email spec.
- **A cleanup of stored files nothing points to — to be built later.**
- **Operation settings** — a maximum photo size among them; `max_size_mb` per
  photo field stays as it is (BLUEPRINT).
- **Loading only the parts of the model a request needs** — BLUEPRINT, after
  the Part 2 build.
- **Pages showing photo sizes** — they could, through a web address of their
  own, which needs a real permission check first.
- **An existing gap, reported 2026-12-14, not fixed here:** `files.presignGet`
  signs a link to any stored file for anyone admitted to any operation of the
  solution, given its storage location (`server/src/router.ts:1116-1125`); the
  `attachments` does not record which operation a file belongs to, and a
  submitted photo's location is checked only for being text. The random id in
  every location makes guessing hard, but it is not a permission check.
- **A preview** of a template in the Console.
- **Gotenberg**, and **Cloudflare resizing**.
- **Partials or shared styles** between templates.
