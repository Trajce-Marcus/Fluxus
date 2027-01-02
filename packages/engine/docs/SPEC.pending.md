# Engine: waiting to go into SPEC.md

## A saved activity's `warnings` are only the after hook's (2027-01-02)

- `RunActivityResult.warnings`: with `needs-confirmation`, what the before hook asks; with `done`, only what the after hooks said, started activities' included. Before, `done` also repeated the ones just
  confirmed. Empty after a delete.
- **Why:** a page now shows them after saving ([page runtime](../../page-runtime/docs/SPEC.pending.md)), and would ask again what the person had already answered.
- The confirmed ones are on the activity history entry, as before. A delete leaves no entry, so there they are kept nowhere.
- **This is the API's answer too** (`activities.run`). A caller sending `acknowledgedWarnings` the first time no longer gets the before hook's messages back; they are on the entry.
- To update: "RunActivityResult", and "After-hook warnings are returned, not printed".
