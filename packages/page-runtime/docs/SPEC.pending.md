# Page runtime: waiting to go into SPEC.md

## What an activity says after saving is shown (2027-01-02)

- **A `warn()` in an after hook is shown on the page**, where the errors are, in the amber of a before hook's question: the activity's name, the message, and a button to close it. It stays until closed
  or until the page changes. The same message from the same activity is listed once.
- **Why:** it was shown nowhere. In the inspections solution the office was not told when a day was not laid out because Google had not answered.
- **Also from the activity a page starts as it opens** (`openingActivityId`), after "As this page opened". `startOpening` answers `{ failure, warnings }`, not the failure alone.
- **Not when the activity made the visitor a user:** that page is ending.
- **Only on pages.** The workbench still writes these messages to the browser's console, and the Console's DSL Editor does not show them. Not asked for.
- Lost if the page changes straight after saving (an `onDone` that opens another page), as an error is.
- Not tried in a browser. The banner has no test: the package's tests draw nothing.

Also changed by this: [the engine's result](../../engine/docs/SPEC.pending.md), [the client](../../client/docs/SPEC.pending.md), [`warn` in the scripting spec](../../dsl/docs/DSL_SPEC.pending.md), [booking](../../../solutions/inspections/docs/BOOKING.pending.md).
