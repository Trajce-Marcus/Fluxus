# FluxScript — Grammar

Formal grammar for the Fluxus DSL. First artefact of Phase 1 (see [DSL_SPEC.md](DSL_SPEC.md) for semantics and rationale). Expressions and queries (§3–§4) shipped with Phase 1; statements (§5) shipped with Phase 2.

Notation: EBNF. `{ x }` = zero or more, `[ x ]` = optional, `|` = alternatives, `( )` = grouping, quoted strings are literal tokens. `⚑ Dn` marks a decision listed in §7 (with status).

> **How to read the EBNF:** you don't need to — §3.2 and the examples are the human view; the EBNF is the contract the parser implements. If you do: each rule reads "a ___ consists of …". So `or-expr = and-expr { "or" and-expr }` says "an or-expression is one or more and-expressions joined by `or`" — and that layering is how operator precedence is encoded (`and` binds tighter than `or` because it sits deeper in the cascade).

---

## 1. Lexical structure

### 1.1 Case

The language is **case-insensitive throughout**: keywords (`WHERE` = `where`), identifiers (`Status` = `status`), and string comparison at runtime (SQL-collation style; `exact(a, b)` for the rare sensitive compare). Canonical style: lowercase keywords, snake_case identifiers (matching SDM field keys).

### 1.2 Tokens

```ebnf
identifier  = ( letter | "_" ) { letter | digit | "_" } ;
number      = digit { digit } [ "." digit { digit } ] ;
string      = "'" { char | "''" } "'" ;
```

- Strings are **single-quoted only**; escape a quote by doubling it, SQL style: `'O''Brien'`. ⚑ D1 (resolved)
- **A string may run over several lines** (2026-12-29; an error before): what is typed is what it holds, spaces at the start of a line included, each line break as one `\n` however the file was saved. It was needed for an email's paragraphs. The cost: a quote never closed runs on to the next one, so the error lands later (and rarely there is none); a syntax error after such a string adds "A text starting on line N runs over several lines — is its quote closed?".
- No date/time literal — dates are built with functions and extended with methods: `date('2026-07-01')`, `now().addDays(1)`. ⚑ D2 (resolved)
- Comments: `//` to end of line — the only comment form. ⚑ D3 (resolved)

### 1.3 Keywords (reserved)

```
and or not in between like is null true false
let if else for each queue return function asc desc
```

Reserved words cannot be bare identifiers, but **are valid member names after `.`** — an SDM field named `like` is still reachable as `context.record.like`. ⚑ D7

### 1.4 Statements and lines

**No semicolons.** A statement ends at end of line (a line break inside a string ends nothing); `;` is a syntax error (with a friendly message). A line **continues** when it ends with an operator, comma, or unclosed bracket, or when the next line begins with `.` (supporting the idiomatic multi-line query chain). ⚑ D9 (resolved)

```
records.resources
  .where(rest_type = 'Labour')
  .orderBy(name)
```

---

## 2. Entry points

Each embedding point admits one of two grammars:

```ebnf
expression-entry = expression ;              (* show conditions, datasources,
                                                page bindings, defaults *)
script-entry     = { statement } ;           (* hooks, headless workflows *)
function-entry   = function-decl ;           (* named functions in the SDM *)
```

---

## 3. Expressions

### 3.1 Grammar

```ebnf
expression     = or-expr ;
or-expr        = and-expr { "or" and-expr } ;
and-expr       = not-expr { "and" not-expr } ;
not-expr       = [ "not" ] comparison ;
comparison     = additive [ comp-op additive
                          | [ "not" ] "in" in-operand
                          | [ "not" ] "between" additive "and" additive
                          | [ "not" ] "like" additive                      (* ⚑ D4 *)
                          | "is" [ "not" ] "null" ] ;
in-operand     = additive
               | "(" expression { "," expression } ")" ;   (* SQL-style list *)
comp-op        = "=" | "==" | "!=" | "<>" | "<" | "<=" | ">" | ">=" ;
additive       = multiplicative { ( "+" | "-" ) multiplicative } ;
multiplicative = unary { ( "*" | "/" | "%" ) unary } ;
unary          = [ "-" ] postfix ;
postfix        = primary { "." member [ call-args ]
                         | call-args
                         | "[" expression "]" } ;
member         = identifier | keyword ;                    (* keywords ok after "." *)
call-args      = "(" [ argument { "," argument } ] ")" ;
argument       = identifier ":" expression                 (* alias, in select/object *)
               | expression [ "asc" | "desc" ] ;           (* direction, in orderBy *)
primary        = literal | identifier | "(" expression ")"
               | list-literal | object-literal ;
list-literal   = "[" [ expression { "," expression } ] "]" ;
object-literal = "{" [ object-entry { "," object-entry } ] "}" ;
object-entry   = ( identifier | string ) ":" expression ;
literal        = number | string | "true" | "false" | "null" ;
```

