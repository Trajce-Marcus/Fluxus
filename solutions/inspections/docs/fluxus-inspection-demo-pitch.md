# Fluxus inspection demo pitch

> **Internal note.** Written 2026-12-23 against
> [TARGET_FEATURES.md](TARGET_FEATURES.md), not against what is built. Much of
> this is not built yet. In particular, "describe your process and Fluxus
> builds it" is the AI-building direction, not a current feature. Results are left as `[placeholders]`, to be filled only from
> real, measured jobs. Confirm "The problem" with Nick before publishing.
> Don't publish until the claims are true.

---

## A small inspection business with a big appetite

*How Specialised Building Inspections, a Melbourne business,
runs enquiries, bookings, inspections, reports and customer billing on
Fluxus. Automated workflows and AI handle the routine work, and Nick, the owner, steps in only where
needed.*

---

### The problem

Nick's business runs on email, spreadsheets, file folders, paper, text
messages, phone calls, and follow-ups of every kind.

Nick is the owner, an inspector and the whole office: taking the enquiries,
writing the quotes, booking the jobs, sharing them out between two inspectors,
compiling and checking the reports, sending the bills and chasing the
payments. Each of those lives somewhere different, and Nick is what holds them
together.

Every hour spent on the office side is an hour not spent inspecting. And the
office side never stops. An enquiry arrives by email missing half of what's
needed, so Nick writes back to ask. A quote goes out, and the booking is
confirmed by phone. A buyer texts to move the time, which means checking two
calendars. While Nick is in a roof space, the phone rings and goes
unanswered. Reports get compiled at night, with the photos, notes and
sketches collated by hand from folders and paper, and the second inspector's
reports need checking too. The invoices go out after that, and the payments
are followed up after that.

None of it is hard. There's just a lot of it, and it all runs through one
person. Nick can't take on any more jobs: more inspections would mean more
office work, and there's no time left for it. Meanwhile the customer, often a
buyer with a contract deadline, waits at every step.

---

### The approach: the process comes first

Fluxus cuts all of that down to one system, built from how Nick's business
actually works: the jobs, the customers, the inspectors, the steps a job goes
through, and who is allowed to do what at each step. That process is set up
once in Fluxus. The customer portal, the inspection app and Nick's own
screens are all built on that one description.

Four things follow from that:

- **Everyone works on the same job.** The customer, the inspector on the job
  and Nick see the same job, each through their own screens. Nothing is
  copied between emails, spreadsheets and folders, so nothing goes out of
  step.
- **Every change goes through a defined step.** Nothing about a job changes
  except through a named step, such as booking, accepting a quote, assigning
  an inspector, completing an inspection, approving a report or paying. Each
  step checks who may take it and when, and each one is recorded.
- **Each person sees their own part.** Customers see their own jobs.
  Inspectors see the jobs assigned to them. Nick sees everything.
- **The process can change without a rebuild.** When Nick changes a rule,
  such as how late a booking can be moved, the change is made to the process
  and every screen follows.

---

### How a job runs

#### 1. The enquiry

The customer enquires through a web form, not by email. The form captures the
main details, including the customer's own notes. AI then checks that it all
makes sense and is complete, and asks the customer about anything that
doesn't, before the enquiry is submitted.

If the job fits Nick's pricing rules, a quote is produced straight away and
the customer can lock it in and book a time on the spot, with whichever
inspector is free. Nick isn't involved. Enquiries that don't fit the rules go
to Nick, with the AI's notes on why.

#### 2. The customer's portal

Once booked, the customer gets a link to their own portal. It shows the job,
the quote, the booking, what they owe and everything that happens next. They
get an alert at each change, such as quote ready, booking confirmed or report
ready. They can change their booking or details, and chat with the business
at any point. The conversation stays with the job instead of in a text
thread.

#### 3. Changes

Customers change their own bookings and details through the portal. The AI
applies Nick's rules: whether the change is within the allowed timeframe,
and whether the new time fits an inspector's calendar. If it does, it's done.
If it doesn't, or if a cost is involved, it goes to Nick with the details
already gathered.

#### 4. On site

The inspector works through the inspection on a phone or tablet in a set
order, area by area. Common defects are listed, so recording one is a tap,
not a paragraph. Notes, photos, sketches and voice recordings are added along
the way, against the area they belong to.

