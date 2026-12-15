// Content router for the SDM editor sections (registry ids, M16). Every
// section sits under one model-level publish toolbar.

import { RecordTypesEditor } from './RecordTypesEditor';
import { AttributesEditor } from './AttributesEditor';
import { ActivitiesEditor } from './ActivitiesEditor';
import { WorkflowsEditor } from './WorkflowsEditor';
import { RolesEditor } from './RolesEditor';
import { TemplatesEditor, css as templatesEditorCss } from './TemplatesEditor';
import { ModelPublishControl } from './ModelPublishControl';
import { css as publishControlCss } from '../page-builder/PublishControl';
import { css as rolesEditorCss } from './RolesEditor';

/** Every SDM section sits under one model-level toolbar — publish/versions act
 *  on the solution's config as a whole, not on the section you happen to be in. */
export function SdmView({ tab }: { tab: string }) {
  return (
    <div className="sdm-view">
      <div className="sdm-toolbar">
        <ModelPublishControl />
      </div>
      <div className="sdm-view-body">{sdmSection(tab)}</div>
    </div>
  );
}

function sdmSection(tab: string) {
  switch (tab) {
    case 'record-types':
      return <RecordTypesEditor />;
    case 'attributes':
      return <AttributesEditor />;
    case 'activities':
      return <ActivitiesEditor />;
    case 'workflows':
      return <WorkflowsEditor />;
    case 'roles':
      return <RolesEditor />;
    case 'document-templates':
      return <TemplatesEditor />;
    default:
      return <div className="admin-panel"><p className="admin-muted">Unknown SDM view: {tab}</p></div>;
  }
}

// SDM editors reuse the shared `.admin-*` classes; these add the master/detail
// split and custom-field table used by the record-type/attribute editors.
export const css = `
  .sdm-split { display: flex; gap: 16px; align-items: flex-start; }
  .sdm-list { display: flex; flex-direction: column; gap: 2px; min-width: 200px; flex-shrink: 0; }
  .sdm-list-item {
    display: flex; flex-direction: column; align-items: flex-start; gap: 1px;
    text-align: left; background: none; border: 1px solid transparent; cursor: pointer;
    color: var(--color-text); padding: 6px 10px; border-radius: 4px; font-size: 0.82rem;
  }
  .sdm-list-item:hover { background: rgba(255,255,255,0.04); }
  .sdm-list-item.active { background: rgba(255,255,255,0.07); border-color: var(--color-border); }
  .sdm-list-sub { font-size: 0.72rem; color: var(--color-text-muted); }
  .sdm-detail { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 10px; }
  .sdm-checks { display: flex; flex-wrap: wrap; gap: 12px; }
  .admin-check { display: inline-flex; align-items: center; gap: 6px; font-size: 0.82rem; }
  .sdm-fields { border-top: 1px solid var(--color-border); padding-top: 10px; }
  .sdm-fields-head { font-size: 0.75rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--color-text-muted); margin-bottom: 6px; }
  .admin-actions { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--color-border); }
  .admin-btn-ghost { background: none; border: 1px solid var(--color-border); color: var(--color-text); }
  .admin-btn-ghost:hover { background: rgba(255,255,255,0.05); }

  /* Activities editor's lean attribute-usage composer, and the Workflows
     editor's ordered list of pool activities. */
  .sdm-subsplit { display: flex; gap: 12px; align-items: flex-start; }
  .sdm-sublist { display: flex; flex-direction: column; gap: 2px; min-width: 160px; flex-shrink: 0; }
  .sdm-code { font-family: var(--font-mono, monospace); font-size: 0.78rem; line-height: 1.4; resize: vertical; min-height: 52px; }
  .sdm-usage-row { display: flex; align-items: center; gap: 8px; padding: 4px 0; }
  .sdm-usage-row select, .sdm-usage-row input[type=text] { flex: 1; min-width: 0; }
  .sdm-usage-move { display: flex; flex-direction: column; gap: 1px; }
  /* An app's condition on an item of a page's list (APPS_AND_INSTANCES §2.2). */
  .sdm-condition { max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--font-mono, monospace); font-size: 0.75rem; }
  .sdm-condition.empty { color: var(--color-text-muted); }
  .sdm-usage-move button {
    line-height: 1; padding: 1px 5px; font-size: 0.7rem; background: none;
    border: 1px solid var(--color-border); color: var(--color-text-muted);
    border-radius: 3px; cursor: pointer;
  }
  .sdm-usage-move button:disabled { opacity: 0.3; cursor: default; }
  .sdm-ref { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; font-size: 0.82rem; }
  .sdm-usage-section { color: var(--color-text-muted); font-weight: 700; text-transform: uppercase; font-size: 0.68rem; letter-spacing: 0.05em; flex-shrink: 0; }

  /* Model publish toolbar (SDM sections share it). */
  .sdm-view { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .sdm-toolbar {
    display: flex; align-items: center; gap: 8px;
    padding: 6px 12px; border-bottom: 1px solid var(--color-border); flex-shrink: 0;
  }
  .sdm-view-body { flex: 1; min-height: 0; overflow: auto; }
  ${publishControlCss}
  ${rolesEditorCss}
  ${templatesEditorCss}
`;