The right side of `in` accepts a list value (`['a', 'b']`, a variable, a query result) **or** a SQL-style parenthesised list: `rest_type in ('a', 'b')`. A single-element paren (`x in (expr)`) evaluates the expression: if it yields a list (e.g. a parenthesised subquery, the SQL habit), membership is in that list; otherwise it's treated as a one-element list.

### 3.2 Precedence (low → high)

| Level | Operators |
|---|---|
| 1 | `or` |
| 2 | `and` |
| 3 | `not` (prefix) |
| 4 | `=` `!=` `<` `<=` `>` `>=` `in` `between` `like` `is null` |
| 5 | `+` `-` |
| 6 | `*` `/` `%` |
| 7 | unary `-` |
| 8 | `.` member, `(...)` call, `[...]` index |

`between`'s bounds bind at additive level, so `x between a and b or y` parses as `(x between a and b) or y` — the `and` inside `between` is part of the construct, never logical.

### 3.3 Semantics bound to the grammar

- **`=` is comparison in expression position** (assignment exists only in statement position, §5). `==`, `<>` are silent aliases; canonical form `=` / `!=`.
- **Null-safe navigation:** a dotted path through null yields null: `context.record.contract_id.contact_email` is null when contract_id is. Arithmetic with null yields null.
- **Comparisons are total — no SQL three-valued logic.** `x = null` is a genuine null check (true/false), `null = null` → true, ordering comparisons against null → false. `is null` / `is not null` accepted as readable aliases. This deliberately removes SQL's `= NULL` trap. ⚑ D5
- **Dates are in the operation's time zone** (2026-12-31, [OPERATION_TIME_ZONE](../../../docs/OPERATION_TIME_ZONE.md)). A date (`2026-10-11`) is midnight there, a date-time without an offset is on its clock, and `addDays` and its like count on its calendar, so the clock time stays the same across a daylight-saving change. One rule, in a query and outside one. The host supplies the zone (`EvalHost.timeZone`, UTC when it names none); no script can read or name it, and the computer's own zone is never used. A clock time that daylight saving skips or repeats reads as Postgres reads it. All of it is in `src/timeZone.ts`.
- **A stored date is a date.** Records hold dates as text, and a script reads one as the date it holds (2026-12-31): `context.record.due_date < now()` compares dates and `context.record.due_date.addDays(3)` moves one, in a function too, where nothing says what a parameter is. It goes by the text, so text that holds no date is still an error. Two stored date-times compare by the moment, whatever their offsets; `exact()` compares the text. Everywhere else, joined to text or copied to a field, it is the text as stored. `date(…)` round it is allowed and changes nothing. A date cannot be subtracted, multiplied or divided: an error at save where the field is known, and when run.
- **FK auto-dereference:** dotting past an `fk_ref` field transparently fetches the target record (the SDM tells the engine which fields are FKs).
- **`+` concatenates when either operand is a string**, formatting the other operand — no cast needed: `attributes.qty + ' attributes'` → `'5 attributes'`. Other type mismatches in arithmetic are validation errors when statically known, runtime errors otherwise — no JS-style silent coercion.
- **`in`** accepts a list literal, parenthesised list, query result, or any list value. **`between`** is inclusive. **`like`** uses `%` (any run) and `_` (one char), case-insensitive like all string comparison. ⚑ D4
- **Conditional expression** is the builtin `iif(cond, then, else)` — no `? :` operator, no `case` yet. ⚑ D6
- **List properties:** `.count`, `.first` are terminal properties (no parens): `attributes.wo_resources.count`.

### 3.4 Examples

```
context.record.status != 'Closed'
attributes.qty > 0 and attributes.qty <= 100
context.record.due_date between date('2026-07-01') and date('2026-07-31')
context.record.due_date <= now().addDays(7)
context.record.work_group in ('WG1', 'WG2')
context.record.contract_id is not null
name like 'pump%'
iif(attributes.urgent, 'P1', 'P3')
'Job ' + context.record.code + ' assigned'
attributes.qty + ' attributes'
```

