# The customer portal — build spec (step 3)

Drafted 2026-12-30 and agreed with the user the same day, then cold-reviewed and its
findings folded in. **Built 2026-12-30**: the platform changes, and the portal
in `inspections-dev`. The user ran it in a browser from the public enquiry to the
portal the same day; no cold test (the user).
Step 3 of the redesign in [SPEC](SPEC.md), *Enquiry to job — the redesign*, which
holds the reasons and earlier rulings. Sign-in is already built
([CODE_SIGN_IN](../../../docs/CODE_SIGN_IN.md)).

## 1. What it is

**The portal is an app like any other** (the user, 2026-12-30): one page with two
lists, the customer's enquiries and the customer's jobs. Opening a row opens that
enquiry or that job on its own page. More can be added to the page later.

```
Customer Portal
├─ Enquiries   [Make an enquiry]
│    └─ Open → the enquiry: status, price, details, photos
│              Accept Quote / Decline Quote while Quoted
└─ Jobs
     └─ Open → the job: number, status, address, appointment
```

It is the only item in a customer's menu, so they see the portal and no menu
(§2). The office's Customer page already has
this shape; the portal is the customer's own version of it.

**It is for phones first** (the user, 2026-12-30). That comes from the standard
components learning a phone view, chosen by the screen's size, not from a one-off for
the portal: a separate session with its own spec, next after this step and
**before a real customer uses the portal**. This step builds the pages from the
components as they are. **The phone view was built 2026-12-30**, with no change to
these pages: [PHONE_VIEW](../../../docs/PHONE_VIEW.md).

**Booking was built 2026-12-31**, and again by hours 2027-01-02: [BOOKING](BOOKING.md). What it changed here is marked where it stands.

Not in this step: the phone view, booking, emails to the office, a
customer changing their name or email, the report and payment.

## 2. Platform changes and names

**Three platform changes**, agreed with the user 2026-12-30. None names a
solution.

1. **One app means no menu.** When a person's menu holds one app, counting one
   inside a group, the Runtime opens it by itself and shows no menu: no side
   panel and no ☰ button. It holds for everyone, so today also for someone who is
   only an inspector (My Jobs). With two or more, nothing changes; with none, the
   "Nothing is set up for you here yet" message stays.
   - An address naming an app they may run still opens that app, such as an
     enquiry's page. One naming an app they may not run opens their one app,
     since the message there says to choose from the menu.
   - Opening by itself **replaces** the address instead of adding to the
     browser's history, so Back does not land on an empty screen.
   - **The solution's name at the top opens their one app** (agreed); on a phone, the
     organisation's. Without a
     menu, someone who opens an enquiry from a bookmark has no way to the portal:
     the page's back arrow is grey when nothing came before it.
   - "Powered by Fluxus" sits in the side panel and goes with it, as on public
     pages (the user).
2. **`services.users.add` adds the roles named to the ones a person already has
   in the operation, and never removes one.** Today it replaces them. If the
   office enters an enquiry for one of its own staff and accepts the quote, that
   person loses their Admin or Inspector role (rehearsed: it happens). This
   replaces "holds exactly the roles named" (PUBLIC_ACCESS §11, server SPEC). The
   Console's Users screen still sets a person's roles to what is ticked. The
   activity history entry's `system_users` goes on holding the roles named.
3. **Only the Console's users can list organisations' details, solutions and
   operations** (found by the cold review). `operations.list`, `solutions.list`
   and `orgs.get` check nothing but sign-in, and the first lists every
   organisation's operations. The portal gives logins to the public. After this,
   `solutions.list` and `orgs.get` answer only someone who may open the Console
   for that organisation, and `operations.list` returns only the operations of
   such organisations. Platform admins still see all of them. The check must be
   about the organisation asked for: `hasConsoleAccess` counts being an admin of
   any solution or operation, wherever it is.

**Names**, approved by the user 2026-12-30: role `role_customer` "Customer"; the
pages and apps in §5 and §6; the activities in §4.

## 3. Who sees what

- New role **Customer**. It is added to who may read Enquiries and Jobs, because
  a page about a record needs that. It does not let a customer browse records:
  everything reaches them through the activities below.
