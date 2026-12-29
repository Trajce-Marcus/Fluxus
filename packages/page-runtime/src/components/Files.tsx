// A record's files, each opened in a new tab (2026-12-26). Inspections Part 2
// keeps the report as a PDF on the job, and the Job page has to open it; a page
// showed the file name.
//
// The twin of `Photos`: the rows are the widget's own (`FileChips`, which the
// workbench already uses), and clicking one asks the host's `resolveUrl` for a
// short-lived address and opens it in a new tab — the browser's own viewer
// shows a PDF there (the user's choice, 2026-12-26: no download step, no
// preview inside the page). Files are stored with their type, which is what
// lets the browser show rather than download.
//
// **It takes the field's value, not a record and a field name**, so it never
// has to know which record type it is looking at — one file or several.
//
// Not built: a preview inside the page; adding or removing files from the page
// — files arrive through an activity or a hook and change through one.

import { FileChips } from '../capture/attributeWidgets';
import type { PropSchema } from '../manifest';
import { PHONE } from '../phone';
import type { PageServiceHandlers } from '../pageHost';

interface FilesProps {
  title?: string;
  /** The file field's value — one stored descriptor or the list a multi
   *  attribute holds. */
  value?: unknown;
  emptyMessage?: string;
  /** Supplied by the host: where `resolveUrl` comes from. */
  services?: PageServiceHandlers;
}

const isEmpty = (value: unknown): boolean =>
  value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);

function FilesComponent({ title, value, emptyMessage, services }: FilesProps) {
  return (
    <div className="fl-root">
      {title && <h3 className="fl-title">{title}</h3>}
      {isEmpty(value) ? (
        <div className="fl-empty">{emptyMessage ?? 'No files.'}</div>
      ) : !services ? (
        // As in Photos: without the host's channel there is no address to open.
        <div className="fl-empty">This host cannot resolve file addresses.</div>
      ) : (
        <FileChips value={value} uploads={{ resolveUrl: services.resolveUrl }} />
      )}
    </div>
  );
}

// Exported as a string like every component in this package, because the
// Console mounts inside a shadow root a document stylesheet never reaches.
const css = `
  .fl-root { font-family: system-ui, sans-serif; box-sizing: border-box; height: 100%; overflow: auto; color: #1e293b; }
  .fl-title { font-size: 1rem; margin: 0 0 0.75rem; }
  .fl-empty { color: #94a3b8; font-size: 0.8rem; }
  @media ${PHONE} {
    .fl-title { font-size: 1.125rem; }
    .fl-empty { font-size: 1rem; }
    .fl-root .fx-file button { min-height: 44px; font-size: 1rem !important; }
  }
`;

const schema: PropSchema[] = [
  { name: 'title',        kind: 'static-config', type: 'string', required: false, description: 'Heading above the files' },
  { name: 'value',        kind: 'dynamic-data',  type: 'array',  required: true,  description: "The file field's value — context.record.report" },
  { name: 'emptyMessage', kind: 'static-config', type: 'string', required: false, description: 'Shown when there are none' },
];

export const Files = Object.assign(FilesComponent, { css, schema });
