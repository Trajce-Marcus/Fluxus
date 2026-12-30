// A string, as every Console stylesheet: the shell mounts in a shadow root.

export const css = `
  .assistant { flex: 0 0 380px; min-width: 0; display: flex; flex-direction: column; min-height: 0; background: var(--color-sidebar); border-left: 1px solid var(--color-border); font-size: 0.8rem; line-height: 1.5; }
  .assistant button, .assistant textarea { font-family: inherit; }
  .assistant button:focus-visible, .assistant textarea:focus-visible { outline: 1px solid var(--color-accent); outline-offset: 1px; }
  .assistant button:disabled { opacity: 0.5; cursor: default; }
  .as-head { flex-shrink: 0; display: flex; align-items: center; gap: 6px; padding: 8px 12px; border-bottom: 1px solid var(--color-border); }
  .as-title { flex: 1; font-size: 0.95rem; font-weight: 600; }
  .as-note { margin: 0; padding: 12px; color: var(--color-text-muted); }
  .as-list .as-note { padding: 0; }

  .as-list { flex: 1; min-height: 0; overflow-y: auto; padding: 12px; overflow-wrap: anywhere; }
  .as-list p { margin: 0 0 8px; white-space: pre-wrap; }
  .as-list code { font-family: var(--font-mono, ui-monospace, monospace); font-size: 0.74rem; background: var(--color-bg); border-radius: 3px; padding: 1px 4px; }
  .as-entry { margin-bottom: 14px; }
  .as-entry.person { margin-left: 32px; padding: 6px 10px; background: rgba(0,120,212,0.22); border-radius: 6px; }
  .as-entry.person p { margin: 0; }
  .as-entry.trouble { color: #c9922f; }
  .as-entry h3 { margin: 14px 0 6px; font-size: 0.88rem; font-weight: 600; }
  .as-entry > h3:first-child { margin-top: 0; }
  .as-issue { margin-bottom: 10px; padding: 8px 10px; background: rgba(255,255,255,0.04); border: 1px solid var(--color-border); border-radius: 6px; }
  .as-issue h4 { margin: 0 0 2px; font-size: 0.82rem; font-weight: 600; }
  .as-where { display: flex; flex-wrap: wrap; gap: 2px 10px; margin-bottom: 6px; color: var(--color-text-muted); }
  .as-link { background: none; border: none; padding: 0; color: #4daafc; cursor: pointer; font-size: inherit; }
  .as-link:hover { text-decoration: underline; }
  .as-working { display: flex; align-items: center; justify-content: space-between; color: var(--color-text-muted); font-variant-numeric: tabular-nums; }

  .as-foot { flex-shrink: 0; display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-top: 1px solid var(--color-border); }
  .as-foot textarea { resize: vertical; background: var(--color-bg); color: var(--color-text); border: 1px solid var(--color-border); border-radius: 4px; padding: 6px 8px; font-size: 0.8rem; line-height: 1.45; }
  .as-review { align-self: flex-start; max-width: 100%; background: none; border: 1px solid var(--color-border); border-radius: 4px; color: var(--color-text); cursor: pointer; font-size: 0.78rem; padding: 4px 10px; }
  .as-review:hover:not(:disabled) { background: rgba(255,255,255,0.06); }
  .as-send { align-self: flex-end; background: var(--color-accent); border: none; border-radius: 4px; color: #fff; cursor: pointer; font-size: 0.78rem; padding: 5px 16px; }
`;