- **Every read checks that the record's customer is the person signed in**, by
  email, and that the customer is Active. Each returns only what is listed here:
  never the office's notes, the quote notes, a cancel reason, or the inspector.
- **An Inactive customer** can sign in, but both lists are empty, no enquiry or
  job opens, and Make an Enquiry answers "We cannot take this from you online.
  Please contact us."

## 4. Activities

**New**

| Activity | Name | Kind | What |
| --- | --- | --- | --- |
| `act_submit_customer_enquiries` | Make an Enquiry | CREATE | service and address (required), storeys, year built, bedrooms, living rooms (added 2026-12-30), details, photos. Name and email come from the customer record, so they are not asked |
| `act_list_customer_enquiries` | List Customer Enquiries | GET | newest first: address, service, status, price |
| `act_list_customer_jobs` | List Customer Jobs | GET | newest first: job number, address, status, appointment |
| `act_get_customer_enquiry_page` | Get Customer Enquiry Page | GET | service, address, details, photos, status, price |
| `act_get_customer_job_page` | Get Customer Job Page | GET | job number, status, address, appointment |

The public form's Submit Enquiry cannot be used here: it asks for a name and an
email and belongs to visitors.

**Changed**

- **Accept Quote** and **Decline Quote** — also offered to a customer, on their
  own enquiry. Admins and visitors are as now.
- **Accept Quote** — every time, gives the customer their login with the Customer
  role, which changes nothing if they have it, and emails them. So a customer
  whose access was removed on the Console's Users screen has it back when they
  next accept a quote.
- **Quote** and **Requote** — the email tells someone who is already a customer
  to sign in to the portal, with the link. Others get the words they get today.

**The acceptance email**, subject "Your quote is accepted: 1 A St":

> You have successfully accepted your quote, and a job has been created for your
> inspection.
>
> Going forward, please use the customer portal to access your jobs and
> enquiries.
>
> [portal link]
>
> Sign in with this email address. We'll email you a code to sign in. Please
> bookmark the link so you can come back to it.

When an Admin accepted for them it opens "Your quote has been accepted, and a job
has been created for your inspection." The user's wording. Since
2026-12-31 it also says "The next step is to book your inspection using the link below.", or for a job
too long to book online "We will contact you to arrange a time."

**After accepting on the public page** the customer goes straight to the sign-in
screen with a code on its way (built in step 2), so they get two emails: the code
and this one. The public page's own words do not change: once they are a user its
link no longer opens, and tells them to sign in instead.

**Changed after the user's try (2026-12-30):** Accept Quote opens the usual dialog
first, with a note, "What happens next": "We will create a job for your
inspection, which you can follow in your customer portal. We will email you
instructions for signing in to the portal." It no longer says we will be in touch
to arrange a time, since customers are to book their own. An Admin
accepting for a customer sees it too, as a note has no condition. Accept Quote's
and Decline Quote's descriptions are in words fit for a customer. The office's
Enquiry page shows the decline or cancel reason only on an enquiry declined or
cancelled, and "Not quoted yet." until there is a price.

## 5. Pages

| Page | Contents |
| --- | --- |
| `pages/customer-portal` | Title "Customer Portal". **Enquiries**: Address, Service, Status, Price, Open; button "Make an enquiry"; "No enquiries to show." when empty. **Jobs**: Job, Address, Status, Appointment, Open; "No jobs to show." when empty |
| `pages/customer-enquiry` | Back arrow, the address, its status. Accept Quote and Decline Quote when offered. Then price ("Not quoted yet" until there is one), service, address, details and photos |
| `pages/customer-job` | Back arrow, the address. Job number, status, appointment. No actions until 2026-12-31; since then Book or Change Booking, and a line saying what they can do ([BOOKING](BOOKING.md) §6) |

Each page's activity list: the portal has the new CREATE and the two lists; the
enquiry has Accept Quote, Decline Quote and its GET; the job has its GET only
(since 2026-12-31 also Book, Change Booking and the check that makes missing days,
Check Working Days).
The two enquiry GETs and the CREATE join `wf_enquiries`; the two job GETs join
`wf_jobs`. Default roles: Customer.

