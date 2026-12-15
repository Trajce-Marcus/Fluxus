// Document templates (PDF_SERVICE §1.2): the templates `services.pdf.render`
// fills. A list on the left; the selected template's id, name, description
// and body on the right — the body in a code editor — with Save and Delete.
//
// Templates are not part of the model the Console holds (the model is loaded
// without them, PDF_SERVICE §1.1), so this editor reads them itself
// (`listTemplates`) and saves one at a time (`putTemplate`), rather than
// through `saveEntities` as the other model editors do. The server checks the
// body on save — Handlebars, the `format` and `photo` helpers only, photo
// widths from the fixed list — and its message is shown as it comes.
//
// One template at a time, like every model editor (useItemGuard). A new one
// is named in a dialog (data entry in dialogs, 2026-08-04) and then edited and
// saved here. No preview (PDF_SERVICE: not in this spec).

import { useEffect, useState } from 'react';
import Editor from '@monaco-editor/react';
import type { TemplateDef } from '@fluxus/engine';
// For its side effect: Monaco bundled locally, not fetched from a CDN.
import '../page-builder/fluxscriptLanguage';
import { sdmClient } from '../../sdm-runtime/engine';
import { refreshSolutionViews, useDirty } from './useSolutionModel';
import { initialSelection, useItemGuard } from './useItemGuard';

const PREFIX = 'tpl_';

/** `tpl_pre_purchase_report` from "Pre-purchase report". */
function templateId(name: string): string {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return slug ? `${PREFIX}${slug}` : '';
}

/** What a new template starts with: one page, a header and a page count —
 *  Prince's paged-media CSS (PDF_SERVICE §3). */
const STARTER = `<!doctype html>
<html>
<head>
<style>
  @page {
    size: A4;
    margin: 2cm;
    @top-left { content: "{{title}}"; }
    @bottom-right { content: "Page " counter(page) " of " counter(pages); }
  }
  body { font-family: sans-serif; font-size: 10pt; }
</style>
</head>
<body>
  <h1>{{title}}</h1>
  <p>{{format date "d MMMM yyyy"}}</p>
</body>
</html>
`;