---

## 4. Queries

Syntactically, queries are ordinary postfix chains on `records.<record_type>` — the grammar above already covers them. What makes them queries is **semantic**:

### 4.1 Bare-field scope

Inside the arguments of `where`, `orderBy`, and `select`, bare identifiers resolve **first to fields of the queried record type**, then to the roots (`context`, `attributes`, `records`, `services`) and enclosing `let` bindings. This is the SQL implicit-table-scope rule and the reason the language needs no lambdas:

```
records.resources.where(rest_type = 'Labour' and status = 'Active')
records.suburbs.where(city_id = attributes.city)
```

If an SDM field name shadows a root name, the field wins inside the chain and the validator emits a warning at config-save time. ⚑ D8

**By declared field, not by what a record holds** (2026-09-25, SERVER_DATA_LOADING ruling 13). Where the host declares the type's fields (every SDM host does), a bare name that is a declared field always means that field: a record missing the key reads it as null, and an outer variable is reached only by a name the type does not declare. A host that declares no fields keeps the older rule — the record's own keys first, then the outer scope. **Everywhere a record is read** (2026-10-11): a field read (`r.field`) and the bare names of `select`, `values` and the other steps that run in memory follow the same rule — before that date they looked only at the keys the record held, so a record created before a field was added threw where it should have read null.

### 4.2 Chain methods (Phase 1 set)

| Method | Meaning |
|---|---|
| `.where(expr)` | filter; expr evaluated per record in bare-field scope — see §4.5 for what a filter means and may hold |
| `.orderBy(field [asc\|desc], ...)` | sort; default `asc` |
| `.select(field, alias: expr, ...)` | project; any number of entries; aliases may be full expressions incl. FK paths (`group: work_group.name`) |
| `.top(n)` | cap the result set (after any `orderBy`) — datasources should always bound what they return |
| `.values(field)` | project to a scalar list — for subquery membership and scalar datasources ⚑ D10 (resolved: in) |
| `.first` | first record or null (terminal property) |
| `.count` | number of records (terminal property) |

`select` always yields a list of records (objects), preserving `key_field`/`columns` behaviour in `List` attributes; `.values` is the scalar escape. Aggregations (`sum`, grouping) are deferred (SPEC §12).

### 4.3 Examples

```
records.resources
  .where(rest_type = 'Labour' and status = 'Active')
  .orderBy(name)
  .select(id, name, rate)

records.jobs
  .where(work_group in context.page.selectedGroups
         and due_date between context.page.rangeStart and context.page.rangeEnd)
  .select(id, title: code, start: due_date, laneId: work_group)

records.assets.where(asset_no = attributes.asset).first
records.work_orders.where(status = 'Open').count
```

### 4.4 Relationships — navigations, not JOIN

There is deliberately **no JOIN construct**. Relationships live in the SDM as FKs, so every join use-case is a navigation:

```
// N:1 — forward FK dereference, in filters and projections
records.work_orders.where(work_group.region = 'North')
records.work_orders.select(id, group: work_group.name)

// 1:N — reverse-FK navigation: incoming FKs appear as list properties,
// named by the source type (the SDM's reverse-FK index powers this)   ⚑ D12
context.record.wo_resources
for each line in context.record.wo_resources { ... }

// M:N — membership via a join type and a scalar subquery
records.assets.where(id in
  records.wo_assets.where(work_order_id = context.record.id).values(asset_id))
```

If two FKs from one source type point at the same target, reverse navigation needs disambiguation — `wo_resources(by: alt_wo_id)` — rare, and the validator names the options. Relating types on non-FK fields is expressible via `in` + subquery, but the first-class answer is: **if two types need relating, put the FK in the SDM** — relationships belong in the model, not ad-hoc inside queries.

### 4.5 What a query means (2026-09-25, SERVER_DATA_LOADING §5)

A chain that starts at `records.<type>` (or `model.<name>`, or a reverse reference such as `context.record.wo_resources`) and goes on with any number of `where`, then optionally one `orderBy`, then optionally `top` — or ends at once with `.count` or `.first` — is **one query**. On the server it is one SQL statement; anything after that point (`select`, `values`, a `where` after `top`, `.top(n).count`) runs in memory over its answer. In memory the same rules apply, as closely as is practical.