## 6. Apps and menu

| App | Page | Role | Opens |
| --- | --- | --- | --- |
| Customer Portal | `pages/customer-portal` | Customer | Customer Enquiry (`enquiryLinkId`), Customer Job (`jobLinkId`) |
| Customer Enquiry | `pages/customer-enquiry` | Customer | — |
| Customer Job | `pages/customer-job` | Customer | — |

Menu: Customer Portal, last. Staff do not see it, as it is only for the Customer
role. The other two are not in the menu; the portal's lists open them.

## 7. Known and accepted

- **An enquiry the office types with another customer's email shows in that
  customer's portal**, still there once cancelled. Nothing checks an email the
  office types (as in step 1).
- A customer already signed in when they are made Inactive loses everything at
  the next read, not at that instant.
- Appointment times show in the browser's own time zone, as every screen does
  ([OPERATION_TIME_ZONE](../../../docs/OPERATION_TIME_ZONE.md) §3).
- Emails reach only addresses verified in Amazon SES until it is out of its test
  mode.
- **To stop a customer, the office makes them Inactive**, which leaves their login
  alone. If their access is removed on the Console's Users screen instead, a
  quote email still points them to the portal, which refuses them until they
  accept by their link or the office accepts for them.
- Accept Quote fails for someone suspended or expired in the organisation, such
  as a former employee, until they are reinstated. The message is a technical one.
- A customer's browser is sent the definitions of the office's forms and fields,
  such as the label "Quote notes", as every reader of a record type is. Never
  what they hold, nor the hooks and conditions.
- A photo's real size is checked for visitors only; for anyone signed in, a
  customer included, the size the browser gives is believed.
- When [read conditions](../../../docs/RECORD_READ_CONDITIONS.md) are built, the
  portal's lists read the customer's email through a record customers may not
  read, and would come back empty. They need adjusting then, as the inspectors'
  do.

## 8. Order of building

1. The three platform changes in §2, each with its package's SPEC. Change 2 also
   alters the description of `add` in `server/src/services/users.ts`, two places
   in PUBLIC_ACCESS ("exactly the roles it names", and §11), and the test
   "holds exactly the roles named" in `becomingUser.test.ts`.
2. The solution, by a one-off script, not kept: one transaction if the save
   functions allow it, otherwise in one sitting; a dry run shown first, writing only what is named here so Console edits are kept. The model,
   then the pages, then the apps, then the menu.
3. **The one customer already in `inspections-dev` has no login.** The script
   gives them entry and the Customer role, added to any they hold. No data is
   deleted.
4. SPEC, README and the blueprint brought into line.

## 9. Tests when built

- As a visitor: accept a quote → the code screen → signed in → **the portal is
  open**, showing every enquiry made with that email, and the job.
- As that customer: make an enquiry; see it priced after an Admin quotes it; open
  it from the email; accept one, decline another.
- As a second customer: the first one's enquiry and job do not open, and their
  quote cannot be accepted or declined, by direct calls too.
- As an Inactive customer: §3.
- As an Admin: accept for a customer, and for an enquiry in an inspector's email.
  The inspector is still an inspector, and now a customer too.
- Someone who is only an inspector: My Jobs opens by itself, with no menu. An
  Admin sees the menu they saw before, and nothing opens by itself.
- From a bookmarked enquiry, the solution's name (on a phone, the organisation's) leads to the portal; the
  browser's Back never lands on an empty screen.
- A customer whose access was removed enquires publicly and accepts: they are
  signed in to the portal again.
- A customer, by direct calls, cannot list operations or solutions, or read an
  organisation's details. The Console still can, for its own organisation.
- The three emails: quote to a visitor, quote to a customer, acceptance.

## 10. Checked while writing

Read from the live model of `inspections-dev` on 2026-12-30. The scripts below
were saved into a copy of it, on a throwaway in-memory database, and passed the
model checker. Run there: a visitor accepting and becoming a customer; the lists
and pages answering for their own records and refusing another customer's; Accept
Quote and Decline Quote refused on another's; a portal enquiry through quote and
decline; a second acceptance; Inactive refused throughout; the emails' text; an
Admin accepting for an inspector (the lost role in §2). **Not checked:** the
pages' layout, photos on the portal's form, the three platform changes, and
anything in a browser.

