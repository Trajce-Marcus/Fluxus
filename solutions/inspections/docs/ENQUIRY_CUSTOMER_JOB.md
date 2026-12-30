# Enquiry, customer and job — build spec (step 1)

Written 2026-12-29; cold-reviewed the same day, its findings folded in.
**Built 2026-12-29** into `inspections-dev` and cold-tested: one divergence, a
space typed around the email on the public form making the same person another
customer, fixed in the platform (the confirmed email is what is saved). Step 1 of the redesign in
[SPEC](SPEC.md), *Enquiry to job — the redesign*, which holds the reasons and
the user's rulings; this says exactly what changes. It is configuration only:
the model, pages, apps and menu of the solution `inspections` and its operation
`inspections-dev`. No platform code.

**Changed the same day, after the user tried it in a browser** — [SPEC](SPEC.md)
is the current design, and what follows is as first built: a required Service on
both enquiry forms, which becomes the job's type; a Customer page; the public
page says what happens next once the form is sent, and no longer offers another
enquiry; the code is asked for in its own dialog (the platform's).

## 1. What it does

- The quote record goes; the enquiry holds its price.
- A customer record is made when a quote is accepted, and the job points to it.
- An Admin can requote until the customer answers; the customer can decline,
  with a reason.
- Quote and Requote email the customer.
- Inspectors get their own job list and job page, never sent the quote.
- "Request a Quote" becomes "Enquiry".

Not in this step: a customer login, the portal, the acceptance email, booking,
emails to the office.

## 2. What is live now (read 2026-12-29)

- `rt_quotes` holds the price; `act_update_quotes` can change it after
  acceptance.
- **Inspectors are sent the price.** `act_get_job_page` returns
  `quoted_amount` and `quote_notes`, and the app it serves is open to
  `role_inspector`. GETs are not filtered by read access, so `rt_quotes` being
  Admin only does not stop it.
- An inspector is offered Schedule: it has no role condition, and the Jobs and
  Job apps list it.
- 11 jobs, 11 quotes, 1 enquiry, 41 area inspections, 23 findings.

## 3. Records

**`rt_customers`** — new. Name "Customers", workflow `wf_customers`, read by
`role_admin`.

| Field | Type | Notes |
| --- | --- | --- |
| `name` | text | from the enquiry |
| `email` | text | from the enquiry, in small letters; the customer's identity |
| `status` | text | Active or Inactive; set by hooks only |

**`rt_enquiries`** — loses `quote`; gains:

| Field | Type | Notes |
| --- | --- | --- |
| `source` | text | Customer (the public page) or Office; decides what the quote email tells them to do |
| `customer` | ref → `rt_customers`, shows `name` | set when it is entered if the email is a customer's; Accept Quote sets it on **every** enquiry with that email |
| `quoted_amount` | decimal | the latest price |
| `quote_notes` | text | the office's; never shown to the customer |
| `decline_reason` | text | |

**`rt_jobs`** — loses `quote`, `customer_name`, `customer_email`; gains
`customer` (ref → `rt_customers`, shows `name`). Read access unchanged.

**`rt_quotes`** — deleted, with `wf_quotes` and `act_update_quotes`.

New attribute: `decline_reason` (text, multiline, label "Reason").
`access_email`'s description, shown on the public form, says "a link to your
enquiry" instead of "request".

## 4. Enquiry activities

Status: New → Quoted → Accepted or Declined; Cancelled from New or Quoted.
Accepted, Declined and Cancelled are final.

| Activity | Name | Kind | Captures | Who, when |
| --- | --- | --- | --- | --- |
| `act_submit_enquiries` (replaces `act_request_enquiries`) | Submit Enquiry | CREATE | customer name, `access_email`, address (required); details, photos | the public page |
| `act_create_enquiries` | Create Enquiry | CREATE | unchanged | Enquiries page |
| `act_quote_enquiries` | Quote | UPDATE | quoted amount (required), quote notes | Admin, New |
| `act_requote_enquiries` | Requote | UPDATE | the same | Admin, Quoted |
| `act_accept_enquiries` | Accept Quote | UPDATE | — | Admin or the customer, Quoted |
| `act_decline_enquiries` | Decline Quote | UPDATE | decline reason (required) | Admin or the customer, Quoted |
| `act_cancel_enquiries` | Cancel Enquiry | UPDATE | unchanged | Admin, New or Quoted |

**Inactive customers.** Every one of these except Cancel Enquiry refuses when
the enquiry's email is an inactive customer's. Staff are told to reactivate the
customer; the public page says "We cannot take this from you online. Please
contact us." Cancel is left open so the office can close what is outstanding.
**A job already made is not stopped** by its customer becoming inactive.

**Accept Quote links all of the customer's enquiries** to them, not only the one
accepted (the user, 2026-12-29): they are sent to the portal, so everything they
asked for must be there. An enquiry entered later is linked as it is entered.

**The quote emails** are one paragraph, because a script's text cannot hold a
line break:

> Hello Ann. Your quote to inspect 1 A St is $450. To accept or decline it, open
> the link in the email we sent you when you made your enquiry.

An enquiry the office entered ends "To accept or decline it, please contact
us." A requote says "We have changed your quote to inspect 1 A St. It is now
$400." Line breaks are step 2's, before the acceptance email needs paragraphs.
A function, `price`, writes the amount: $450, or $450.50 with cents.

A failed email does not undo the quote; it shows in the Console's Messages.

## 5. Customer activities

| Activity | Name | Kind | Who, when |
| --- | --- | --- | --- |
| `act_deactivate_customers` | Deactivate Customer | UPDATE | Admin, Active |
| `act_reactivate_customers` | Reactivate Customer | UPDATE | Admin, Inactive |
| `act_list_customers` | List Customers | GET | the Customers page |

Nothing creates a customer directly, or edits a name or email, in this step. A
list draws its row buttons without asking which are available, so both show on
every row and the wrong one is refused when clicked (accepted by the user).

## 6. Job activities

- `act_list_jobs` — every job; its inspector filter goes, as only Admins reach
  it. `customer_name` comes from the customer.
- `act_get_job_page` — the customer from the customer record; the price and
  quote notes from the enquiry.
- `act_list_inspector_jobs` — new: the jobs assigned to the person signed in.
- `act_get_inspector_job_page` — new: what `act_get_job_page` returns **without
  the quote**, only for a job assigned to the person signed in.
- Schedule, Cancel Job and the inspection steps do not change. **Inspectors
  lose Schedule**, because their app does not list it: booking is the office's.

## 7. Pages

| Page | Change |
| --- | --- |
| `pages/submit-enquiry` | replaces `pages/request-quote`. Same layout; "enquiry" wording throughout; Accept Quote and Decline Quote while Quoted; words for Declined |
| `pages/enquiries` | adds a Source column; price from the enquiry |
| `pages/enquiry` | the quote section reads the enquiry; its separate quote actions slot goes, since Quote and Requote are the enquiry's own actions; adds source, customer status, decline reason |
| `pages/customers` | new: name, email, status, with Deactivate and Reactivate on each row |
| `pages/jobs` | unchanged but for its data |
| `pages/job` | customer from the customer; the Quote tab shows the price and has no actions |
| `pages/inspector-jobs` | new: Jobs without the Inspector column, titled My Jobs |
| `pages/inspector-job` | new: a copy of `pages/job` without the Quote tab, its record read by `act_get_inspector_job_page` |

The public page's words, by status:

| Status | Text |
| --- | --- |
| no enquiry yet | Tell us about the property you would like inspected. When you send the form, we email you a code to confirm your email address, then a link to your enquiry. Use the link to see your quote and accept or decline it. |
| New | We have your enquiry and are preparing your quote. We will email you when it is ready. |
| Quoted | Your quote is ready. You can accept or decline it below. |
| Accepted | Thank you, your quote is accepted. (Until 2026-12-31 it went on: We will contact you to book the inspection.) |
| Declined | You declined this quote. Thank you for letting us know why. |
| Cancelled | This enquiry has been cancelled. |

Its buttons read "Make an enquiry" and, on an enquiry, "Make another enquiry".

**Page lists** (`wf_app_pages_…`): `submit_enquiry` — submit, accept, decline,
its GET. `enquiry` — quote, requote, accept, decline, cancel, its GET.
`customers` — the three in §5. `inspector_jobs` — its GET. `inspector_job` —
Start Inspection, Inspection Details, Assessment, Finish Inspection, the three
area inspection activities and their list, `act_summarise_findings`, its GET.
`job` — loses `act_update_quotes`.

**Record types' workflows**: `wf_enquiries` lists the seven in §4,
`act_list_enquiries`, `act_get_enquiry_page` and `act_get_submit_enquiry_page`;
`wf_jobs` gains the two inspector GETs; `wf_customers` lists the three in §5. A
page whose record GET is not in its record type's workflow cannot be published.

Each new page's default roles are its app's roles in §8.

## 8. Apps and menu

| App | Page | Roles |
| --- | --- | --- |
| Online Enquiry — the existing Request a Quote app, changed, so its address stays. A customer can see this name in an email; the office's app is already Enquiry | `pages/submit-enquiry` | Public user |
| Customers — new | `pages/customers` | Admin |
| Jobs | `pages/jobs` | Admin (was Admin, Inspector) |
| pages/job | `pages/job` | Admin (was Admin, Inspector) |
| My Jobs — new | `pages/inspector-jobs` | Inspector |
| Inspector Job — new | `pages/inspector-job` | Inspector |

Links between them: My Jobs' `jobLinkId` → Inspector Job; Inspector Job's
`areaInspectionLinkId` → the area inspection app, as the Job app's does. The
Area Inspection and Finding apps stay shared; neither returns the quote.

Menu: Customers after Enquiries, My Jobs after Jobs. Someone holding both roles
sees both.

## 9. Applying it

A one-off script, not kept, in one transaction, rehearsed first on a copy. Live
changes the user made in the Console are kept: only what is named here is
written. In order:

1. Show the user the list of what will be deleted, and wait for a yes.
2. Delete all findings, area inspections, jobs, quotes and enquiries of
   `inspections-dev`, with their reporting rows; their public access rows go
   with them. Master data, inspectors, apps and users stay. Job numbers start
   again at J-0001. The deleted records' photo files stay in storage, and
   emails already sent about them stay in the Console's Messages (the user). The
   script deletes directly, outside any activity: test data, on the user's word.
3. Publish a last version of `pages/request-quote` with no list and no record
   GET, then delete its draft. Until then the platform refuses to drop its
   list. The path still counts as a published page afterwards.
4. Save the whole model in one write, removals included. Removed:
   `rt_quotes`; `wf_quotes`, `wf_app_pages_request_quote`;
   `act_request_enquiries`, `act_get_request_quote_page`, `act_update_quotes`.
   A half-way model is refused, as the old activities name `rt_quotes`. Read
   the live model just before, change only what is named here, and write that.
5. Save and publish the pages; then the apps; then the menu. Each checks the one
   before.

Between steps 3 and 5 the public page does not work, so all of it is one
transaction if the save functions allow it; otherwise in one sitting.

## 10. Known and accepted, or for the review to weigh

- **A price that changes while the customer is looking.** If an Admin requotes
  while the customer has the page open, Accept Quote accepts the new price,
  which they have not seen. The activity history shows the order.
- **Two acceptances at the same instant** could make two jobs, as today, or two
  customers from two enquiries with one new email: the condition is checked
  before the run, and nothing locks the enquiry.
- **An enquiry the office types wrongly is cancelled and entered again** (the
  user: enquiries should come through the public page, and correcting them is
  not to be made easy). Nothing checks the email it is given. Accepted with a
  wrong email, its customer cannot be corrected.
- The enquiry link lapses 30 days after its last use. After that only the
  office can record the answer.
- An inspector still sees the customer's name and email and the office's
  notes, as today.
- When read conditions are built, the inspector's GETs will need `rt_customers`
  readable to show the customer's name.

## 11. Checked while writing

The draft model passes the platform's model checker with no errors. On a
throwaway in-memory database, as an Admin and as an inspector: submit, quote,
requote, accept, decline, cancel, every refusal in §4, a second enquiry finding
the same customer with different capitals, an earlier enquiry linked on
acceptance and another person's left alone, prices with and without cents, job
numbering, and the inspector's GET answering for their own job and refusing another's. The cold review
also ran submit, code, session and accept as a visitor, the access of a visitor
and an inspector by direct calls, and §9's order for steps 3 and 4. **Not
checked**: the new pages, declining as a visitor, and anything in a browser.

## 12. Tests when built

- As a visitor: submit, open the link, accept; and separately decline.
- As an inspector: My Jobs shows only their jobs; the job page's data holds no
  price or quote notes; the office's Job and Jobs apps refuse them.
- As an Admin: the whole flow, and an inactive customer refused at each step.
- The quote emails arrive, one for each `source`.
- The inspection steps still work from the inspector's page.

## 13. The scripts

**customerFor** — `fn_customer_for`, a function

```
function customerFor(enteredEmail) { return records.customers.where(lower(email) = lower(enteredEmail)).first }
```

**price** — `fn_price`, a function

```
function price(amount) {
  if amount is null {
    return null
  }
  if amount = round(amount) {
    return '$' + round(amount)
  }
  return '$' + iif(amount = round(amount, 1), round(amount, 1) + '0', '' + round(amount, 2))
}
```

**quoteEmail** — `fn_quote_email`, a function

```
function quoteEmail(enquiry, opening) {
  let how = iif(enquiry.source = 'Customer',
    'To accept or decline it, open the link in the email we sent you when you made your enquiry.',
    'To accept or decline it, please contact us.')
  return 'Hello ' + enquiry.customer_name + '. ' + opening + ' ' + price(enquiry.quoted_amount) + '. ' + how
}
```

**Submit Enquiry** — `act_submit_enquiries`

Allowed when:

```
context.record is null
```

Before hook:

```
if customerFor(attributes.access_email).status = 'Inactive' {
  fail('We cannot take this from you online. Please contact us.')
}
```

After hook:

```
context.record.update({
  status: 'New',
  source: 'Customer',
  customer_email: attributes.access_email,
  customer: customerFor(attributes.access_email).id
})
```

**Create Enquiry** — `act_create_enquiries`

Before hook:

```
if customerFor(attributes.customer_email).status = 'Inactive' {
  fail('This customer is inactive. Reactivate them on the Customers page first.')
}
```

After hook:

```
context.record.update({
  status: 'New',
  source: 'Office',
  customer: customerFor(attributes.customer_email).id
})
```

**Quote** — `act_quote_enquiries`

Allowed when:

```
context.record.status = 'New' and 'role_admin' in context.user.roles
```

Before hook:

```
if customerFor(context.record.customer_email).status = 'Inactive' {
  fail('This customer is inactive. Reactivate them on the Customers page first.')
}
```

After hook:

```
context.record.update({ status: 'Quoted' })
services.notify.email({
  to: context.record.customer_email,
  subject: 'Your quote for ' + context.record.address,
  body: quoteEmail(context.record, 'Your quote to inspect ' + context.record.address + ' is')
})
```

**Requote** — `act_requote_enquiries`

Allowed when:

```
context.record.status = 'Quoted' and 'role_admin' in context.user.roles
```

Before hook:

```
if customerFor(context.record.customer_email).status = 'Inactive' {
  fail('This customer is inactive. Reactivate them on the Customers page first.')
}
```

After hook:

```
services.notify.email({
  to: context.record.customer_email,
  subject: 'Your new quote for ' + context.record.address,
  body: quoteEmail(context.record, 'We have changed your quote to inspect ' + context.record.address + '. It is now')
})
```

**Accept Quote** — `act_accept_enquiries`

Allowed when:

```
context.record.status = 'Quoted' and ('role_admin' in context.user.roles or 'sys_role_public' in context.user.roles)
```

Before hook:

```
if customerFor(context.record.customer_email).status = 'Inactive' {
  fail(iif('role_admin' in context.user.roles, 'This customer is inactive. Reactivate them on the Customers page first.', 'We cannot take this from you online. Please contact us.'))
}
```

After hook:

```
let customer = customerFor(context.record.customer_email)
if customer is null {
  customer = records.customers.create({
    name: context.record.customer_name,
    email: lower(context.record.customer_email),
    status: 'Active'
  })
}
let job = records.jobs.create({
  status: 'Accepted',
  job_type: 'Pre-Purchase Inspection',
  customer: customer.id,
  address: context.record.address,
  details: context.record.details,
  notes: context.record.notes,
  enquiry: context.record.id
})
let seq = '' + records.jobs.count
let padded = iif(len(seq) = 1, '000' + seq, iif(len(seq) = 2, '00' + seq, iif(len(seq) = 3, '0' + seq, seq)))
job.update({ job_no: 'J-' + padded })
context.record.update({ status: 'Accepted', job: job.id })
records.enquiries.where(lower(customer_email) = lower(context.record.customer_email)).update({ customer: customer.id })
```

**Decline Quote** — `act_decline_enquiries`

Allowed when:

```
context.record.status = 'Quoted' and ('role_admin' in context.user.roles or 'sys_role_public' in context.user.roles)
```

Before hook:

```
if customerFor(context.record.customer_email).status = 'Inactive' {
  fail(iif('role_admin' in context.user.roles, 'This customer is inactive. Reactivate them on the Customers page first.', 'We cannot take this from you online. Please contact us.'))
}
```

After hook:

```
context.record.update({ status: 'Declined' })
```

**Cancel Enquiry** — `act_cancel_enquiries`

Allowed when:

```
(context.record.status = 'New' or context.record.status = 'Quoted') and 'role_admin' in context.user.roles
```

**Deactivate Customer** — `act_deactivate_customers`

Allowed when:

```
context.record.status = 'Active' and 'role_admin' in context.user.roles
```

After hook:

```
context.record.update({ status: 'Inactive' })
```

**Reactivate Customer** — `act_reactivate_customers`

Allowed when:

```
context.record.status = 'Inactive' and 'role_admin' in context.user.roles
```

After hook:

```
context.record.update({ status: 'Active' })
```

**List Customers** — `act_list_customers`

Returns:

```
records.customers.orderBy(name).select(id, name, email, status)
```

**List Enquiries** — `act_list_enquiries`

Returns:

```
records.enquiries.orderBy(id desc).select(id, customer_name, address, status, source, quoted_amount, job_no: job.job_no)
```

**Get Enquiry Page** — `act_get_enquiry_page`

Returns:

```
{
  customer_name: context.record.customer_name,
  customer_email: context.record.customer_email,
  customer: {
    id: context.record.customer,
    status: context.record.customer.status
  },
  address: context.record.address,
  details: context.record.details,
  notes: context.record.notes,
  photos: context.record.photos,
  source: context.record.source,
  status: context.record.status,
  quoted_amount: context.record.quoted_amount,
  quote_notes: context.record.quote_notes,
  decline_reason: context.record.decline_reason,
  cancel_reason: context.record.cancel_reason,
  job: {
    id: context.record.job,
    job_no: context.record.job.job_no,
    status: context.record.job.status
  }
}
```

**Get Submit Enquiry Page** — `act_get_submit_enquiry_page`

Returns:

```
{
  customer_name: context.record.customer_name,
  address: context.record.address,
  details: context.record.details,
  photos: context.record.photos,
  status: context.record.status,
  price: price(context.record.quoted_amount)
}
```

**List Jobs** — `act_list_jobs`

Returns:

```
records.jobs.orderBy(scheduled_at desc).select(id, job_no, address, customer_name: customer.name, status, scheduled_at, inspector: inspector.name)
```

**List Inspector Jobs** — `act_list_inspector_jobs`

Returns:

```
records.jobs.where(lower(inspector.email) = lower(context.user.email)).orderBy(scheduled_at desc).select(id, job_no, address, customer_name: customer.name, status, scheduled_at)
```

**Get Inspector Job Page** — `act_get_inspector_job_page`

Allowed when:

```
lower(context.record.inspector.email) = lower(context.user.email)
```

Returns:

```
{
  access: context.record.access,
  address: context.record.address,
  building_type: context.record.building_type,
  cancel_reason: context.record.cancel_reason,
  checklist: context.record.checklist,
  concealment: context.record.concealment,
  concealment_note: context.record.concealment_note,
  construction: context.record.construction,
  customer: {
    id: context.record.customer,
    name: context.record.customer.name,
    email: context.record.customer.email
  },
  declaration_confirmed: context.record.declaration_confirmed,
  details: context.record.details,
  electricity_connected: context.record.electricity_connected,
  footings: context.record.footings,
  furnished: context.record.furnished,
  gas_connected: context.record.gas_connected,
  inspector: {
    id: context.record.inspector,
    name: context.record.inspector.name
  },
  instructions: context.record.instructions,
  job_no: context.record.job_no,
  job_type: context.record.job_type,
  major_incidence: context.record.major_incidence,
  minor_incidence: context.record.minor_incidence,
  notes: context.record.notes,
  occupied: context.record.occupied,
  overall_assessment: context.record.overall_assessment,
  overall_condition: context.record.overall_condition,
  people_present: context.record.people_present,
  roof_cladding: context.record.roof_cladding,
  scheduled_at: context.record.scheduled_at,
  status: context.record.status,
  storeys: context.record.storeys,
  water_connected: context.record.water_connected,
  weather: context.record.weather,
  year_built: context.record.year_built
}
```

**Get Job Page** — `act_get_job_page`: the same as the inspector's `returns`
above, with this added and no condition:

```
  enquiry: {
    id: context.record.enquiry,
    quoted_amount: context.record.enquiry.quoted_amount,
    quote_notes: context.record.enquiry.quote_notes
  },
```