Both inspectors work the same way, from the same defect list, so every
inspection is recorded to the same standard whoever does it.

When the inspection is marked complete, the AI checks what was recorded
before the inspector leaves the property. It flags things such as an area
with no entries, a defect with no photo, or a note that contradicts a
recorded finding.

#### 5. The report

The AI puts together the final report from the inspector's entries, photos,
sketches and transcribed voice notes. Nothing is collated by hand. It
references the relevant building codes from Nick's own vetted list of
defects and code references, so nothing is cited from guesswork.

A second AI then reviews the report. Nick decides how much personal review
each report gets: every report, or only reports where the review found an
issue. Nick also decides what counts as an issue, and can change that at any
time.

#### 6. Customer billing and delivery

The quote the customer locked in at enquiry becomes the bill. Nothing has to
be retyped into a spreadsheet. Any agreed extra, such as a cost from a
booking change, is added to the same job.

When the report is ready, the customer is told and can preview it. They
settle their account in the portal, and the full report is released to view
and download. A receipt stays with the job.

Nick sees what's paid and what's owing across every job without chasing
anyone. The report is the reason to pay, so payment arrives when the work is
delivered, not weeks later.

Everything stays in the customer's portal, along with every other inspection
they've had with the business.

---

### Where Nick fits

Every step follows the same order:

1. **Fixed rules first.** Anything Nick can state as a rule, such as pricing,
   booking windows or required details, is handled by the rule.
2. **Then AI,** for what rules can't settle: reading an enquiry, checking an
   inspection, writing and reviewing a report.
3. **Then Nick,** when the AI can't resolve something, when money is
   involved, or when Nick has asked to look.

Each handover to Nick is recorded, with the reason. Over time Nick can see
where the time actually goes, and decide whether a rule, the AI or Nick
should handle each kind of case.

---

### What Nick gets

- **Room for more jobs.** Nick was at capacity. With the office side running
  on its own, the same two inspectors now handle `[n]` more jobs a week.
- **Time back for inspecting.** `[n]`% of jobs need nothing from Nick between
  enquiry and payment, except the inspection itself when it's Nick's job.
- **No more collating by hand.** Photos, notes and sketches are captured on
  site against the area they belong to, and the report is put together from
  them.
- **Speed for the customer.** Quotes and bookings at enquiry time, not after a
  round of emails. Reports back in `[time]`.
- **Paid on delivery.** No invoices to write and no payments to chase.
- **One standard across both inspectors.** Every inspection follows the same
  structure, every defect comes from the same list, and every report is
  reviewed.
- **A full record.** Every step on every job is recorded: who did it, when,
  and what changed. This covers the customer, both inspectors and the business
  alike.
- **Customers who come back.** Each customer has a portal holding every
  inspection and every receipt.

---

### Built on Fluxus

Nick's inspection system wasn't written as custom software. It's a solution
built on Fluxus, implemented over six weeks.

With Fluxus, a business sets out its work once: its jobs, its steps and its
rules. Fluxus runs it: sign-in and access, the workflows, the AI checks, and a
record of everything that happens.

Nick's inspection business is just one example. If your business is held
together by email, spreadsheets and phone calls, do what Nick did.

---

### Spoken version (about 75 seconds)

> Every business runs on a process. Most software makes you bend yours to fit
> it.
>
> Fluxus works the other way. You describe how your business works, and Fluxus
> becomes that system.
>
> Take Nick, who owns a small building inspection business and inspects too.
> It ran on email, spreadsheets, paper and phone calls. Now a customer
> enquires online. AI checks the details, asks what's missing, quotes, and
> books the job with a free inspector. The customer follows everything from
> their own portal, and can reschedule themselves.
>
> On site, the inspector works through a set checklist, adding photos,
> sketches and voice notes. AI checks the inspection before they leave,
> writes the report with building code references, and a second AI reviews
> it. Nick decides when to look too.
>
> The customer previews the report, settles their account, and downloads it.
> No invoices, no chasing. Every job stays on record.
>
> Rules first, then AI, then people, only where they're needed.
>
> One system, every step recorded.
>
> Fluxus. Your process, running itself.