## 11. The scripts

**quoteEmail** — `fn_quote_email`

```
function quoteEmail(enquiry, opening) {
  let how = iif(enquiry.customer is not null,
    'To accept or decline it, sign in to your customer portal:

' + services.users.signInLink(),
    iif(enquiry.source = 'Customer',
      'To accept or decline it, open the link in the email we sent you when you made your enquiry.',
      'To accept or decline it, please contact us.'))
  return 'Hello ' + enquiry.customer_name + '. ' + opening + ' ' + price(enquiry.quoted_amount) + '. ' + how
}
```

**Accept Quote** and **Decline Quote** — allowed when:

```
context.record.status = 'Quoted' and ('role_admin' in context.user.roles or 'sys_role_public' in context.user.roles or ('role_customer' in context.user.roles and context.record.customer.email = context.user.email))
```

**Accept Quote** — after hook. Two additions to what is live: the
`services.users.add` line, and everything from `let opening`.

```
let customer = customerFor(context.record.customer_email)

if customer is null {
  customer = records.customers.create({
    name: context.record.customer_name,
    email: lower(context.record.customer_email),
    status: 'Active'
  })
}

services.users.add({ email: customer.email, name: customer.name, roleIds: ['role_customer'] })
let job = records.jobs.create({
  status: 'Accepted',
  job_type: iif(context.record.service is null, 'Pre-purchase inspection', context.record.service),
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
records.enquiries.where(customer_email = context.record.customer_email).update({ customer: customer.id })
let opening = iif('role_admin' in context.user.roles,
  'Your quote has been accepted, and a job has been created for your inspection.',
  'You have successfully accepted your quote, and a job has been created for your inspection.')
services.notify.email({
  to: customer.email,
  subject: 'Your quote is accepted: ' + context.record.address,
  body: opening + '

Going forward, please use the customer portal to access your jobs and enquiries.

' + services.users.signInLink() + '

Sign in with this email address. We''ll email you a code to sign in. Please bookmark the link so you can come back to it.'
})
```

**Make an Enquiry** — `act_submit_customer_enquiries`

Allowed when:

```
context.record is null
```

Before hook:

```
let customer = customerFor(context.user.email)

if customer is null or customer.status = 'Inactive' {
  fail('We cannot take this from you online. Please contact us.')
}
```

After hook:

```
let customer = customerFor(context.user.email)
context.record.update({
  status: 'New',
  source: 'Customer',
  customer_name: customer.name,
  customer_email: customer.email,
  customer: customer.id
})
```

**List Customer Enquiries** — `act_list_customer_enquiries`

```
records.enquiries.where(customer.email = context.user.email and customer.status = 'Active').orderBy(id desc).select(id, address, service, status, price: price(quoted_amount))
```

**List Customer Jobs** — `act_list_customer_jobs`

```
records.jobs.where(customer.email = context.user.email and customer.status = 'Active').orderBy(id desc).select(id, job_no, address, status, scheduled_at)
```

Since 2026-12-31 it gives the appointment in words in place of `scheduled_at`: the day and morning, afternoon or any time that day,
or the time window once the day is finalised ([BOOKING](BOOKING.md) §12).

**Get Customer Enquiry Page** and **Get Customer Job Page** — allowed when:

```
context.record.customer.email = context.user.email and context.record.customer.status = 'Active'
```

Get Customer Enquiry Page returns:

```
{
  service: context.record.service,
  address: context.record.address,
  details: context.record.details,
  photos: context.record.photos,
  status: context.record.status,
  price: price(context.record.quoted_amount)
}
```

Get Customer Job Page returns:

```
{
  job_no: context.record.job_no,
  status: context.record.status,
  address: context.record.address,
  scheduled_at: context.record.scheduled_at
}
```

Since 2026-12-31 it gives the hours, the appointment in words and a line saying what the customer can do
about the booking, in place of `scheduled_at` ([BOOKING](BOOKING.md) §12).
