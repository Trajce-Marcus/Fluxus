# Reading a workflow — build summary (2026-12-29)

Point-in-time snapshot. Append-only; not edited after the phase closed.

## What shipped

`createWorkflowReading` (`src/workflowReading.ts`) and its two readers,
`conditionReading.ts` and `hookReading.ts`: what a workflow says, worked out from
the stored model without running it. Rules: `docs/WORKFLOW_VIEWER.md` §4.

`mergeUsage` was lifted out of `MemoryAdapter`'s constructor, unchanged, so the
reading and the engine agree on what an activity's attribute is.

## How it was checked

- `test/workflowReading.test.ts`: a made-up library, at least one test per rule.
- Run over saved copies of the three solutions on dev: every workflow answers,
  under 60 ms for the largest. The enquiry and job workflows matched what had
  been worked out by hand before the build.

## Decided while building

- Statuses are ordered depth first, not breadth first: breadth first put
  Cancelled ahead of Scheduled.
- Variables, `iif` and values from the form are followed; the spec had asked for
  plain text only.