- **Worked out first.** Every part of a filter that does not read the row — variables, `attributes`, `context`, `now()`, `date('…')` of a constant, a service or function call with no field argument, an `in` subquery that does not read the outer row — is worked out once, before the query runs, and used as a value. So an error in one surfaces even over an empty type.
- **Fields read by their declared type.** A blank (stored as null since 2026-09-26; `''` from before still reads as null) and a stored value that does not fit the type read as null, so `is null` finds them. A value compared with a field is converted to the field's type: text against a date field becomes a date; text that does not convert is an error.
- **Text** (text, reference ids, `time`) compares and sorts by its lower-cased form. The one exception is a record's own **`id`**, which in the database equals only the very same id, capitals included (2027-01-02): ids are made by the platform, and ignoring capitals kept the id's index from being used. **`int` / `decimal`** are numbers (stored text that reads as a number counts). **`date` / `datetime`** are instants, read in the operation's time zone (§3.3) as everywhere else (until 2026-12-31 a query read them in UTC). **`bool`** is `'true'` / `'false'` text or a JSON boolean, so `where(active)` works. Photo, file, geopoint and composite fields only take `is null`.
- **Nulls.** `=`, `in`, `like` and `<` `<=` `>` `>=` never match null; `!=`, `not in` and `not like` are true for null; `not` of a comparison that met a null is true.
- **Order.** `orderBy` puts nulls last whichever the direction; ties are ordered by id; without `orderBy` the order is by id.
- **`like`**: case-insensitive, `%` any run (line breaks included), `_` one character, no escape character.
- **Errors.** Division by zero is the usual error. `and` / `or` are not promised to short-circuit in the database, so `qty != 0 and total / qty > 5` does not guard the division — write it with `iif`.
- **Known differences in memory:** a record's `id` ignores capitals; non-ASCII case folding and ordering; `trim` (all whitespace in memory, spaces in the database); `len` (UTF-16 units in memory, characters in the database); `round` of an exact half; the text form of a number joined to text with `+`; short-circuiting.

Rows produced by `select` have no record type; filtering them keeps the ordinary rules, and their columns are bare names inside the next method (the save check refused that until 2026-12-31). So are the fields of the rows a service returns, where it declares them. A `where` over a list held in a variable follows these rules too, in memory.

**Refused in a query filter or sort key** (the save check reports them; the server refuses them when they run, naming why):

- a service call, a named DSL function or `invoke` that takes a field of the row — it would run once per record. The same call with no field argument is fine (it is worked out first);
- indexing into a list field (`tags[0]`), reading inside a photo, file, geopoint or composite value (`photo.taken_at`), `x in` a list field, `len` / `.count` / `.first` on a list field;
- a reverse reference inside the filter (`work_order.wo_resources.count > 0`), and a nested `records.<type>` query that reads the outer row;
- comparing or sorting by a photo, file, geopoint or composite field (only `is null`);
- `iif` whose branches have different types.

None of these is refused where the chain runs in memory: a list held in a variable, or steps after the part the database takes. The browser refuses nothing.

**Row quota.** A query fails with "Query exceeded the row quota" when its **result** has more rows than the quota (10,000 for hooks and bindings; 100,000 in the DSL Editor) — counted on what it answers, not on the whole type. `.count` has no limit.

---

## 5. Statements (scripts tier — Phase 2)

```ebnf
statement     = let-stmt | assign-stmt | if-stmt | for-stmt
              | queue-stmt | return-stmt | expr-stmt ;
let-stmt      = "let" identifier "=" expression ;
assign-stmt   = lvalue "=" expression ;                (* statement position only *)
lvalue        = identifier { "." member } ;
if-stmt       = "if" expression block [ "else" ( if-stmt | block ) ] ;
for-stmt      = "for" "each" identifier "in" expression block ;
queue-stmt    = "queue" postfix ;                      (* validator: must be a service
                                                          call; return value unusable *)
return-stmt   = "return" [ expression ] ;
expr-stmt     = expression ;                           (* fail(...), warn(...),
                                                          records.x.create(...) *)
block         = "{" { statement } "}" ;
function-decl = "function" identifier "(" [ identifier { "," identifier } ] ")" block ;
```

- No parentheses required around `if`/`for each` conditions; braces are **mandatory** (no single-statement bodies).
- No `while` — scripts provably terminate; interpreter quotas cap `for each` regardless.
- `fail`/`warn` are builtin functions, not keywords.
- `else` may follow `}` on the same line or the next; `for each` over null iterates zero times (null-safe).
- Newlines inside `{ }` object literals are layout, not statement separators.

