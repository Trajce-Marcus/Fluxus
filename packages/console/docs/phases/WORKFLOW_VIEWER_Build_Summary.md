# Workflow viewer — build summary (2026-12-29)

Point-in-time snapshot. Append-only; not edited after the phase closed.

## What shipped

`platform-components/workflow-viewer/`, a read-only screen in the Shared Data
Model group: the workflows, a grid of the open one's activities under status and
role buttons, predecessors and successors beneath it, and the details on the
right. Spec: `docs/WORKFLOW_VIEWER.md`.

| File | Holds |
|---|---|
| `WorkflowViewer.tsx` | the three panels, and what is open |
| `Buttons.tsx`, `ActivityGrid.tsx`, `Follows.tsx`, `Details.tsx` | one panel or part each |
| `store.ts` | what is open, kept across a model save |
| `useReading.ts` | the engine's reading, with the operation's apps |
| `words.ts` | how the answers are worded |
| `Script.tsx`, `css.ts` | coloured scripts; the stylesheet, as a string |

The DSL editor's built-in words gained `lower`, `upper`, `trim` and `round`.

## How it was checked

Type-check and production build. Every activity of the three solutions on dev was
drawn to HTML from saved copies, without a browser. Not looked at in a browser,
and not cold-tested, when this was written.
