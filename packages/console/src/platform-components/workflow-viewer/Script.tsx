// A script as coloured text: read-only, so an editor would be too much. The
// words are the DSL editor's own lists.

import { useMemo, type JSX } from 'react';
import { BUILTINS, KEYWORDS, ROOTS } from '../page-builder/fluxscriptLanguage';

// A quote inside a text is doubled, as in the language; `\` is not special.
const TOKEN = /(\/\/.*)|('(?:[^']|'')*')|(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_]*)/g;
const keywords = new Set(KEYWORDS), roots = new Set(ROOTS), builtins = new Set(BUILTINS);

function wordClass(word: string): string | null {
  if (keywords.has(word)) return 'wv-tok-keyword';
  if (roots.has(word)) return 'wv-tok-root';
  return builtins.has(word) ? 'wv-tok-builtin' : null;
}

export function Script({ text }: { text: string }) {
  const parts = useMemo(() => {
    const out: (string | JSX.Element)[] = [];
    let at = 0;
    for (const m of text.matchAll(TOKEN)) {
      const kind = m[1] ? 'wv-tok-comment' : m[2] ? 'wv-tok-string' : m[3] ? 'wv-tok-number' : wordClass(m[4]);
      if (!kind) continue;
      out.push(text.slice(at, m.index), <span key={m.index} className={kind}>{m[0]}</span>);
      at = m.index + m[0].length;
    }
    out.push(text.slice(at));
    return out;
  }, [text]);
  return <pre className="wv-script">{parts}</pre>;
}
