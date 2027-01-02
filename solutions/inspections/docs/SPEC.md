# Inspections — Spec

Drafted 2026-10-04. Living document. Covers **Pre-Purchase Inspection** only,
built in two parts:

- **Part 1 — up to Inspected.** Job intake, quote, scheduling, the walk-through
  and Finish Inspection. Everything from *The job's life* to the Part 1 *Open*
  list.
- **Part 2 — after Inspected** (added 2026-10-10). The inspector's review, the
  report as a PDF, the payment request, recording payment and emailing the
  report. See [Part 2](#part-2--after-inspected). Part 2 needs platform
  additions that Part 1 does not.

> Record type, attribute and activity ids below are **proposals**, not endorsed
> names. They need a pass before anything is authored in the Console.

## What it is

A system for a small Melbourne building-inspection firm to run domestic
inspections and record what they find. Scope is conducting the inspection and
capturing its findings. A quote is recorded as a price only. Customers ask for
one on a public page and get an **enquiry** (built 2026-12-29, see
[The enquiry](#the-enquiry)). Billing is out beyond Part 2's payment request and payment record.

It is a test of how Fluxus goes, not a move into the inspection-software
market. Hello Inspections (pre-purchase) and PermAssist (mandatory inspections)
do similar things; this does not copy them.

The firm's own people sign in, and customers once they have accepted a quote. A
customer enquires without an account and
comes back by a magic link (platform spec
[PUBLIC_ACCESS](../../../docs/PUBLIC_ACCESS.md)). Accepting the
quote gives them a login and the customer portal (2026-12-30, step 3 of the
redesign below).

## Job types

Every engagement is **one job**, whatever its type. Stages and re-inspections,
when they come, are separate records under the job.

| Job type | Client | Who may inspect | This spec |
| --- | --- | --- | --- |
| Pre-purchase inspection | the buyer | anyone — no licence needed | **yes** |
| Mandatory Stage Inspection | the building surveyor | a registered inspector | later |
| Independent Stage Inspection | the owner | a registered inspector | later |

## Enquiry to job — the redesign (agreed 2026-12-29, steps 1 to 3 built)

Settled with the user 2026-12-29. **Steps 1 to 3 of *Order of building* are
built**: the login, the portal and the acceptance email came with step 3
(2026-12-30). Step 4, booking, was built 2026-12-31, and again by hours 2027-01-02: [BOOKING](BOOKING.md). This covers
an enquiry up to an accepted job;
the inspection itself, from Start Inspection on, does not change.

### What changes

- The record types are **enquiry, customer and job**. `rt_quotes` goes: the
  price and quote notes move onto the enquiry.
- A **customer record** is new. The enquiry and the job each reference it.
- The customer gets a **login** and a **portal**, where they see their
  enquiries and jobs. They sign in with a one-time code, never a password.
- The customer can **decline** a quote, and says why.
- **Inspectors get their own job page**, as customers do. Neither the quote nor
  any payment is ever sent to an inspector.
- The word is **enquiry** everywhere. "Request a Quote" goes. "Quote" means the
  price only.

### Workflow

An enquiry's status goes New → Quoted → Accepted or Declined. It can be
Cancelled from New or Quoted. **Accepted, Declined and Cancelled are final** (the
user, for the last two): a customer who declined and wants another price sends
a new enquiry.

| Step | Activity | Who | Status after |
| --- | --- | --- | --- |
| 1 | Submit Enquiry | the customer, on the public Enquiry page or in the portal | New |
| 1 | Create Enquiry | an Admin, for a customer who phones or emails | New |
| 2 | Quote | an Admin, while New | Quoted; emails the customer |
| 3 | Requote | an Admin, while Quoted | Quoted; emails the customer |
| 4 | Accept Quote | the customer, or an Admin for them, while Quoted | Accepted; creates the job; emails the customer |
| 4 | Decline Quote | the customer, or an Admin for them, while Quoted; a reason is required | Declined |
| — | Cancel Enquiry | an Admin, while New or Quoted | Cancelled |

- Each quote and requote is kept in the enquiry's activity history. The
  enquiry holds the latest price. **After acceptance the price cannot change**
  (today Quote can be rerun then).
- **Accept Quote**, in one activity: finds the customer with the enquiry's
  email, ignoring case, or creates the customer and their login; creates the
  job at Accepted; sets the enquiry's customer and job.
- The login is given at every acceptance. It only ever adds the Customer role, so
  a customer who is also staff keeps their roles
  ([CUSTOMER_PORTAL](CUSTOMER_PORTAL.md) §2, replacing "only when the customer is
  new", 2026-12-30).
- The customer then books a time, or the office schedules it ([BOOKING](BOOKING.md)).

### Records

**Customer** — name, email, status. One per email. Their login is that email.
Created only by Accept Quote, as **Active**. An Admin changes the status on the
Customers page. An **Inactive** customer sees nothing in the portal and can do
nothing there, and nobody can enter an enquiry, quote, requote, accept or
decline for them: they are made Active first (the user). Their enquiry can still
be cancelled.

**Enquiry** — as now, with these changes:

- gains the quoted amount, quote notes and decline reason, and loses the quote
  reference;
- gains a customer reference: set from the start when the email is already a
  customer's; Accept Quote sets it on every enquiry with that email, so the
  portal shows them all;
- keeps the name and email typed on the form, since a new enquirer has no
  customer record yet.

Read by Admins and, for their own only, customers. An inspector is never sent
the price.

**Job** — gains a customer reference; loses the customer name and email (read
from the customer) and the quote reference. It keeps the address, which is the
property's, not the customer's, and its enquiry reference.

### The office's pages

**Enquiries** and **Enquiry** as now, with the quote on the enquiry itself and
the decline reason. **Customers** is new, Admin only: a list (name, email,
status) with the activity that changes the status; each opens a **Customer**
page with their enquiries and jobs. The **Job** page stays the
office's, showing the quote from the enquiry.

### The inspector's job page

Their own page and its own GET (the user, 2026-12-29), without the quote, and
later without payments. What else it shows is what the Job page shows an
inspector today. Their Jobs list opens it. It answers only for a job assigned
to them.

### The portal

Built 2026-12-30: [CUSTOMER_PORTAL](CUSTOMER_PORTAL.md). **It is one app** (the
user, 2026-12-30): a page with the two lists below, each row opening its own
page.

For a new **Customer** role. The portal link opens a sign-in screen that takes
their email and a one-time code. Everyone else keeps the password screen.

**After accepting on the public page they are taken to the portal**, with their
email filled in and a code on its way. It is one more code (agreed): the one
they entered on the public page is ours, and the sign-in provider needs its own.

- **Enquiries** — their own, with Make an Enquiry. Opening one shows its status
  and price, with Accept Quote and Decline Quote once it is quoted. The public
  page refuses
  anyone who has a login, so this is how an existing customer enquires again.
- **Jobs** — their own. A row opens **the customer's job page**, which shows
  the basics for now: job number, status, address, appointment.

**The customer's pages are their own**, not the office's with parts hidden (the
user: the two will diverge, and hiding by condition invites mistakes). Each has
its own GET, which returns only what the customer may see, never the office's
notes, and only when the record's customer is the person signed in. That check
belongs in every one of them, the pages about one record included, because read
conditions are not built.

### Emails

**Quote and Requote** — the price, and how to accept or decline:

- they enquired on the public page: use the enquiry link already emailed to
  them (the platform keeps no readable copy to send again);
- an existing customer: the portal link;
- the office entered it and they have no login: contact the office, and an
  Admin accepts or declines for them.

**Accept Quote** (the user's wording, the sign-in sentence changed for codes):

> You have successfully accepted your quote, and a job has been created for
> your inspection.
>
> Going forward, please use the customer portal to access your jobs and
> enquiries. The next step is to book your inspection using the link below.
>
> [portal link]
>
> Sign in with this email address. We'll email you a code to sign in. Please
> bookmark the link so you can come back to it.

When an Admin accepted for them it opens "Your quote has been accepted, and a
job has been created for your inspection."

"The next step…" is there when the customer can book online. For a longer job it
says "We will contact you to arrange a time." (2026-12-31).

### Platform work the portal needs

Spec: [CODE_SIGN_IN](../../../docs/CODE_SIGN_IN.md) — **all four built
2026-12-29**, cold-tested 2026-12-30, a real code sign-in tried on dev. Its §4
replaces the last part of 1: nobody creates an account themselves. What follows
is what was asked for.

1. **Sign-in with a one-time code**, opened by the portal link. The sign-in
   provider (Neon Auth) supports it; whether it is switched on in our project is
   not checked. Which screen opens is the only difference: the provider itself
   would accept a code from anyone, which is harmless, since the code proves the
   email. **A password account must also prove its email**: today "Create an
   account" takes any email, so someone could claim an address before its owner
   does.
2. **From the public page to the portal** after an activity makes the visitor a
   user. Today the page's next read answers "You are now a user of … — please
   sign in and use your apps instead".
3. **The Runtime's address for a script**, for the portal link in emails. A
   hook has no way to get it.
4. **Line breaks in a script's text** (found 2026-12-29). A script cannot write
   one, so an email is one paragraph and the acceptance email above cannot be
   laid out.

### Order of building (proposed)

Each step has its own spec, cold review, build and cold test, covering only what
changes and what that touches.

1. **Enquiry, customer and job** — *built 2026-12-29* — the records, the workflow with Requote and
   Decline Quote, the emails for Quote and Requote, the office's pages and the
   inspector's job page. Accept Quote creates the job and the customer record,
   no login yet. Needs no platform work. Spec:
   [ENQUIRY_CUSTOMER_JOB](ENQUIRY_CUSTOMER_JOB.md).
2. **The platform work** above.
3. **The portal** — *built 2026-12-30* — the Customer role and pages, the login at Accept Quote, the
   move to the portal and the acceptance email. Spec:
   [CUSTOMER_PORTAL](CUSTOMER_PORTAL.md). The public page's words after accepting
   stay: the customer goes straight to the code screen (the user, 2026-12-29,
   replacing "check your email").
4. **Booking by the customer** — *built 2026-12-31; by hours, in place of slots, 2027-01-02*. Spec: [BOOKING](BOOKING.md).

In step 1 **all test jobs, area inspections, findings, enquiries and quotes were
deleted** (the user); new ones are made through the enquiry. The master data and
inspectors stayed. Part 2's payment fields, meant
for `rt_quotes`, can go on the job once inspectors have their own page.

### Not in this

- **Emailing the office** about new enquiries and accepted or declined quotes.
  Wanted, at least at first, but parked (the user, 2026-12-29): where the
  address is kept is not settled. Until then the office watches the Enquiries
  list.
- Changing a customer's email, which is also their login.
- **Looking up an address as it is typed**, on the enquiry form. Wanted if it
  was simple (the user, 2026-12-29), and it is not: it needs an outside address
  service, with an account, a cost, and every address typed sent to it.

## The enquiry

Rebuilt 2026-12-29 (step 1 of the redesign above; in detail,
[ENQUIRY_CUSTOMER_JOB](ENQUIRY_CUSTOMER_JOB.md)). **A job starts only once the
quote is accepted**; until then there is an enquiry, which holds its price.

| Status | Reached by |
| --- | --- |
| New | Submit Enquiry (the customer), or Create Enquiry (the office) |
| Quoted | Quote; Requote keeps it here |
| Accepted | Accept Quote — creates the job, and the customer if new. Final |
| Declined | Decline Quote, with a reason. Final |
| Cancelled | Cancel Enquiry, from New or Quoted. Final |

1. The customer sends the public form, confirms their email with a code, and is
   emailed a magic link to their enquiry. Photos go with it, and stay on the
   enquiry, not the job.
2. An Admin quotes it, and may requote until it is answered. Each emails the
   customer the price.
3. The customer accepts or declines on their link's page, or an Admin records
   it for them. Accepting creates the job at Accepted, with the address,
   details and notes, and links every enquiry with that email to the customer.
4. The customer's link goes on opening the enquiry. It does not follow the job.

## The job's life

| Status | Reached by |
| --- | --- |
| Accepted | Accept Quote, on the enquiry |
| Scheduled | Book, by the customer, or Schedule, by the office |
| In Progress | Start Inspection |
| Inspected | Finish Inspection |
| Cancelled | Cancel Job — from any status before Inspected |

Status changes only through the activities' hooks.

## The walk-through

Between Start Inspection and Finish Inspection the inspector records what they
found, in **two levels** (2026-10-12, the user's design):

- an **area inspection** — one area at one location, and what came of
  inspecting it (its **outcome**), with photos and comments about the area as a
  whole;
- under it, the **findings** — one defect each, with its own photos and
  comments.

So three defects in Bedroom 1 are one area inspection with three findings,
rather than Bedroom 1 typed three times. Until 2026-10-12 a finding held both
(area, location, access, "any defects?" and one defect); the levels were split
and the old findings deleted with the sample jobs, by the user's call.

**Add Area Inspection** (from the Job page's Findings tab) asks, in order:

1. **Inspection area** — one of the areas list.
2. **Location** — free text, e.g. "Bedroom 1".
3. **Outcome** — Inspected – defects, Inspected – no defects, Cannot inspect or
   Not applicable. It replaces the old Access and "Any defects?" questions.
   **Not applicable** is an area the property does not have (no garage, a
   subfloor on a slab), so that Finish's every-area rule can be met without
   calling it inspected or uninspectable.
4. **Restriction** — shown for every outcome except Not applicable; **required
   for Cannot inspect**, optional for the two Inspected outcomes (an area
   inspected only partly). **Free text** (2026-10-12, the user's call), in the
   inspector's own words; a pick list of eleven reasons from 2026-10-11, and a
   record type before that.
5. **Photos** and 6. **Comments** — about the area as a whole.

**Add Finding** (from the Area Inspection page) asks:

1. **Defect** — required. A search dialog listing **only the defects mapped to
   the area inspection's area**; the before hook also refuses one that is not.
2. **Category** — required. Major defect or Minor defect; the inspector
   chooses, because the same defect can be either (a hairline crack and a
   10 mm crack are both cracking).
3. **Safety hazard** — required; true / false. **Separate from the category**
   (2026-10-11): a minor defect can also be a safety hazard.
4. **Photos** and 5. **Comments**.

Findings can be added only to an area inspection whose outcome is **Inspected
– defects**, and while it has findings its outcome and area cannot be changed
and it cannot be removed — remove the findings first.

Timber pest items — evidence of termite damage, borers, timber in contact with
soil — are **ordinary defects** in the defects list, mapped to areas and
recorded like any other (2026-10-11). The firm does not do timber pest
inspections, so there is no separate checklist.

Area inspections and findings can be changed (**Update …**) or deleted
altogether (**Remove …**, a button on each row) until the inspection is
finished — the report is still being compiled, so a removed one leaves no
trace.

**Every area needs at least one area inspection** before the inspection can be
finished, whatever its outcome.

## Starting the inspection and the assessment

Added 2026-10-11, for the report's Property and Inspection Information,
Conclusion and Overall Assessment.

**Start Inspection** captures, on site: access, weather and the pre-start
checklist. **Inspection Details** (consolidated 2026-10-11) holds everything
else about the visit, in one place: the **property facts**, entered whenever
they are known — the footings or the age are often not known at the door —
and corrections to access, weather and the checklist (optional there). It is
rerunnable while the inspection is in progress. The property facts:

| Fact | Answer |
| --- | --- |
| Building type | House, Unit, Townhouse, Apartment |
| Construction | Brick veneer, Double brick, Weatherboard, Clad frame, Rendered, Mud brick, Other |
| Roof cladding | Concrete tiles, Terracotta tiles, Metal sheet, Slate, Other |
| Footings | Concrete slab, Stumps, Strip footings, Other |
| Storeys | a number |
| Approximate year built | a number, optional |
| Occupied | true / false |
| Furnished | Unfurnished, Partly furnished, Fully furnished |
| People present | free text, optional |
| Water, electricity, gas connected | true / false each, optional |
| Signs of concealed defects | true / false, optional, with a note |

The answer lists are fixed for now; any of them can become master data later.
The required facts are building type, construction, roof cladding, footings,
storeys, occupied and furnished.

**Assessment** records the inspector's judgement, rerunnable while the
inspection is in progress:

| Question | Answer |
| --- | --- |
| Major defects, compared with similar homes | Low, Typical, High |
| Minor defects, compared with similar homes | Low, Typical, High |
| Overall condition | Below average, Average, Above average |
| Overall assessment | free text |

**Finish Inspection refuses** until the Assessment is done and the required
property facts are filled in. An activity cannot be made mandatory as such —
whether it ran is told by the answers it saved — so this is the check.

The defect **counts** — major, minor, safety hazards — are worked out from the
findings, never entered. A finding recorded before 2026-10-11 with the expired
"Safety hazard" category counts as a safety hazard.

## Master data

Five lists and two mappings, used by the walk-through. **Each sample-data file
is a record type with its own page**, and that page is where the data is
entered and maintained. Sample data is in [sample-data/](sample-data/).

**Nothing here is deleted — it expires.** Findings point at this data, so every
record (the mappings included) carries an `expires_on` date. From that date it
is no longer offered in any picker and no longer counts, but it stays, with its
history, and old findings and reports still show it. A blank date never
expires; clearing the date brings a record back. The date is set through the
record's Update activity.

- **Inspection areas** — the ten walk-through areas: Site, Roof and Gutter, Hot
  Water System, Exterior, Garage - Carport, Stairs - Pergola - Balconies - Decks,
  Interiors, Bathroom(s), Kitchen & Laundry, Roof Void.
- **Defects** — anything observable on a walk-through, each with a default
  category.
- **Defect categories** — Major defect and Minor defect, each with its meaning.
  "Safety hazard" was a category until 2026-10-11 and is now **expired**:
  safety is its own flag on a finding. Old findings keep it as history.
- **Access restrictions** — *reversed 2026-10-11, no longer master data.* They
  were built as their own record type and page; the user had asked for a pick
  list, and a record type holding only names was more than the job needed. They
  became a pick list on the finding, and on 2026-10-12 free text on the area
  inspection (the user's call). The four findings that had one were given the
  reason's name in place of the record's id; their history keeps the id entered
  at the time.
- **Code references** — code clauses with an extract of their text.
- **Area ↔ defect** — which defects can be recorded in which area. Drives the
  defect list in Add Finding.
- **Defect ↔ code reference** — which clauses relate to which defect. Used by the
  report, later.

## Inspectors

Added 2026-10-11. The people who can be scheduled to a job, kept as records:
name, email, start date and finish date.

- **The email is how the platform knows the inspector.** The person signed in
  is known only by the email they sign in with, so an inspector record matches
  whoever signs in with its email. It is typed in and **not checked** against
  the operation's users (the user's call, 2026-10-11: too much building for
  now). A mistyped email means the inspector simply matches nobody.
- **One inspector per email** — Create and Update Inspector refuse an email
  another inspector has.
- **Current** inspectors — started, and not yet at their finish date — are the
  ones whose working days are offered. From the finish date they are no longer
  offered, the same reading as an expiry date.
  Inspectors are never deleted.

## Record types

### `rt_inspectors`

| Attribute | Type | Notes |
| --- | --- | --- |
| `name` | text | |
| `email` | text | the email they sign in with; unique |
| `start_date` | date | offered for scheduling from this date |
| `finish_date` | date | no longer offered from this date; blank: still working |
| `home`, `job_types`, `work_days`, `open_until`, `open_weekdays` | | for booking (2026-12-31): [BOOKING](BOOKING.md) §3 |

### `rt_working_days` and `rt_indirect_time` (2027-01-02)

One inspector on one day, with the hours left for jobs; and time that is not a job (leave, training, office
work): [BOOKING](BOOKING.md) §3. They replaced `rt_booking_slots` (2026-12-31).

### `rt_customers` (2026-12-29)

| Attribute | Type | Notes |
| --- | --- | --- |
| `name` | text | from the enquiry |
| `email` | text | from the enquiry, in small letters; their identity |
| `status` | text | Active or Inactive |
| `phone`, `notes` | text | (2027-01-01) the office's, set by Update Customer, both optional. More details will follow (the user) |

**Read by Admin only.** Made by Accept Quote, never directly.

### `rt_enquiries` (2026-12-29)

| Attribute | Type | Notes |
| --- | --- | --- |
| `customer_name` | text | as typed on the enquiry |
| `customer_email` | text | from the public form, the confirmed `access_email` |
| `service` | text (pick list) | what they are asking for; one choice so far, "Pre-purchase inspection". Becomes the job's type. Blank on enquiries before 2026-12-29's change |
| `address` | text | |
| `storeys`, `year_built`, `bedrooms`, `living_rooms` | int | the house (2026-12-30), asked on all three enquiry forms, optional for now. To be used to estimate the job's hours. Nick is to supply the full list and which are mandatory |
| `details` | text, multiline | |
| `photos` | photo, multi | from the public form |
| `notes` | text, multiline | the office's; never shown to the customer |
| `status` | text | see *The enquiry* |
| `source` | text | Customer (the public form) or Office |
| `quoted_amount` | decimal, 2 places | the latest price |
| `quote_notes` | text, multiline | the office's; never shown to the customer |
| `duration_hours` | decimal | (2026-12-31) how long the inspection takes, 2 to start with; copied to the job |
| `decline_reason` | text, multiline | |
| `cancel_reason` | text, multiline | |
| `customer` | ref → `rt_customers` | set as it is entered if the email is a customer's, otherwise when they accept any enquiry |
| `job` | ref → `rt_jobs` | set when the quote is accepted |

**Read by Admin only.** The customer reaches theirs through their magic link.
The price was a record of its own, `rt_quotes`, from 2026-10-12 to 2026-12-29,
so that inspectors were not sent it; now they have their own job page.

### `rt_jobs`

| Attribute | Type | Notes |
| --- | --- | --- |
| `enquiry` | ref → `rt_enquiries` | (2026-12-29); the price is read from it |
| `job_no` | text | **J-0001**, J-0002… set by Accept Quote's hook (by Create's, 2026-10-11, until 2026-12-29), never typed or edited; jobs created before it were numbered directly in the database, in creation order |
| `job_type` | text | the enquiry's service, "Pre-purchase inspection" if it has none — set by Accept Quote's hook |
| `status` | text | see *The job's life* |
| `customer` | ref → `rt_customers` | (2026-12-29) their name and email are read from it; Part 2 emails them at it |
| `address` | text | |
| `details` | text, multiline | |
| `notes` | text, multiline | |
| `cancel_reason` | text, multiline | |
| `duration_hours` | decimal | (2026-12-31) from the enquiry |
| `scheduled_at`, `scheduled_end` | datetime | its start and end, worked out as its day is laid out (2027-01-02): [BOOKING](BOOKING.md) §4 |
| `part_of_day` | text | Morning or Afternoon (2027-01-02) |
| `working_day`, `any_time`, `sets_off_at`, `time_off`, `window_sent` | | for booking (2027-01-02): [BOOKING](BOOKING.md) §3 |
| `inspector` | ref → `rt_inspectors` | one per job; the working day's (picked from the current inspectors until 2026-12-31) |
| `instructions` | text, multiline | |
| `access` | text, multiline | captured at Start Inspection |
| `weather` | text | captured at Start Inspection |
| `checklist` | text, multiline | captured at Start Inspection; a brief pre-start checklist |
| `building_type`, `construction`, `roof_cladding`, `footings` | text (pick list) | captured at Start Inspection |
| `storeys`, `year_built` | int | captured at Start Inspection |
| `occupied`, `water_connected`, `electricity_connected`, `gas_connected`, `concealment` | text, `true` / `false` | captured at Start Inspection |
| `furnished` | text (pick list) | captured at Start Inspection |
| `people_present`, `concealment_note` | text | captured at Start Inspection |
| `major_incidence`, `minor_incidence`, `overall_condition` | text (pick list) | captured by Assessment |
| `overall_assessment` | text, multiline | captured by Assessment |
| `declaration_confirmed` | text | `true` / `false` (dropdown); captured at Finish Inspection |

### `rt_area_inspections` (2026-10-12)

| Attribute | Type | Notes |
| --- | --- | --- |
| `job` | ref → `rt_jobs` | taken from the Job page |
| `area` | ref → `rt_inspection_areas` | |
| `location` | text | |
| `outcome` | text (pick list) | Inspected – defects / Inspected – no defects / Cannot inspect / Not applicable |
| `restriction` | text, multiline | free text; required for Cannot inspect; cleared for Not applicable |
| `photos` | photo, multi | |
| `comments` | text, multiline | |

Read by Admin and Inspector, as findings are.

### `rt_findings` (one defect each since 2026-10-12)

| Attribute | Type | Notes |
| --- | --- | --- |
| `area_inspection` | ref → `rt_area_inspections` | taken from the Area Inspection page |
| `defect` | ref → `rt_defects` | |
| `category` | ref → `rt_defect_categories` | |
| `safety_hazard` | text | `true` / `false` |
| `photos` | photo, multi | |
| `comments` | text, multiline | |

### `rt_inspection_areas`

| Attribute | Type | Notes |
| --- | --- | --- |
| `code` | text | `A01` |
| `name` | text | |
| `sequence` | int | report order |

### `rt_defects`

| Attribute | Type | Notes |
| --- | --- | --- |
| `code` | text | `D01` |
| `name` | text | |
| `description` | text, multiline | |
| `default_category` | ref → `rt_defect_categories` | |

### `rt_defect_categories`

| Attribute | Type | Notes |
| --- | --- | --- |
| `name` | text | |
| `meaning` | text, multiline | |

### `rt_code_references`

| Attribute | Type | Notes |
| --- | --- | --- |
| `code` | text | `R01` |
| `source` | text | e.g. NCC 2025 Housing Provisions |
| `clause` | text | e.g. 11.3.4 |
| `title` | text | |
| `extract` | text, multiline | |
| `attribution` | text | required wording for CC BY material |
| `link` | text | |

### `rt_area_defects`

| Attribute | Type | Notes |
| --- | --- | --- |
| `area` | ref → `rt_inspection_areas` | |
| `defect` | ref → `rt_defects` | |

### `rt_defect_code_references`

| Attribute | Type | Notes |
| --- | --- | --- |
| `defect` | ref → `rt_defects` | |
| `code_reference` | ref → `rt_code_references` | |

**Every master-data record type** (areas, defects, categories, code
references, both mappings) also has `expires_on` (date, blank = never).

**Display fields** — what shows when a record points at another: a job shows
its `address`; an area, a defect and a category their `name`; a code
reference its `code`.

**Codes are unique** — creating or updating an area, defect or code reference
with a `code` already in use is refused.

**True / false** is a `list` attribute of `true` and `false`, stored as text,
the way existing solutions do it.

## Workflows

### `wf_enquiries` (2026-12-29)

| Activity | Display name | Kind | Captures | Allowed when | Status after |
| --- | --- | --- | --- | --- | --- |
| `act_submit_enquiries` | Submit Enquiry | CREATE | customer name, `access_email`, service, address (required); storeys, year built, bedrooms, living rooms, details, photos | no record — the public page | New |
| `act_create_enquiries` | Create Enquiry | CREATE | customer name, customer email, service, address (required); storeys, year built, bedrooms, living rooms, details, notes | no record — the Enquiries page | New |
| `act_quote_enquiries` | Quote | UPDATE | quoted amount, hours (required); quote notes | New; an Admin | Quoted |
| `act_requote_enquiries` | Requote | UPDATE | the same | Quoted; an Admin | Quoted |
| `act_accept_enquiries` | Accept Quote | UPDATE | — | Quoted; an Admin, or the customer from their link | Accepted |
| `act_decline_enquiries` | Decline Quote | UPDATE | reason (required) | Quoted; an Admin, or the customer from their link | Declined |
| `act_cancel_enquiries` | Cancel Enquiry | UPDATE | reason (required) | New or Quoted; an Admin | Cancelled |
| `act_list_enquiries` | — | GET | — | — | — |
| `act_get_enquiry_page` | — | GET | — | — | — (the Enquiry page) |
| `act_get_submit_enquiry_page` | — | GET | — | — | — (what the customer sees: never the notes, the quote notes or the cancel reason) |

All but Cancel Enquiry refuse when the email is an **Inactive** customer's.

Accept Quote's hook creates the **job** and gives it its number — the count of
jobs, the new one included, padded to four digits; jobs are never deleted by an
activity, so the count only grows.

Three functions serve these: `customerFor(email)`, `price(amount)` and
`quoteEmail(enquiry, opening)`.

### `wf_customers` (2026-12-29)

| Activity | Display name | Kind | Allowed when | Status after |
| --- | --- | --- | --- | --- |
| `act_update_customers` | Update Customer | UPDATE: name (required), phone, notes. Never the email, which is their identity (the user, 2027-01-01) | an Admin | unchanged |
| `act_deactivate_customers` | Deactivate Customer | UPDATE | Active; an Admin | Inactive |
| `act_reactivate_customers` | Reactivate Customer | UPDATE | Inactive; an Admin | Active |
| `act_list_customers` | — | GET | — | — |
| `act_get_customer_page` | — | GET | — | — (the Customer page: the customer, their enquiries and their jobs) |

### `wf_jobs`

| Activity | Display name | Kind | Captures | Allowed when | Status after |
| --- | --- | --- | --- | --- | --- |
| `act_cancel_jobs` | Cancel Job | UPDATE | reason (required) | an Admin; not Cancelled or Inspected | Cancelled |
| `act_book_jobs` | Book | UPDATE | a day and a part of it ([BOOKING](BOOKING.md) §4) | Accepted; the job's customer; 9.5 hours at most | Scheduled |
| `act_change_booking_jobs` | Change Booking | UPDATE | the same | Scheduled, at least 3 days away; the job's customer; 9.5 hours at most | Scheduled |
| `act_schedule_jobs` | Schedule | UPDATE | a working day and a part of it | an Admin; Accepted | Scheduled |
| `act_update_booking_jobs` | Update Booking | UPDATE | inspector, start, hours (2027-01-02) | an Admin; Scheduled | unchanged |
| `act_edit_jobs` | Edit Job | UPDATE | address, hours, instructions | an Admin; Accepted or Scheduled | unchanged |
| `act_start_jobs` | Start Inspection | UPDATE | access, weather, checklist | Scheduled; the assigned inspector or an Admin | In Progress |
| `act_update_jobs` | Inspection Details | UPDATE | the property facts; access, weather, checklist (optional) | In Progress; the assigned inspector or an Admin | unchanged |
| `act_assess_jobs` | Assessment | UPDATE | major incidence, minor incidence, overall condition, overall assessment | In Progress; the assigned inspector or an Admin | unchanged |
| `act_finish_jobs` | Finish Inspection | UPDATE | declaration confirmed (must be `true`) | In Progress; the assigned inspector or an Admin; every area has an area inspection, the Assessment is done, and the required property facts are filled in | Inspected |
| `act_list_jobs` | — | GET | — | — | — (every job; the office's) |
| `act_get_job_page` | — | GET | — | — | — (the office's Job page, with the quote) |
| `act_list_inspector_jobs` | — | GET | — | — | — (the jobs assigned to the signed-in inspector) |
| `act_get_inspector_job_page` | — | GET | — | the assigned inspector | — (the same without the quote) |

Both job pages also use `act_summarise_findings`, a GET in `wf_findings`: one
line of counts.

Update Booking takes Schedule's place once a job is booked (2027-01-02; until then Schedule was rerun). **The customer books their own time, and the office
can schedule any job** (2026-12-31, reversing "Only the office schedules" of
2026-12-29). The inspector's page lists neither. Cancel Job closes up the job's day and
tells the customer and the inspector. **No activity here creates a job** — Accept
Quote on the enquiry does (Create Pre-Purchase Job and the job's own Accept
Quote were deleted 2026-12-29).

Cancel Job is **Admin only** (the user's ruling, 2026-11-22; set by him in the
Console): until then an inspector was offered it.

**The inspection steps are the assigned inspector's or an Admin's** (ruled and
built 2026-10-11). Start Inspection, Inspection Details, Assessment, Finish
Inspection and the three finding actions run only for the inspector the job is
assigned to — matched on the email they sign in with, ignoring case — or a
holder of `role_admin`:
`'role_admin' in context.user.roles or <job>.inspector.email = context.user.email`.
It is part of each action's availability condition, so the server neither
offers nor runs it for anyone else
([ACTIONS_OFFERED_BY_SERVER](../../../docs/archive/ACTIONS_OFFERED_BY_SERVER.md)). Two
exceptions: Add Finding is a CREATE, which runs with no record, so its before
hook checks the job named and refuses with "Only the inspector assigned to this
job, or an Admin, can add findings."; and Update Finding and Remove Finding are
buttons on the findings list's rows, which are not asked about — they still
show to others, and the server refuses them when clicked. Applied live by
`scripts/inspections-assigned-inspector.ts`, one activity at a time.

**Finish Inspection needs an area inspection for every area** — at least one
on the job for each unexpired record in the areas list, whatever its outcome
(2026-10-12; a finding for every area before). The before hook checks it and
its refusal names the areas still missing.

### `wf_area_inspections` (2026-10-12)

| Activity | Display name | Kind | Captures | Allowed when |
| --- | --- | --- | --- | --- |
| `act_add_area_inspections` | Add Area Inspection | CREATE | job, area, location, outcome, restriction, photos, comments | the job is In Progress; the job's assigned inspector or an Admin |
| `act_update_area_inspections` | Update Area Inspection | UPDATE | the same, except job | the job is In Progress; the job's assigned inspector or an Admin |
| `act_remove_area_inspections` | Remove Area Inspection | DELETE | — | the job is In Progress; the job's assigned inspector or an Admin; no findings |
| `act_list_area_inspections` | — | GET | for one job, with each one's finding count | — |

- **The job is filled from the page** — Add Area Inspection's `job` takes the
  Job page's record (`source: 'context.page.record.id'`). A CREATE has no
  anchor record, so "the job is In Progress" and "the assigned inspector or an
  Admin" are checked by the before hook against the job named. Its availability
  condition is `context.record is null`, so it is not offered among an area
  inspection's own actions.
- **Cannot inspect needs a restriction** (before hook); **Not applicable
  clears it** (after hook).
- **While it has findings** (`context.record.findings.count > 0`), Update
  refuses a change of outcome away from Inspected – defects or a change of
  area, and Remove refuses outright.
- **The finding count** in the list comes from a named function,
  `findingCount(areaInspection)`: a `select` names the row's fields, not the
  row, so a reverse reference cannot be written there.

### `wf_findings`

| Activity | Display name | Kind | Captures | Allowed when |
| --- | --- | --- | --- | --- |
| `act_add_findings` | Add Finding | CREATE | area inspection, defect, category, safety hazard, photos, comments | the job is In Progress; the job's assigned inspector or an Admin; the outcome is Inspected – defects |
| `act_update_findings` | Update Finding | UPDATE | defect, category, safety hazard, photos, comments | the job is In Progress; the job's assigned inspector or an Admin |
| `act_remove_findings` | Remove Finding | DELETE | — | the job is In Progress; the job's assigned inspector or an Admin |
| `act_list_findings` | — | GET | for one area inspection | — |
| `act_summarise_findings` | — | GET | job | — (one line of counts for the Job page) |

- **The area inspection is filled from the page** — Add Finding's
  `area_inspection` takes the Area Inspection page's record. Its checks are in
  the before hook, against the area inspection named; its availability
  condition is `context.record is null`, as for Add Area Inspection.
- **Update Finding carries the area inspection hidden** (`show_condition:
  'false'`), filled from the finding, so the defect picker knows which area's
  defects to offer. A hidden question is not submitted.
- **Defect** is a reference whose datasource is `act_search_area_defects`: the
  unexpired defects mapped, by unexpired mappings, to the area inspection's
  area, filtered by the search `term`.
- **Category** is a reference whose datasource is `act_search_defect_categories`.
- **The before hook refuses** a defect not mapped to the area. Only the
  mapping's expiry is checked, never the area's or the defect's own
  (2026-10-11). On Update it applies only when the defect is being changed, so
  an old finding whose defect has since expired can still be updated.
- **Remove** is the platform's delete: it asks for confirmation, then the
  record and its history go, leaving no trace.

### `wf_inspectors`

| Activity | Display name | Kind | Captures |
| --- | --- | --- | --- |
| `act_create_inspectors` | Create Inspector | CREATE | name, email, start date, types of job (required); finish date, home address, usual working days |
| `act_update_inspectors` | Update Inspector | UPDATE | the same, without the working days |
| `act_list_inspectors` | — | GET | — (every inspector, finished included — the page) |
| `act_search_inspectors` | — | GET | search term (current only; the inspector on Update Booking) |

Set Working Days, Add Working Days and Add Indirect Time, for an Admin or the inspector
themselves, and the lists behind booking: [BOOKING](BOOKING.md) §5.

### Master data workflows

Areas, defects, defect categories and code references
each get the same four,
e.g. for defects:

| Activity | Display name | Kind | Captures |
| --- | --- | --- | --- |
| `act_create_defects` | Create Defect | CREATE | its attributes |
| `act_update_defects` | Update Defect | UPDATE | its attributes, and expires on |
| `act_list_defects` | — | GET | — (every record, expired included — the page) |
| `act_search_defects` | — | GET | search term (unexpired only — pickers) |

The two mappings get the same three, e.g. for area ↔ defect:

| Activity | Display name | Kind | Captures |
| --- | --- | --- | --- |
| `act_create_area_defects` | Add Area Defect Mapping | CREATE | area, defect |
| `act_update_area_defects` | Update Area Defect Mapping | UPDATE | expires on |
| `act_list_area_defects` | — | GET | — |

- **Adding** refuses a mapping that already exists and has not expired.
- **No deletes** anywhere in the master data — see *Master data*.
- **Pickers offer only unexpired records**: each picker names its type's
  `act_search_*` GET, which leaves out records whose `expires_on` has passed.
  The page lists name `act_list_*` and show everything, with the expiry date
  as a column.
- **Pickers:** area → `act_search_inspection_areas`, a mapping's defect →
  `act_search_defects`, code reference → `act_search_code_references`,
  category → `act_search_defect_categories`.

`act_search_area_defects` returns the defects mapped to an area, filtered by a
search term — the Add Finding defect dialog.

## Roles

**Being set up by the user in the Console** (2026-10-11). The platform is now
strict — a solution with no roles shows nothing (BLUEPRINT, *Access*) — so
until roles exist the operation shows nothing in the Runtime. For each role:
the record types it may read (Inspectors need jobs, findings, inspection areas,
defects, defect categories and the area mapping, or Add
Finding's pickers will not open), the pages it may open (Page Access), the
menu items it sees, and the users who hold it (the operation's Users screen).
Actions follow the page; one is restricted further only in its availability
condition.

## Pages

**Enquiries** (2026-12-29, Admin) — list (customer, address, status, source,
quoted amount, job number), newest first, with a button for Create Enquiry. A
row opens the Enquiry page.

**Enquiry** (2026-12-29, Admin) — the enquiry, its photos, its quote, its
actions, and its job once there is one, which opens the Job page.

**Online Enquiry** (2026-12-29, public) — one page for both visits. From its
public address: an introduction and the Make an enquiry button; once the form is
sent, the button goes and the page says to close the window and check their
email for the link, and what the one-time code is for. From the customer's link:
the status, price, what they sent, their photos, and Accept Quote and Decline
Quote while it is quoted — no button for another enquiry (the user, 2026-12-29).

**Customers** (2026-12-29, Admin) — list (name, email, status). A row opens the
Customer page, where Deactivate and Reactivate are; they were on each row until
2027-01-01 (the user).

**Customer** (2026-12-29, Admin) — the customer and their actions, their details
(email, phone, notes; 2027-01-01, the user), then their enquiries and their jobs, newest first; each opens its own page. An enquiry shows
here once it is linked to the customer (*The enquiry*, 3).

**Schedule** (2026-12-31, Admin; called Calendar until 2027-01-01, the user; still
`pages/calendar`) — every inspector's days on a calendar, with Finalise Schedule and Optimise Day. The other pages'
booking parts — *Bookings to sort out* on Jobs, the inspector's own calendar on My
Jobs — are in [BOOKING](BOOKING.md) §6.

**My Jobs** and **Inspector Job** (2026-12-29, Inspector) — the jobs assigned to
the person signed in, and one of them: the Job page below without the Quote tab,
Schedule or Cancel Job. The office's Jobs and Job pages are Admin only.

1. **Jobs** — list of jobs (job number, address, customer, status, scheduled
   date, inspector). No create button since 2026-12-29. A row opens the Job
   page.
   **Admin only, every job** (2026-12-29). An inspector's are on My Jobs — those
   whose inspector has the email they signed in with, ignoring capital letters.
   The server checks the same for their job page, so another inspector's job
   opened by a link is refused.
2. **Job** — always at the top: the header (job number and address; customer
   and status), a
   **summary line of counts** ("Major defects: 3 · Minor defects: 5 · Safety
   hazards: 1"), the job's activities, and a **tab strip** that shows one
   section at a time (2026-10-11; the page is set to this, `tabMode: 'switch'`, since
   2027-01-01, having shown them all one under another until then. The inspector's Job
   page still does, left for now by the user):
   - **Job** — customer, email, address, details, notes, schedule,
     inspector, instructions, cancel reason.
   - **Quote** — the enquiry's quoted amount and notes, to read only.
   - **Inspection** — access, weather, checklist and the property facts
     (Start Inspection and Inspection Details), the Assessment, and the
     declaration.
   - **Findings** — an Add area inspection button, and the job's area
     inspections as a `RecordList` titled Area inspections (No. — the area's
     order, area, location, outcome, restriction, how many findings, photos)
     with Update and Remove on each row and Open to its Area Inspection page.
     **They show in the order entered**; clicking the No. heading sorts them by
     area. The tab keeps the name Findings (the user's call, 2026-10-12).

   - **Activity history** (2027-01-01, the last tab) — who did what to the job and
     when, newest first, with a search: the platform's `ActivityHistory`
     ([ACTIVITY_HISTORY](../../../docs/ACTIVITY_HISTORY.md)). It lists every activity
     of `wf_jobs` that changes the job, by id, so **one added to `wf_jobs` later has to
     be added here too**. Not the GETs: each visit to the page leaves several. What was
     done to the enquiry, an area inspection or a finding is on those records. *Open:*
     Schedule shows the chosen working day as a long id, which is what the list
     saves. Book shows its date.

   Part 2's report and payment details will most likely be a tab of their own.
3. **Area Inspection** (2026-10-12) — the area, location, outcome,
   restriction, comments and photos, its actions, then an Add finding button and its findings as a `RecordList` (defect, category, safety
   hazard, photos) with Update, Remove and Open on each row.
4. **Finding** — one defect with its photos (`Photos`).

   Neither page links back up (2026-10-12, the user's call): the header's back
   arrow does it.

One page per sample-data file — the source of that data:

| Data file | Page | On it |
| --- | --- | --- |
| inspection_areas.csv | **Inspection Areas** | list (code, name, order); create; update per row |
| defects.csv | **Defects** | list (code, name, default category); create; update per row |
| defect_categories.csv | **Defect Categories** | list (name, meaning); create; update per row |
| code_references.csv | **Code References** | list (code, source, clause, title); create; update per row; a row opens the Code Reference page |
| — | **Code Reference** | one code reference, with its full extract, attribution and link |
| area_defects.csv | **Area Defect Mappings** | list (area, defect); add; update per row |
| defect_code_references.csv | **Defect Code Reference Mappings** | list (defect, code reference); add; update per row |

Every data page's list shows the expiry date as a column.

**Inspectors** — list (name, email, start date, finish date, types of job, usual
working days); create. A row opens the **Inspector** page (2027-01-01, the user):
their details, every action on them, and their calendar ([BOOKING](BOOKING.md)
§6). No expiry column: inspectors finish instead.

When Schedule became a pick list (2026-10-11), the seven jobs with "Nick
Petrovski" typed in were pointed at his inspector record, written directly;
their history keeps the typed name. His start date, 2026-10-04, was Claude's
choice — the day the solution started, before any of his jobs.

**Menu**: Enquiries, Customers, Jobs, My Jobs, Inspectors, then the six data
pages. (Built as the solution's
default menu; that went with apps Part 2 — the menu is the operation's apps
list now, see the blueprint.) Built 2026-10-11 with the access the user had set up for the others: the
Inspectors page and its menu item are Admin's; Admin and Inspector read
inspectors (an inspector's Job page shows the inspector's name).

## Decided while writing

Claude's calls, approved by the user 2026-10-10:

- Schedule is allowed from Accepted only, and Update Booking from Scheduled; once
  started, a job is not moved.
- Codes are unique; the display fields above.
- (2026-10-11) The property-fact and assessment answer lists; storeys and year
  built as numbers; utilities as three true/false answers (a script cannot join
  a list into words for display).
- (2026-10-11) Finish Inspection requiring the Assessment and the required
  property facts.
- (2026-10-11) The finding's access field was `area_access`, because `access`
  is already the job's free-text access note. Replaced by the area
  inspection's `outcome` (2026-10-12).
- (2026-10-12) While an area inspection has findings, its outcome cannot move
  off Inspected – defects and its area cannot change — its findings were
  recorded against both.
- (2026-10-11) The summary line counts by category **name** ("Major defect",
  "Minor defect"), so renaming a category breaks it.
- (2026-10-11) No spec review for this change, by the user's decision — a small
  adjustment to what is built; the cold test still runs.
- One verb for edits: `update`.
- The ids in this spec are approved as written.

## Built — Part 1

Built 2026-10-10 (revised 2026-10-11) into Neon dev by three scripts in `packages/server/scripts/`:
`inspections-model.ts` (solution `inspections`, operation `inspections-dev`,
the model), `inspections-pages.ts` (ten pages and the default menu) and
`inspections-sample-data.ts` (the sample-data files and ten invented jobs at
every Part 1 stage, all through activities; no photos).

**Two levels, 2026-10-12** — applied live by `inspections-area-inspections.ts`
(one transaction: the old jobs and findings deleted with their reporting rows,
then the model per entity, then the Job, Area Inspection and Finding pages,
the Job page keeping the user's own layout). The sample jobs were then
reloaded, as the Console login (an Admin), by `inspections-sample-data.ts`.

**These scripts are deleted** (0f118cb, with the other one-off data scripts).
The live model has since been changed by the user in the Console — roles,
access, Admin-only Accept Quote and Cancel Job (2026-11-22) — so changes go
in one entity at a time, through the Console or a new one-off script; nothing
rebuilds the model whole.

**Enquiry, customer and job, 2026-12-29** — applied live by a one-off script,
not kept in the repo, in one transaction. It replaced the first version of
enquiries, built the same day. All jobs, area inspections, findings, enquiries
and quotes were deleted with it (the user). Not yet tried in a browser.

~~**Known gap — the Runtime menu.**~~ Gone: roles are set up and in use
(2026-10-11), and the menu is the operation's apps list.

## Out of this spec

- **Prefilling** a finding's category from the defect's default (the area and
  location no longer repeat — they are the area inspection's). Wanted later. Needs a platform
  addition: a question's starting value from an expression. None exists.
- **A signature** at Finish Inspection — a confirmation stands in for now.
- **Cards** for findings in place of the `RecordList`.
- **Refining the master data** — more defects, their default categories, and
  how code references are cited for an existing house.
- **The report** — producing it is [Part 2](#part-2--after-inspected), and
  its structure is settled there (2026-11-22). Sections 14 Timber Pest
  Findings and 15 Conducive Conditions are **dropped** (2026-10-11; the firm
  does no timber pest inspections).
- **Recommendations per finding** — not wanted (2026-10-11); advice goes in the
  comments.
- **Cost estimates** — none.
- **Timber pest inspections** (AS 4349.3) — not offered; timber pest defects are
  ordinary defects.
- Mandatory and Independent Stage Inspections.

## Open

- **Where findings go is not obvious** (2027-01-02). The user looked for Add Finding among
  the job's activities; it is a button on an area inspection, since a finding belongs to
  one. Suggested, not decided: a line of hint text on the Job page, or an Add finding button
  there.
- **Expiry takes effect mid-morning, not at midnight** (found 2026-10-11).
  Scripts compare dates in UTC, so a record with an expiry date of 11 October
  stops being offered at 11:00 on 11 October in Melbourne (10:00 outside
  daylight saving). The platform has no operation time zone for a script to
  ask. Raised as a platform gap, not worked around. **A time zone per
  operation is now direction** (2026-11-23, BLUEPRINT *Operation time zone*),
  agreed for Part 2's report; it fixes this too.
- **Code references on old findings.** The report reads a finding's code
  references through the mapping, so changing the mapping later changes what an
  old report would cite. Whether a finding keeps its own copy.
- **Loading the sample data** — entered through the admin activities; how to
  bulk-load it is not settled. Nothing may be seeded.

---

## Part 2 — after Inspected

Added 2026-10-10. Builds on Part 1 unchanged except where *Changes to Part 1*
says otherwise. Ids are proposals, as above.

Part 2 needs five platform additions, recorded as direction in the blueprint
([Documents and email](../../../docs/BLUEPRINT.md#documents-and-email--pdfs-built-email-direction-agreed-2026-10-10),
[Operation time zone](../../../docs/BLUEPRINT.md#operation-time-zone)):
real email delivery with attachments, a service that turns an HTML template
into a PDF, a service saving a file onto a record from the server, a page
component that opens a file saved on a record, and a **time zone per
operation** (2026-11-23), so the dates and times the PDF prints are
Melbourne's, not UTC. None is built. Each needs its own platform spec before
Part 2 is built.

**Cold review, 2026-11-23** — Part 2 was reviewed again after the two levels,
the quote record, live roles and the report's structure; the user accepted
Claude's resolutions to all 18 findings. They are folded in below, each marked
(2026-11-23).

**To rework before Part 2 is built** (2026-12-29): the quote record it puts
payments on is gone. Payment fields and Record Payment (`act_pay_quotes`) can go
on the job, since inspectors now have a page of their own that leaves them out;
the quoted amount is read from the job's enquiry; and the customer's name and
email come from the job's customer. Quote can no longer run once there is a job.
Wherever `rt_quotes`, `act_update_quotes` or the job's `customer_email` is named
below, read it so.

### The job's life, continued

| Status | Reached by |
| --- | --- |
| Inspected | Finish Inspection (Part 1), or Reopen Report |
| Report Ready | Finalise Report |
| Awaiting Payment | Send Report Ready |
| Paid | Record Payment |
| Cancelled | Cancel Job — from any status except Cancelled and Paid |

### The steps

1. **Review — status stays Inspected.** The inspector reviews their own report.
   Area inspections and findings can still be added, changed and removed.
2. **Finalise Report → Report Ready.** The before hook repeats Finish
   Inspection's checks, since review can undo them (2026-11-23); the after hook
   gathers the job, its area inspections and their findings, has the report
   made into a PDF and saves the PDF on the job. Changes after this need
   Reopen Report.
3. **Reopen Report → Inspected.** Allowed in Report Ready and Awaiting Payment.
   The job goes back to review; Finalise Report makes the PDF again. Payment
   can be recorded only once the job is back in Awaiting Payment, so Send
   Report Ready runs again and the customer gets the payment request again —
   even if they have already paid. That is why only an Admin reopens from
   Awaiting Payment (2026-11-23).
4. **Send Report Ready → Awaiting Payment.** A manual step — it never follows
   Finalise Report on its own. Emails the customer that the report is ready and
   that payment is due, with the amount (the quote's `quoted_amount`), the
   firm's bank details, and the job number to quote as the payment reference.
5. **Record Payment → Paid.** Runs **on the job's quote record**, not the job
   (2026-11-23): payment is money, and the quote is the record only Admins
   read. Captures the amount, the date and the bank's reference for the
   payment. If the amount differs from the quoted amount, a reason is
   required. Its after hook sets the **job** to Paid — a hook writes another
   record directly once inside an activity run — and the report is emailed
   to the customer with the PDF attached.

**When an email fails**, the platform records it (EMAIL_SERVICE, 2026-12-24 —
this paragraph said until then that a failure might reach only the server
log): every email is a row with its outcome, shown on the job and, problems
first, to operation admins (EMAIL_SERVICE Parts 3–4, not built yet).
Follow-up is still human: an admin downloads the PDF from the job and sends
it from their own email.

### Emails

**For the MVP both come from one Fluxus address, under the org's name**, and
replies go where the hook says (`replyTo` — the firm's contact email)
(EMAIL_SERVICE, 2026-12-24). The firm's own domain — set up once per firm, the
firm adding the provider's DNS records (2026-11-23; it was a `sender_email`
field on firm details, which let anyone editing that record pick the sender)
— is later direction (BLUEPRINT *Documents and email*).

| Sent by | To | Says | Attachment |
| --- | --- | --- | --- |
| Send Report Ready | `customer_email` | the report for the address is ready; the amount due; BSB, account number and account name; how to pay | — |
| Record Payment | `customer_email` | payment received; the report is attached | the job's `report` |

Both are called in the after hook **without `queue`** —
`services.notify.email({ to, subject, body, replyTo, attachments })` is sent
once the activity is saved, by itself, and `queue` on it is refused
(EMAIL_SERVICE, 2026-12-24; until then this said both were `queue`d). Exact
wording, and how each fits its activity, are settled when built.

### The report

- **The template belongs to the solution**, not to an operation: HTML and CSS
  with Handlebars placeholders, written by hand. Claude writes the first one
  once the model exists in the Console. It lives in the database, never in the
  repo. **How a solution stores it is open** — records belong to operations, so
  a template is a new kind of solution content, a platform decision left to the
  PDF service's spec. A hook cannot look a template up (scripts see only
  `context`, `attributes`, `records` and `services`), so **the hook names the
  template — by the job type — and the service refuses when there is none**
  (2026-11-23).
- **Operation-specific details** — the firm's name, logo and contacts, the
  owner's sign-off, the bank details — come from the operation's firm details
  record and are passed in with the data.
- **The data** Finalise Report passes: the job's attributes, its inspector,
  the firm details, the defect counts, and its area inspections in the areas'
  `sequence` order, each with its findings, and each finding with the defect's
  code references (through the defect ↔ code reference mapping). Where it is
  hard (2026-11-23):
  - **The counts are worked out again** in the hook, by the same rule as the
    Job page's summary line — category name, and the expired "Safety hazard"
    category counting as a safety hazard. `act_summarise_findings` returns one
    line of text, not numbers. The Summary's list of safety hazards follows
    the same rule.
  - **Nesting needs named functions.** The DSL cannot append to a list, and a
    `select` cannot hold a reverse reference, so an area inspection's findings
    and a finding's code references are each gathered by a named function
    called from a `select` alias — the way `findingCount` works.
  - **Only unexpired code references print** (2026-11-23) — an unexpired
    mapping to an unexpired code reference, as the pickers offer. Changing the
    mapping later changes what a re-made report cites (*Open*, Part 1).
  - **The data's shape** — the names the template's placeholders read — is
    the contract between hook and template. It is written here before the
    build, once the PDF service's spec says how a template receives its data.
- **Dates and times print in the operation's time zone** (2026-11-23) —
  `inspected_at` and the sign-off date. Without it they print in UTC, so a
  report finalised before 10–11am in Melbourne would carry yesterday's date.
- **The PDF** is saved on the job's `report` attribute, replacing any earlier
  one.

#### The report's structure (settled 2026-11-22)

The user's answers, with a stage inspection report the firm issued as the
reference for the firm's details and the sign-off. It replaces "sections 11–16
later": every section the user listed is here, except 14 and 15, which were
dropped on 2026-10-11.

**On every page:** the firm's logo and name at the top; the job number and
"Page X of Y" at the foot.

1. **Front** — the title (the job type: "Pre-Purchase Inspection Report");
   issued to: the customer's name and email; the property address; the job
   number; the inspection date and time (`inspected_at`, not the scheduled
   time); inspected by: the job's inspector.
2. **Summary**, also at the front — the counts (major defects, minor defects,
   safety hazards); each safety hazard listed with its area, location and
   defect; the overall condition and the overall assessment (Assessment). It
   stands in for the list's Conclusion (11) and Overall Assessment (16).
3. **Property and inspection information** (12) — the property facts, weather,
   access and the pre-start checklist.
4. **Access and restrictions** (13) — every area inspection that could not be
   fully inspected: those with outcome Cannot inspect or with a restriction
   entered, each with area, location, outcome and restriction.
5. **The areas** (1–10), in order — **every area inspection gets a line**,
   whatever its outcome: area, location, outcome, restriction, comments. Under
   it, its findings: defect, category, safety hazard, comments, and the
   defect's code references with the **full extract** — source, clause, title,
   extract and the attribution CC BY material requires.
   **Photos** sit with their area inspection or finding, sized so **two fit on
   a page**.
6. **Scope, limitations and terms** — Claude drafts the wording; it is printed
   **marked DRAFT** until the firm replaces it.
7. **Sign-off** — the **owner**, for the firm, whoever inspected: name, email,
   building practitioner registration category and class, and the date the
   report was finalised. **No signature** for now — added later.

"Inspected by" and the sign-off are different people unless the owner did the
inspection; the owner is then also an ordinary inspector record, assigned like
anyone else.

**No legislation header.** The reference report carries "Building Act 1993
s34 & 35 / Regulation 173"; it is a stage inspection report issued to a
building surveyor, and the user agreed the header stays off the pre-purchase
report. (That those sections govern stage inspections and not pre-purchase
reports is Claude's understanding, not checked.)

### Record types — Part 2

`rt_jobs` gains:

| Attribute | Type | Notes |
| --- | --- | --- |
| `inspected_at` | datetime | when the inspection took place; captured at Start Inspection and in Inspection Details, required in both (2026-11-23) |
| `report` | file, single, PDF | set by Finalise Report |

`rt_quotes` gains — **on the quote, not the job** (2026-11-23): inspectors
read jobs, and the quote was split out so an inspector never sees the money.

| Attribute | Type | Notes |
| --- | --- | --- |
| `amount_paid` | decimal, 2 places | captured at Record Payment |
| `paid_on` | date | captured at Record Payment |
| `payment_reference` | text | the bank's reference for the payment, captured at Record Payment; the customer is asked to quote the job number (2026-11-23) |
| `payment_difference_reason` | text, multiline | required when `amount_paid` ≠ `quoted_amount` |

#### `rt_firm_details`

One record per operation, maintained by the firm. Create refuses a second
(2026-11-23); the hooks read the one there is.

| Attribute | Type | Notes |
| --- | --- | --- |
| `firm_name` | text | |
| `logo` | photo, single | top of every report page (2026-11-22) |
| `postal_address` | text, multiline | (2026-11-22) |
| `phone` | text | (2026-11-22) |
| `contact_email` | text | the firm's address for customers, not the sender (2026-11-22) |
| `owner_name` | text | the report's sign-off (2026-11-22) |
| `owner_email` | text | the report's sign-off (2026-11-22) |
| `owner_registration` | text | building practitioner registration category and class, e.g. IN-L 40508 (2026-11-22) |
| `bsb` | text | |
| `account_number` | text | |
| `account_name` | text | |

The fields dated 2026-11-22 are new with the report's structure; their ids are
proposals, like every id here. `sender_email` is gone (2026-11-23, *Emails*).

#### Report template — solution content, not a record type

A template is the HTML for one job type — Pre-Purchase Inspection. How it is
stored and named is the PDF service's spec (2026-11-23; a table of its fields
stood here, setting a structure the blueprint leaves open).

### Workflows — Part 2

#### Changes to Part 1

**Only the status part changes** (2026-11-23); every other part of each
condition stays as built — the assigned inspector or an Admin, an Admin only,
Remove Area Inspection's "no findings", Add Finding's "the outcome is
Inspected – defects". *Where* says where the status check lives: the
availability condition, or — for the two CREATEs, which run with no record —
the before hook, against the job named.

| Activity | Status was | Status now | Where |
| --- | --- | --- | --- |
| `act_cancel_jobs` Cancel Job | not Cancelled or Inspected | not Cancelled or Paid | condition |
| `act_add_area_inspections` Add Area Inspection | the job In Progress | the job In Progress or Inspected | before hook |
| `act_update_area_inspections` Update Area Inspection | the job In Progress | the job In Progress or Inspected | condition |
| `act_remove_area_inspections` Remove Area Inspection | the job In Progress | the job In Progress or Inspected | condition |
| `act_add_findings` Add Finding | the job In Progress | the job In Progress or Inspected | before hook |
| `act_update_findings` Update Finding | the job In Progress | the job In Progress or Inspected | condition |
| `act_remove_findings` Remove Finding | the job In Progress | the job In Progress or Inspected | condition |
| `act_update_jobs` Inspection Details | In Progress | In Progress or Inspected | condition |
| `act_assess_jobs` Assessment | In Progress | In Progress or Inspected | condition |
| `act_update_quotes` Quote (on the quote record since 2026-10-12) | the job not Cancelled or Inspected | the job not Cancelled, Inspected, Report Ready, Awaiting Payment or Paid | condition |

**The inspection date** (the user's ruling, 2026-11-23): Start Inspection
(`act_start_jobs`) also captures `inspected_at`, required; Inspection Details
(`act_update_jobs`) carries it too, required there as well, so it can be
corrected but not cleared. Jobs started before it have none; Finalise Report
refuses until it is filled in.

#### `wf_jobs` gains

| Activity | Display name | Kind | Captures | Allowed when | Status after |
| --- | --- | --- | --- | --- | --- |
| `act_finalise_jobs` | Finalise Report | UPDATE | — | Inspected; the assigned inspector or an Admin | Report Ready |
| `act_reopen_jobs` | Reopen Report | UPDATE | — | Report Ready — the assigned inspector or an Admin; Awaiting Payment — an Admin | Inspected |
| `act_notify_jobs` | Send Report Ready | UPDATE | — | Report Ready; an Admin | Awaiting Payment |

"The assigned inspector or an Admin" is Part 1's expression; "an Admin" is
`'role_admin' in context.user.roles` (2026-11-23 — roles are live).

- **Finalise Report**'s before hook refuses (2026-11-23), naming what is
  missing, when: an area has no area inspection, the Assessment is not done,
  a required property fact is blank — Finish Inspection's checks again, since
  review can undo them — `inspected_at` is blank, or there is no firm details
  record. The service refuses when there is no template for the job's type.
- **Finalise Report's PDF is made in the after hook, called and waited for —
  never `queue`d** (2026-11-23). Then a failed conversion or save fails the
  hook: the hook's changes are undone, so the job stays Inspected with no PDF.
  Nothing of the run is kept — no Finalise Report entry either — and the
  person sees "Finalise Report could not be completed: … Nothing was changed."
  (revised 2026-12-21: an activity run is all or nothing,
  FILES_AND_AUTOMATION_ENTRIES 4.1; the 2026-12-14 wording kept the entry).
  `queue`d, the job would reach Report Ready with no PDF. The cost:
  the activity run's transaction stays open while the converter works —
  passed to the PDF service's spec.
- **Send Report Ready** refuses when there is no firm details record or its
  bank details are blank (2026-11-23).

#### `wf_quotes` gains (2026-11-23)

| Activity | Display name | Kind | Captures | Allowed when | Job status after |
| --- | --- | --- | --- | --- | --- |
| `act_pay_quotes` | Record Payment | UPDATE | amount, date, reference, difference reason | the job Awaiting Payment; an Admin | Paid |

Its before hook refuses when the amount differs from `quoted_amount` and no
reason is given; the refusal names the quoted amount. Its after hook sets the
job to Paid and sends the email with the report (`services.notify.email`,
no `queue` — EMAIL_SERVICE). It was `act_pay_jobs` on
the job until the review.

#### Firm details

Three activities (2026-11-23; "the same three as the master data" was wrong —
master data has four): `act_create_firm_details` (refuses when the operation
already has one), `act_update_firm_details` (was `act_modify_firm_details`;
one verb for edits), `act_list_firm_details`. All Admin only.

### Roles — Part 2

Roles are live (2026-11-23; this section said they were ignored). Who may run
each new activity is in its *Allowed when*. Admin reads firm details; the
Inspector role does not need to. Quotes stay Admin-only to read, so the
payment fields are too.

### Apps — Part 2 (2026-11-23)

The server offers through an app only the activities on that app's list, so
nothing new appears until it is added:

- **The Job app** lists Finalise Report, Reopen Report and Send Report Ready;
  the app the Quote tab's record runs through lists Record Payment.
- **Firm details** is its own app in the operation's apps list — Admin's —
  with a menu item, listing its three activities.

### Pages — Part 2

- **Job** — opens the report through the new file component. The Quote tab
  shows the payment details — blank until paid — and Record Payment.
- **Firm details** — a list page like the master data's (2026-11-23): the
  one record with Update on its row, and Create, which refuses a second. A
  page about one record needs its id in the address, and nothing would supply
  it.

### Decided while writing — check these (Part 2)

Claude's calls, not discussed:

- Add Finding, as well as Update Finding, is allowed during review.
- The area inspection actions are allowed during review as the finding
  actions are — brought in line on 2026-11-22, when Part 2 was updated for the
  two levels (area inspections, 2026-10-12).
- Quote is not allowed from Inspected on — the price is fixed once the report
  exists.
- Send Report Ready and Record Payment are Admin only.
- ~~The sender address sits on the firm details record.~~ Reversed
  2026-11-23: set up once per firm with the domain (*Emails*). Claude's
  recommendation; the user asked what the sender was and did not object.
- A template is chosen by the job's type.
- (2026-11-23, the cold review — the user accepted all of these) Payment on
  the quote record; Finalise and Reopen from Report Ready the assigned
  inspector's or an Admin's, Reopen from Awaiting Payment an Admin's; only
  unexpired code references print; firm details as a list page with one
  record; Finalise refuses a blank `inspected_at`; a time zone per operation.
- (2026-11-23) The payment reference: the customer quotes the job number;
  Record Payment captures the bank's own reference.
- Reopen Report keeps the old PDF until Finalise Report replaces it.
- The sign-off date is the day Finalise Report ran (2026-11-22).
- The firm's contact email is its own field, apart from the no-reply sender
  and the owner's email (2026-11-22).

### Out of Part 2

- A signature on the report — the owner's sign-off is printed without one
  for now (2026-11-22).
- The Mandatory and Independent Stage Inspection reports, and their
  legislation header.
- Anything built to follow up a failed email — handled by hand (the failure
  itself is recorded and shown — EMAIL_SERVICE).
- Sending Report Ready automatically.
- A page used as the report template — templates are hand-written HTML.

### Open — Part 2

- ~~The payment reference~~ — settled 2026-10-11: the **job number**, quoted
  by the customer; Record Payment captures the bank's reference (2026-11-23).
- **The report data's shape** — see *The report*.
- **A job's own time zone**, for an operation working across zones — the
  inspection's place is what counts. Not needed while each firm works in one
  state.
- **Photos in the PDF.** The converter has to reach them: short-lived links or
  embedded in the HTML. Settled in the PDF service's spec.
- **Where the template is stored** in the solution — see *The report*.
- **Saving the PDF from the server.** `attachments` and the storage limit
  count only files captured by an activity — part of the server-side file save
  addition.