### Variables and scope

- `let` declares a variable, **block-scoped** to its enclosing `{ }` (or the whole script at top level). `for each x in ...` binds `x` for its block. Reassignment is `x = expr` — legal only in statement position, which is what keeps `=` unambiguous as comparison inside expressions.
- **Variables hold snapshot copies.** ⚑ D11 Assigning a query materializes it: `let pool = records.resources.where(status = 'Active')` runs the query and `pool` holds the results as copies. Later changes to the store do not ripple into `pool`, and writing to a field of a record held in a variable **never writes to the store** — data changes only via `records.<type>.update(...)` / `.create(...)`. Chaining on a variable (`pool = pool.where(...)`) filters the snapshot in memory.
- **No globals, no cross-run persistence** — variables exist for one execution; durable state lives in records.
- **Roots are not shadowable**: `let context = ...` is a validation error, as is redeclaring a name in the same block or using a variable before declaration (all caught at config-save time).
- **The expressions tier is variable-free** by design: a show condition or datasource is a single expression. When one needs intermediates, promote it to a named function — complexity graduates to the reusable tier rather than accumulating in config strings.

### Mutations   ⚑ D14

The rule: **mutations live where their target lives** — instance, collection, or set.

```
// single record — method on the record itself
context.record.update({ status: 'Scheduled', scheduled_date: attributes.date })

let job = records.jobs.where(code = attributes.job_code).first
job.update({ status: 'Assigned' })

// works on any record value, incl. FK-deref targets
context.record.work_group.update({ last_assigned: now() })

// create — collection level (no instance exists yet)
records.wo_resources.create({ work_order_id: context.record.id, resource_id: r.id, qty: 1 })

// bulk, SQL-set-based — chain terminal   ⚑ D13
records.work_orders
  .where(status = 'Open' and due_date < now())
  .update({ status: 'Overdue' })

// delete — the record and its history both go   ⚑ D15
node.delete()
records.wbs_nodes.where(project_id = context.record.id).delete()
```