export function TemplatesEditor() {
  const [loaded, setLoaded] = useState<TemplateDef[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<TemplateDef[]>([]);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useDirty();
  const [naming, setNaming] = useState<{ name: string; id: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    let live = true;
    sdmClient.listTemplates().then(
      (list) => {
        if (!live) return;
        setLoaded(list);
        setDrafts(structuredClone(list));
        setIndex(initialSelection('templates', list, (t) => t.id));
      },
      (err) => live && setLoadError(err instanceof Error ? err.message : String(err)),
    );
    return () => { live = false; };
  }, []);

  const selected: TemplateDef | undefined = drafts[index];
  const stored = loaded?.find((t) => t.id === selected?.id);

  function edit(patch: Partial<TemplateDef>) {
    setDrafts((all) => all.map((t, i) => (i === index ? { ...t, ...patch } : t)));
    setDirty(true);
  }

  function discard() {
    setDrafts(structuredClone(loaded ?? []));
    setDirty(false);
    setError(null);
  }

  async function save(): Promise<boolean> {
    if (!selected) return false;
    setBusy(true);
    setError(null);
    try {
      const def: TemplateDef = {
        id: selected.id,
        name: selected.name.trim(),
        ...(selected.description?.trim() ? { description: selected.description.trim() } : {}),
        body: selected.body,
      };
      await sdmClient.putTemplate(def);
      setDirty(false);
      await refreshSolutionViews();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!selected) return;
    setConfirmDelete(false);
    // Not saved yet: nothing stored to delete.
    if (!stored) {
      discard();
      setIndex(0);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await sdmClient.deleteTemplate(selected.id);
      setDirty(false);
      await refreshSolutionViews();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const { guard, prompt } = useItemGuard('templates', {
    dirty,
    canSave: !!selected?.name.trim(),
    save,
    discard,
  });

  function addNamed() {
    if (!naming) return;
    const id = naming.id.trim() || templateId(naming.name);
    const next: TemplateDef = { id, name: naming.name.trim(), body: STARTER };
    setDrafts((all) => [...all, next]);
    setIndex(drafts.length);
    setDirty(true);
    setNaming(null);
  }

  const namingId = naming ? naming.id || templateId(naming.name) : '';
  const namingProblem = !naming ? null
    : !namingId.startsWith(PREFIX) || namingId.length === PREFIX.length ? `The id starts with '${PREFIX}'.`
    : drafts.some((t) => t.id === namingId) ? 'A template with this id already exists.'
    : null;

  return (
    <div className="admin-panel tpl-panel">
      <div className="admin-head-row">
        <div className="admin-panel-head">
          <h2 className="admin-title">Document templates</h2>
          <p className="admin-sub">
            HTML and CSS with Handlebars placeholders, filled by <span className="admin-mono">services.pdf.render</span> in
            an after hook and made into a PDF. Helpers: <span className="admin-mono">{'{{format value "d MMMM yyyy"}}'}</span>,{' '}
            <span className="admin-mono">{'{{photo this 800}}'}</span> (widths 320, 800, 1200, 2000).
          </p>
        </div>
        <button className="admin-btn" onClick={() => guard(null, () => setNaming({ name: '', id: '' }))} disabled={!loaded}>New template</button>
      </div>

      {loadError && <div className="admin-error">{loadError}</div>}
      {error && <div className="admin-error tpl-error">{error}</div>}

      {!loaded && !loadError ? (
        <p className="admin-muted">Loading…</p>
      ) : drafts.length === 0 ? (
        <p className="admin-muted">No document templates yet.</p>
      ) : (
        <div className="sdm-split tpl-split">
          <div className="sdm-list">
            {drafts.map((t, i) => (
              <button
                key={t.id}
                className={`sdm-list-item${i === index ? ' active' : ''}`}
                onClick={() => i !== index && guard(t.id, (discarded) => {
                  const list = discarded ? loaded ?? [] : drafts;
                  const at = list.findIndex((x) => x.id === t.id);
                  setIndex(at < 0 ? 0 : at);
                })}
              >
                <span>{t.name || '(unnamed)'}</span>
                <span className="sdm-list-sub admin-mono">{t.id}{!loaded?.some((x) => x.id === t.id) ? ' · not saved' : ''}</span>
              </button>
            ))}
          </div>

          {selected && (
            <div className="sdm-detail">
              <label className="admin-field">
                <span>Id</span>
                <input className="admin-mono" value={selected.id} disabled />
              </label>
              <label className="admin-field">
                <span>Name</span>
                <input value={selected.name} onChange={(e) => edit({ name: e.target.value })} />
              </label>
              <label className="admin-field">
                <span>Description</span>
                <input value={selected.description ?? ''} onChange={(e) => edit({ description: e.target.value })} />
              </label>
              <div className="admin-field">
                <span>Body</span>
                <div className="tpl-body">
                  <Editor
                    key={selected.id}
                    language="handlebars"
                    theme="vs"
                    value={selected.body}
                    onChange={(v) => edit({ body: v ?? '' })}
                    options={{
                      minimap: { enabled: false },
                      scrollBeyondLastLine: false,
                      fontSize: 13,
                      wordWrap: 'on',
                      overviewRulerLanes: 0,
                      tabSize: 2,
                    }}
                  />
                </div>
              </div>
              <div className="admin-row">
                <button className="admin-btn" onClick={save} disabled={busy || !dirty || !selected.name.trim()}>
                  {busy ? 'Saving…' : 'Save template'}
                </button>
                <button className="danger-btn" onClick={() => setConfirmDelete(true)} disabled={busy}>Delete</button>
              </div>
            </div>
          )}
        </div>
      )}

      {prompt}
      {naming && (
        <div className="admin-overlay" onClick={() => setNaming(null)}>
          <div className="admin-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="admin-modal-title">New document template</h3>
            <p className="admin-sub">The id is what a hook names, and cannot be changed afterwards.</p>
            <div className="admin-modal-form">
              <label className="admin-field">
                <span>Name</span>
                <input value={naming.name} onChange={(e) => setNaming({ ...naming, name: e.target.value })} placeholder="Pre-purchase report" autoFocus />
              </label>
              <label className="admin-field">
                <span>Id</span>
                <input className="admin-mono" value={namingId} onChange={(e) => setNaming({ ...naming, id: e.target.value })} placeholder="tpl_pre_purchase_report" />
              </label>
              {naming.name.trim() && namingProblem && <p className="admin-hint">{namingProblem}</p>}
              <div className="admin-row admin-modal-actions">
                <button className="admin-btn" onClick={addNamed} disabled={!naming.name.trim() || !!namingProblem}>Add template</button>
                <button className="admin-link" onClick={() => setNaming(null)}>Cancel</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {confirmDelete && selected && (
        <div className="admin-overlay" onClick={() => setConfirmDelete(false)}>
          <div className="admin-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="admin-modal-title">Delete {selected.name || selected.id}</h3>
            <p className="admin-sub">
              A hook that names <span className="admin-mono">{selected.id}</span> will fail when it runs. PDFs already
              made from it are kept.
            </p>
            <div className="admin-row admin-modal-actions">
              <button className="danger-btn" onClick={remove}>Delete template</button>
              <button className="admin-link" onClick={() => setConfirmDelete(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export const css = `
  .tpl-panel { display: flex; flex-direction: column; height: 100%; box-sizing: border-box; }
  .tpl-split { flex: 1; min-height: 0; align-items: stretch; }
  .tpl-split .sdm-detail { min-height: 0; }
  .tpl-body { height: 520px; border: 1px solid var(--color-border); border-radius: 4px; overflow: hidden; resize: vertical; }
  .tpl-error { white-space: pre-wrap; }
`;
