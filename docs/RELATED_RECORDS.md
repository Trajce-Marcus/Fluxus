# Fetching related records together

Written 2027-01-02. **Not built.** The idea is the user's: find the records first, then get what goes with them as a set. Platform work, in
`@fluxus/dsl`, `@fluxus/engine` and `@fluxus/server`. It follows [SERVER_DATA_LOADING](archive/SERVER_DATA_LOADING.md).

## 1. The problem

A list that shows something from another record fetches those records one at a time. The Area Defect Mappings page lists

```
records.area_defects.select(id, area: area.name, area_code: area.code, defect: defect.name, defect_code: defect.code, expires_on)
```

A mapping holds only the ids of its area and its defect. The list is one SQL statement; then each different area and each different defect is another.
Measured on dev, 2027-01-02, from a laptop:

| List | Rows | Statements | Time | Statements with this |
| --- | --- | --- | --- | --- |
| `act_list_area_defects` | 90 | 52 | 1.7 s | 3 |
| `act_list_defect_code_references` | 28 | 43 | 1.3 s | 3 |
| `act_list_jobs` | 5 | 8 | 0.3 s | 3 |
| `act_list_enquiries` | 6 | 7 | 0.2 s | 2 |

The time is nearly all trips to the database, so it will be less where the server is near it. The number of statements is the same anywhere, and
grows with the list: nearly every job has its own customer, so 500 jobs are about 500 statements.

## 2. What changes

**Before `select(…)` or `values(…)` works out its rows, the records they refer to are fetched together**, one statement for each reference the
expressions follow. Then the rows are worked out exactly as today.

- **Nothing changes for an author.** The same scripts give the same answers, errors and blanks included.
- **Only what is named is fetched.** `select(id, area, defect)` shows ids and fetches nothing more.
- **A reference through a reference is a second step.** `area_inspection.job.address` fetches the area inspections, then their jobs.
- **A record already read in the request is not read again**, as today.

## 3. How

The server's store already keeps each record it has read until the request ends (`held`, `databaseStore.ts`), and following a reference looks there
first. So it is enough to fill it beforehand.

1. **The store gets one new read**, by a list of ids: one statement, `id = ANY(…)` in the operation, which the primary key serves. It leaves
   out ids already held, and keeps what it finds through `holdAll`, which also fills in their files in one statement. Suggested name:
   `holdRecords(ids)`.
2. **The records host offers it** to the evaluator as an optional method, in `RecordsHost` (`dsl/src/host.ts`) and `buildRecordsHost`
   (`engine/src/bridge.ts`). A host without it works as today: the browser's store is in memory and has nothing to gain. The
   `model.*` host passes it on for record types only.
3. **The evaluator collects the ids**, at the top of `select` and `values` (`dsl/src/evaluator.ts`): it walks each expression for a field of
   the row that is a reference and has something read from it, takes that field from every row, and asks for the lot. For a longer path it
   repeats from the records just fetched. It skips a list of one row.

Points to get right:

- **An id whose record is gone.** Following it gives null, as today. The store must remember that it was not found, or each one is asked for
  again on its own. It forgets this when the run creates a record.
- **A name in the expression that is not the row's field** is a variable from outside, and is left alone. The row's own fields come first, as in
  `itemScope`.
- **An expression that only sometimes follows a reference**, `iif(status = 'Booked', inspector.name, '')`, fetches for every row. Accepted: one
  statement, perhaps with a few records nobody looks at.
- **Inside a run**, the read is in the run's transaction, so it sees the run's own changes. `lockRecord` still always reads from the database.
- **Many ids.** A list is 10,000 rows at most, 100,000 in the DSL Editor. The ids go as one parameter, a JSON list, as `in` does.

## 4. Not in this

- **A query for each row**: a function or a reverse reference that queries, such as `findingCount(id)` on the Findings tab, or
  `job.area_inspections.count`. Each is still a statement per row. It needs a different answer, grouping the counts.
- **A reference followed inside a function** given the row, as in `price(job)`. The expression does not show what the function reads.
- **`for each` loops.** The same could be done for the rows of a loop, but what a loop reads may depend on what it finds. Hooks loop over short lists.
  Look again if one is slow.
- **Fetching only the fields shown**, rather than whole records (SERVER_DATA_LOADING ruling 21).
- **Indexes on fields** (ROADMAP). Those are for *finding* records; this is for what goes with them.

*Considered and not chosen:* joining the related records into the list's own SQL. It is one statement instead of three, but it repeats an area's
whole record on each of its rows, and makes the longest SQL longer. Also fetching a reference for the whole list the first time any row follows it: it would cover loops
and functions too, but fetches records a script never looks at, against *only what a request touches*.

## 5. Tests

- The four lists in §1 send the number of statements given there, counted at the database client.
- The same answers with and without it: blank references, a record that is gone, two rows with the same reference, two references to one
  type, a path of two references, `iif`, a variable with the same name as another type's field, an alias.
- `select` of ids alone sends one statement.
- In an after hook, a list shows a change the hook has just made to a related record, and one it has just created.
- Related records with photos: one more statement for the files, not one for each record.
- The browser's store gives the same answers, and is never asked.

## 6. Open

- Nothing for the user to decide. The name `holdRecords` is a suggestion.