- **Records are read-only values**: `r.status = 'Overdue'` is a validation error whose message points to `r.update({ status: 'Overdue' })`. No silent-local vs persisted-write confusion can exist.
- **Projected rows are not records**: results of `.select(...)` carry no identity; `.update()` on them is a validation error.
- **Bulk update requires a `where`**: `records.assets.update({...})` with no preceding `.where(...)` is a validation error (SQL's UPDATE-without-WHERE disaster, made impossible). Updating genuinely every record must be explicit: `.where(true).update({...})`. A bulk update evaluates to the affected count; an instance update evaluates to the record.
- **`delete()` follows every one of those rules** (2026-09-21): no argument, filter mandatory in bulk, projected rows refused, after hooks only, staged and rolled back with the rest. It destroys the record **and its history** — anything worth keeping is marked instead, the way a solution's own `expired` field does. Deleting a record the same script created cancels the create rather than staging a delete of a row the host has never seen, and an update staged against a record later deleted is dropped. On a write-through host (DSL_SPEC §7 — the server) nothing is staged: the create landed and the delete removes it, and what still points at a deleted record is checked when the script ends.
- Update-by-raw-id is `records.jobs.where(id = x).first.update({...})`; a `.get(id)` sugar is deferred until that chafes.
- All mutations run only in after hooks, are atomic with the rest of the hook — staged and committed together by a staging host, written through inside the hook's savepoint by a write-through host (DSL_SPEC §7) — and respect field constraints (`immutable`, `required`, `unique`) enforced by the store; bulk updates are subject to row quotas. The same holds for `delete`.

### Example (after hook)

```
for each r in attributes.wo_resources {
  records.wo_resources.create({
    work_order_id: context.record.id,
    resource_id: r.id,
    qty: 1
  })
  services.notify.sms({ to: r.contact, body: 'Assigned to ' + context.record.code })
}
if context.record.contract_id is not null {
  services.notify.email({
    to: context.record.contract_id.contact_email,
    subject: 'Resources assigned to ' + context.record.code,
    body: 'See the work order for details.'
  })
}
```

---

## 6. Builtins (Phase 1 set)

Small by design; grows only on demonstrated need.

**Functions**

| Function | Meaning |
|---|---|
| `iif(cond, a, b)` | conditional expression |
| `date(str)` | ISO string → date; a date is returned as it is |
| `now()` | current timestamp (host-injected, so hooks are testable) |
| `exact(a, b)` | case-sensitive string equality |
| `len(x)` | string length / list length |
| `lower(s)`, `upper(s)`, `trim(s)` | string utilities |
| `abs(n)`, `round(n, places)` | numeric utilities |
| `fail(msg)`, `warn(msg)` | scripts tier only (§5) |

**Value methods** (postfix, extendable per type)

| Method | Meaning |
|---|---|
| `d.addDays(n)`, `d.addMonths(n)`, `d.addYears(n)` | date arithmetic: `now().addDays(1)` |
| `list.count`, `list.first` | terminal properties (§3.3) |

Method-style may extend to strings/numbers (`s.upper()`, `n.round(2)`) for consistency later; the function forms above remain either way.

---

## 7. ⚑ Decisions

| # | Decision | Status | Resolution / recommendation |
|---|---|---|---|
| D1 | String escaping | **Resolved** | Single quotes only; escape by doubling, SQL style: `'O''Brien'`. |
| D2 | Date literals | **Resolved** | No literal syntax; `date(str)` / `now()` builtins plus method extensions (`.addDays(n)`, `.addMonths(n)`, `.addYears(n)`). |
| D3 | Comments | **Resolved** | `//` only — one comment form. |
| D4 | `like` operator | **Resolved** | Included, `%` / `_` wildcards, case-insensitive. |
| D5 | Null comparison semantics | **Resolved** | The JS way (user): total comparisons, `x = null` works, no three-valued logic; `is null` accepted as alias. The deliberate divergence from SQL. |
| D6 | Conditional expression | **Resolved** | `iif(cond, a, b)` builtin. No `? :`; `case` only if demanded. |
| D7 | Keyword/field collisions | **Resolved** | Keywords reserved as bare identifiers but valid after `.`. |
| D8 | Bare-field shadowing | **Resolved** | Fields shadow roots inside query chains; validator warns on SDM fields named `context`/`attributes`/`records`/`services`. |
| D9 | Statement termination | **Resolved** | Newline-terminated; **no semicolons** (`;` is a syntax error); continuation on trailing operator/comma/open bracket or leading `.`. |
| D10 | Scalar projection | **Resolved** | `.values(field)` included in Phase 1 — required for M:N subquery membership (§4.4), also serves scalar datasources. |
| D11 | Variable semantics | **Resolved** | Variables hold **snapshot copies**, materialized at assignment; store changes don't ripple in; field writes on variables never hit the store (records reject them outright, D14); chaining filters in memory. Nuance settled in the Phase 2 build: a record you call `.update()` on reflects the staged change immediately, and **new** reads (queries, `context.record`, FK derefs) see staged mutations (read-your-writes); snapshots taken *earlier* stay as they were. On a write-through host (2026-09-25) new reads see the script's writes because the database does — its deletes included, which a staging host does not hide. |
| D12 | Reverse-FK navigation | **Resolved** | Incoming FKs exposed as list properties named by source type (`wo.wo_resources`); disambiguation `name(by: field)` when a source type has two FKs to the target; powered by the SDM's existing reverse-FK index. |
| D13 | Bulk update | **Resolved** | `.where(...).update({...})` chain terminal; transactional, row-quota'd, after hooks only (Phase 2). **A `where` is mandatory** — update without one is a validation error; "all records" must be explicit via `.where(true)`. |
| D15 | Delete | **Resolved 2026-09-21** | `r.delete()` / `.where(...).delete()`; destroys the record and its history, because the keep-it case is a field the author marks and filters on (the projects solution's `expired`). Alternatives weighed and dropped: a parallel DELETED record type per type (a record type defines shape and behaviour, not location — and nothing retypes a record), one DELETED type for everything (fields are per type; a heterogeneous bucket has no schema to read back through), and a platform-owned live/deleted flag with automatic filtering (takes a decision belonging to the author). The audit lives on the record the deleting activity was anchored to, never on what it destroyed. Refused while another record still points at it — checked across everything the script deleted, once, at its end (at commit when staged; when the script finishes when written through), so deleting a subtree in one run is allowed while deleting a referenced parent alone is not. Open: whether reporting rows are purged with it. No environment gate — "no deletes in production" was ruled and reversed the same day; publishing governs the SDM and pages, not data. |
| D14 | Mutation shape | **Resolved** | `r.update({fields})` on the record itself (user-proposed); records are read-only values (`r.field = x` errors, pointing to `.update`); `create` collection-level; projections not updatable. Case coverage confirmed during Phase 2 build. |
