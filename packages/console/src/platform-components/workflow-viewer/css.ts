// A string, as every Console stylesheet: the shell mounts in a shadow root.

export const css = `
  .wv { display: flex; min-height: 0; }
  .wv button { font-family: inherit; }
  .wv-group { padding: 10px 9px 3px; font-size: 0.68rem; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: var(--color-text-muted); }

  /* Every name, unseen, so that filtering the list does not change its width. */
  .wv-sizer { height: 0; overflow: hidden; visibility: hidden; padding: 0 10px; font-size: 0.82rem; white-space: nowrap; }

  .wv-main { flex: 1; min-width: 0; display: flex; flex-direction: column; min-height: 0; }
  .wv-top { flex-shrink: 0; max-height: 45%; overflow-y: auto; padding: 12px 16px; border-bottom: 1px solid var(--color-border); }
  .wv-preview { flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 16px; background: rgba(201,146,47,0.18); font-size: 0.8rem; }
  .wv-changed { margin-left: 6px; font-size: 0.68rem; border: 1px solid #c9922f; color: #c9922f; border-radius: 3px; padding: 0 5px; }
  .wv-none { padding: 12px 16px; }
  .wv-assistant { float: right; display: flex; gap: 5px; margin-left: 12px; }
  .wv-title { margin: 0; font-size: 1rem; font-weight: 600; }
  .wv-description { margin: 4px 0 0; font-size: 0.8rem; white-space: pre-wrap; }
  .wv-row { display: flex; align-items: baseline; gap: 10px; margin-top: 8px; }
  .wv-row-label { flex: 0 0 62px; font-size: 0.76rem; color: var(--color-text-muted); }
  .wv-select { background: var(--color-bg); color: var(--color-text); border: 1px solid var(--color-border); border-radius: 4px; padding: 3px 6px; font-family: inherit; font-size: 0.78rem; }
  .wv-note { font-size: 0.74rem; color: var(--color-text-muted); }
  .wv-toggles, .wv-toggle-group { display: flex; flex-wrap: wrap; align-items: baseline; gap: 5px; }
  .wv-toggles { column-gap: 8px; }
  .wv-toggle-type { font-size: 0.74rem; color: var(--color-text-muted); }
  .wv-toggle { background: none; border: 1px solid var(--color-border); border-radius: 4px; color: var(--color-text); cursor: pointer; font-size: 0.76rem; padding: 2px 9px; }
  .wv-toggle:hover { background: rgba(255,255,255,0.06); }
  .wv-toggle.on { background: var(--color-accent); border-color: var(--color-accent); color: #fff; }
  .wv-count { opacity: 0.65; font-variant-numeric: tabular-nums; }
  .wv-link { background: none; border: none; padding: 0; color: #4daafc; cursor: pointer; font-size: inherit; text-align: left; }
  .wv-link:hover { text-decoration: underline; }
  .wv button:focus-visible { outline: 1px solid var(--color-accent); outline-offset: 1px; }

  .wv-grid { flex: 1; min-height: 0; overflow: auto; }
  .wv-grid table { width: 100%; border-collapse: collapse; font-size: 0.79rem; }
  .wv-grid th { position: sticky; top: 0; background: var(--color-sidebar); color: var(--color-text-muted); font-size: 0.72rem; font-weight: 600; text-align: left; padding: 6px 8px; white-space: nowrap; }
  .wv-grid td { padding: 6px 8px; border-bottom: 1px solid rgba(255,255,255,0.05); vertical-align: top; }
  .wv-grid th:first-child, .wv-grid td:first-child { padding-left: 16px; }
  .wv-grid tbody tr { cursor: pointer; }
  .wv-grid tbody tr:hover { background: rgba(255,255,255,0.04); }
  .wv-grid tbody tr.selected { background: rgba(0,120,212,0.22); }
  .wv-grid tbody tr.wv-none, .wv-grid tbody tr.wv-none:hover { cursor: default; background: none; color: var(--color-text-muted); }
  .wv-grid .wv-num { text-align: right; font-variant-numeric: tabular-nums; }
  .wv-name, .wv-hook, .wv-reads button { background: none; border: none; padding: 0; color: inherit; cursor: pointer; font-size: inherit; text-align: left; }
  .wv-hook:hover { text-decoration: underline; }
  .wv-hooks { white-space: nowrap; }
  .wv-hook + .wv-hook { margin-left: 8px; }
  .wv-flag { color: #c9922f; }
  .wv-hook.never { text-decoration: line-through; color: var(--color-text-muted); }
  .wv-sub, .wv-hint { font-size: 0.73rem; color: var(--color-text-muted); }

  .wv-follows { flex: 0 0 32%; min-height: 0; display: flex; border-top: 1px solid var(--color-border); }
  .wv-follows > .wv-hint { padding: 0 16px; }
  .wv-follows > section { flex: 1; min-width: 0; overflow-y: auto; padding: 8px 16px; font-size: 0.79rem; }
  .wv-follows > section + section { border-left: 1px solid var(--color-border); }
  .wv-follows h3 { margin: 0 0 4px; font-size: 0.79rem; font-weight: 600; }
  .wv-details h3 { margin: 0; }
  .wv-follows h4 { margin: 8px 0 2px; font-size: 0.73rem; font-weight: 400; color: var(--color-text-muted); }
  .wv-follower { display: block; width: 100%; background: none; border: none; border-radius: 3px; color: inherit; cursor: pointer; font-size: inherit; text-align: left; padding: 2px 6px; }
  .wv-follower:hover { background: rgba(255,255,255,0.05); }
  .wv-follower.shown { background: rgba(255,255,255,0.1); }

  .wv .side-splitter { background: var(--color-border); }
  .wv .side-splitter:hover { background: var(--color-accent); }
  .wv-details { flex: 1; min-width: 0; overflow-y: auto; padding-bottom: 24px; background: var(--color-sidebar); font-size: 0.79rem; line-height: 1.45; overflow-wrap: anywhere; }
  .wv-details h2 { margin: 0; font-size: 0.95rem; font-weight: 600; }
  .wv-details p { margin: 6px 0 0; }
  .wv-details p, .wv-text { white-space: pre-wrap; }
  .wv-head { padding: 12px 16px; }
  .wv-section-title { display: flex; align-items: center; gap: 5px; width: 100%; padding: 4px 10px; background: rgba(255,255,255,0.05); border: none; border-top: 1px solid var(--color-border); color: var(--color-text); cursor: pointer; font-size: 0.7rem; font-weight: 700; letter-spacing: 0.04em; text-align: left; text-transform: uppercase; }
  .wv-section-title:hover { background: rgba(255,255,255,0.09); }
  .wv-section-title > span { flex: 0 0 11px; color: var(--color-text-muted); }
  .wv-section-body { padding: 7px 16px 13px 26px; }
  .wv-go { float: right; margin-left: 8px; background: var(--color-accent); border: none; border-radius: 4px; color: #fff; cursor: pointer; font-size: 0.75rem; padding: 3px 10px; }
  .wv-app { margin-bottom: 4px; }
  .wv-role { padding-left: 12px; }
  .wv-role.cannot { color: var(--color-text-muted); }
  .wv-form-section { margin: 8px 0 2px; font-size: 0.73rem; font-weight: 600; color: var(--color-text-muted); }
  .wv-attribute { margin-bottom: 5px; }
  .wv-check { margin-bottom: 4px; }
  .wv-details summary { cursor: pointer; font-family: var(--font-mono, monospace); font-size: 0.75rem; }

  .wv-script { margin: 2px 0 6px; padding: 6px 8px; background: var(--color-bg); border: 1px solid var(--color-border); border-radius: 4px; font-family: var(--font-mono, ui-monospace, monospace); font-size: 0.73rem; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
  .wv-tok-keyword { color: #569cd6; }
  .wv-tok-root { color: #4ec9b0; }
  .wv-tok-builtin { color: #dcdcaa; }
  .wv-tok-string { color: #ce9178; }
  .wv-tok-number { color: #b5cea8; }
  .wv-tok-comment { color: #6a9955; }
`;
