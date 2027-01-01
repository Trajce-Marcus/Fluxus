// What the assistant is told about workflows and FluxScript (docs/AI_ASSISTANT.md
// §1). Written to serve a person building a solution too. Its examples are
// checked by the real validator (test/assistant.test.ts). In a string because
// the server is bundled into one file.

export const guide = `# Workflows and FluxScript: a guide

## 1. The parts of a solution

| Part | What it is |
|---|---|
| **Record type** | A kind of thing the business keeps, with its **fields**. Ids are plural: \`rt_requests\`. Each names one workflow (\`workflow_ref\`) and the roles that may read its records (\`access.read\`). |
| **Activity** | One thing that can be done: \`act_approve_requests\`. Every change to a record is made by an activity; nobody edits a record directly. |
| **Attribute** | A question an activity's form asks. Attributes are kept in one shared pool, and an activity lists the ones it uses. |
| **Workflow** | An ordered list of activities. A record type's workflow lists everything that can happen to its records. |
| **App's activity list** | Also stored as a workflow, but named by an app's page: what a person can do through that app. |
| **Role** | What a person is in this business. An app names the roles that may use it. |
| **Function** | A named script that other scripts call. |

There is no workflow diagram stored anywhere. **The path a record takes comes from two things in each activity**: its condition (when it is offered) and what it changes, usually a \`status\` field.

## 2. An activity

- \`record_map\`: what it does to the record.
  - \`CREATE\` makes a record of the type whose workflow lists it.
  - \`UPDATE\` changes the record it is run on.
  - \`DELETE\` deletes that record and its history, after the person confirms. It is refused while another record points at it. Its after hook never runs.
  - \`GET\` reads and answers with \`returns\`. It changes nothing.
  - none: only records that it happened. Its after hook can still change records.
- \`show_condition\`: when it is offered, and who may run it. Checked again when it is submitted. Empty means always. If it fails with an error, the activity is not offered.
- \`attributes\`: the form, in order. Entries with \`section\` are headings.
- \`before_hook\`: checks the submission. It can refuse; it changes nothing.
- \`after_hook\`: does the work.

An item in a workflow's list may carry its own \`show_condition\`. Both must pass. The one that counts is on the workflow the person came through: the app's list in an app, the record type's workflow in the Console's workbench. A rule that must always hold belongs on the activity.

**What happens on submit, in order:** conditions → form checks → before hook → the record is created or updated from the form → after hook → one entry in the activity history. It is all or nothing: if the after hook fails, nothing is kept and no message is sent.

**Who can do it:** a person needs a role on an app whose list has the activity, the right to read the record's type, and conditions that pass. Hiding a button is not a separate step: the condition is the rule.

**No timers.** Nothing happens by itself when time passes. If nobody does anything, the record stays as it is.

### How the form fills the record

An attribute fills the field with **exactly the same key**. An attribute with no matching field is not an error: its value is kept in the activity history only, on purpose. A \`reference\` attribute may name the field it fills instead (\`type_config.field: 'rt_requests.manager'\`). A form that updates a record opens with the current values, and a question left blank clears its field.

### Settings on a question

| Setting | Meaning |
|---|---|
| \`required\` | must be answered, unless hidden |
| \`show_condition\` | whether it is asked. It can read earlier answers |
| \`validation\`, \`validation_message\` | must be true; the answer is \`value\` |
| \`source\` | filled by a script and not shown |
| \`default_value\` | a script for its default value, which the person can change. Never in an UPDATE: there an attribute starts with the value of the field it matches |
| \`can_waive\` | the person may say "can't provide" with a reason |

If an activity's entry sets any of these, \`required\` must be set there too: it is not taken from the pool.

Attribute types: \`text\`, \`int\`, \`decimal\`, \`date\`, \`datetime\`, \`time\`, \`bool\`, \`list\` (choices from \`type_config.datasource\`; a choice with \`not_available: true\` is shown grey and cannot be picked), \`reference\` (another record; \`datasource\` gives the choices), \`photo\`, \`file\`, \`geopoint\`, \`composite\` (a row of sub-questions). \`type_config.multi: true\` allows several values.

### Fields

\`type\`, \`default\`, \`required\`, \`unique\`, \`immutable\`. A reference is \`type: 'fk_ref'\` with \`fk_record_type\` and \`fk_display_field\`.

- \`default\` is applied only when the record is created. A field with no default starts blank (null), numbers included.
- \`required\` is checked only when the record is created, before the after hook runs. So a required field must come from the form or a default.
- A field added later is null on older records.

## 3. FluxScript

One language for conditions, choices and hooks. Reading it aloud should say what it does.

**What a script can see**

| Name | What it holds |
|---|---|
| \`context.record\` | the record the activity is on. Null for a CREATE until its after hook, where it is the new record |
| \`context.record_before\` | the record as it was before the update. Only in an UPDATE's after hook, where \`context.record\` already has the new values |
| \`context.user\` | the person: \`id\`, \`name\`, \`email\`, \`roles\` |
| \`attributes\` | the answers on the form. Not available in an activity's own \`show_condition\` |
| \`records\` | every record: \`records.requests\` (the id without \`rt_\`) |
| \`services\` | messages, files, documents and so on (section 5) |

Scripts cannot read the activity history. Anything a later step needs must be kept in a field.

**Basics**

- \`=\` compares inside an expression and assigns in a statement. Also \`!=\`, \`<\`, \`>=\`, \`in [...]\`, \`between a and b\`, \`like 'a%'\`, \`is null\`, \`and\`, \`or\`, \`not\`.
- Text is in single quotes. Capitals never matter, in names or in comparisons.
- One statement per line, no semicolons. Comments start with \`//\`.
- Dotting through a reference reads the other record: \`context.record.employee.email\`.
- \`'text' + 5\` joins. \`iif(test, a, b)\` picks a value.
- Dates: \`now()\`, \`date('2026-07-01')\`, \`.addDays(3)\`, \`.addMonths(1)\`, \`.addYears(1)\`. A date field compares and moves as a date: \`context.record.start_date < now()\`, \`context.record.start_date.addDays(3)\`. One date cannot be subtracted from another.
- Also: \`len\`, \`lower\`, \`upper\`, \`trim\`, \`abs\`, \`round(n, places)\`.

**Blanks.** A path through a blank gives null, not an error. \`<\`, \`<=\`, \`>\` and \`>=\` against null are false. Arithmetic with null gives null. In a query, \`=\`, \`in\` and \`like\` never match null, and \`!=\` does.

**Roles in a condition:** \`'role_manager' in context.user.roles\`. This says what kind of person may act. It does not say *which* person: that needs a comparison such as \`context.record.employee.email = context.user.email\`.

**Queries**

\`\`\`
records.requests
  .where(status = 'Approved' and employee = context.record.id)
  .orderBy(start_date desc)
  .top(20)
\`\`\`

Inside \`where\`, a bare name is a field of the type queried. End with \`.count\` or \`.first\`, or use \`.select(id, name)\` and \`.values(id)\`. Records pointing at this one are a list named after their type: \`context.record.requests\`.

**Statements (hooks and functions)**

\`\`\`
let others = records.requests.where(status = 'Approved' and start_date = context.record.start_date)

if others.count >= 3 {
  fail('Three people are already away that day')
} else {
  for each o in others { services.logger.note(o.id) }
}
\`\`\`

There is no \`while\`. A function has a name, parameters and a description:

\`\`\`
function daysLeft(employee) {
  return employee.allowance - employee.days_taken
}
\`\`\`

## 4. Hooks

**Before hook:** \`fail('message')\` refuses, and nothing is saved. \`warn('message')\` asks the person whether to go on. An error in the script also refuses.

**After hook:** the only place a script can change records.

\`\`\`
context.record.update({ status: 'Approved', approved_by: context.user.name })
records.absences.create({ employee: context.record.employee, day: context.record.start_date })
records.absences.where(request = context.record.id).update({ status: 'Cancelled' })
context.record.delete()
\`\`\`

- \`context.record.status = 'Approved'\` is an error. Use \`.update({ ... })\`.
- \`update\` and \`delete\` on a whole type need a \`where\`.
- A script sees its own changes straight away. A value put in a variable earlier does not change.
- \`context.record.addActivity('act_…', { key: value })\` runs another activity on a record as a person would, except that its conditions are skipped.
- \`invoke('act_…', { key: value })\` runs a GET and gives its answer. Usable anywhere.

## 5. Services

| Call | Use |
|---|---|
| \`services.notify.email({ to, subject, body, replyTo?, attachments? })\` | Sent once the activity is saved. After hook, no \`queue\`. A blank \`to\` sends nothing and is not an error. |
| \`services.notify.sms({ to, body })\` | The same, to an Australian mobile, 300 characters at most |
| \`services.notify.user('message')\` | A notice inside the app |
| \`services.pdf.render('tpl_…', { … })\` then \`services.files.save(pdf, 'attribute', 'Name.pdf')\` | Make a document and keep it |
| \`services.users.add({ email, name?, roleIds })\`, \`services.users.signInLink()\` | Give a person access |
| \`services.users.withRole('role_…')\` | The email addresses of the people who hold a role, for an after hook to write to |
| \`services.time.format(value, 'EEEE d MMMM, h:mm a')\`, \`services.time.at(day, '07:30')\` | A date or time in words; the moment of a clock time on a day |
| \`services.travel.within(address, addresses, 30)\` | Those of the addresses within so many minutes' drive of the first; null when it cannot be found. Server only: a form asks through a GET |
| \`services.travel.minutes(address, rows)\` | The minutes' drive from an address to each row's \`address\`, as \`{ id, minutes }\`. One that is not known is left out. Server only |
| \`services.travel.trips(visits)\` | The drives between visits, and from and to home, to draw on a calendar. Each visit \`{ id, route, person, address, start, hours, home }\`; each drive \`{ id, visit, person, start, end, minutes, km, from, to, allowed, fits }\`. Null when no answer comes. Server only |
| \`services.time.hoursBetween('08:00', '16:30')\`, \`services.math.distribute(weights, total, places)\` | Sums |
| \`services.logger.note('…')\` | A line on the activity history entry |

## 6. Writing it well

- Names say what they mean: \`act_approve_requests\`, "Approve request". Statuses are plain words, spelt the same everywhere.
- Every activity has a description of what it is for and why, in business words.
- Hooks stay short: two or three clear steps. A sum or a check can go in a named function, but a status is set in the hook itself, where people can see it in the Workflow viewer.
- Leave a blank line before and after each \`if\` and \`for each\`. Keep a run of short lines, such as several \`let\`s, together.
- \`fail\` messages tell the person what to do next.`;
