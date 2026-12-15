// Document templates — the save check (PDF_SERVICE §1.1, §3).
//
// A template's body is HTML and CSS with Handlebars placeholders. It is
// checked on the server when saved: it must compile with only the helpers the
// PDF service has (`knownHelpersOnly`), and every `photo` call must name one of
// the fixed widths as a number. Handlebars lives here and in the PDF service —
// never in the engine, which goes to every browser.

import Handlebars from 'handlebars';
import type { TemplateDef } from '@fluxus/engine';
import { PHOTO_WIDTHS } from './photoSizes';

/** The helpers a template may call, beyond Handlebars' own (PDF_SERVICE §3). */
export const TEMPLATE_HELPERS = ['format', 'photo'] as const;

/** Template ids carry this prefix (PDF_SERVICE §8). */
export const TEMPLATE_ID_PREFIX = 'tpl_';

type Node = hbs.AST.Node & Record<string, unknown>;

/**
 * What is wrong with one template, as messages naming it — empty when it may
 * be saved.
 */
export function checkTemplate(def: unknown): string[] {
  const t = (def ?? {}) as Partial<TemplateDef>;
  const where = `templates '${typeof t.id === 'string' ? t.id : '?'}'`;
  const findings: string[] = [];
  if (typeof t.id !== 'string' || !t.id.startsWith(TEMPLATE_ID_PREFIX) || t.id.length === TEMPLATE_ID_PREFIX.length) {
    findings.push(`${where}: the id must start with '${TEMPLATE_ID_PREFIX}'`);
  }
  if (typeof t.name !== 'string' || t.name.trim() === '') findings.push(`${where}: a template needs a name`);
  if (t.description !== undefined && typeof t.description !== 'string') findings.push(`${where}: the description must be text`);
  if (typeof t.body !== 'string') {
    findings.push(`${where}: the body must be text`);
    return findings;
  }

  let ast: hbs.AST.Program;
  try {
    ast = Handlebars.parse(t.body);
  } catch (err) {
    findings.push(`${where}: ${firstLine(err)}`);
    return findings;
  }
  walk(ast as unknown as Node, (node) => {
    switch (node.type) {
      case 'PartialStatement':
      case 'PartialBlockStatement':
        findings.push(`${where}: partials are not supported${line(node)}`);
        return;
      case 'Decorator':
      case 'DecoratorBlock':
        findings.push(`${where}: decorators are not supported${line(node)}`);
        return;
      case 'MustacheStatement':
      case 'SubExpression':
      case 'BlockStatement': {
        const path = node.path as { original?: unknown } | undefined;
        if (path?.original !== 'photo') return;
        const params = (node.params ?? []) as { type: string; value?: unknown }[];
        const width = params[1];
        if (params.length !== 2 || width.type !== 'NumberLiteral' || !PHOTO_WIDTHS.includes(width.value as number)) {
          findings.push(`${where}: photo takes a photo and a width written as a number, one of ${PHOTO_WIDTHS.join(', ')}${line(node)}`);
        }
      }
    }
  });
  try {
    Handlebars.precompile(t.body, { knownHelpers: knownHelpers(), knownHelpersOnly: true, strict: false });
  } catch (err) {
    findings.push(`${where}: ${firstLine(err).replace('You specified knownHelpersOnly, but used the unknown helper', 'no helper named')}`);
  }
  return findings;
}

/** The helpers a template may name, as Handlebars' compiler options want them. */
export function knownHelpers(): Record<string, boolean> {
  return Object.fromEntries(TEMPLATE_HELPERS.map((h) => [h, true]));
}

function walk(node: Node, visit: (n: Node) => void): void {
  visit(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const v of value) if (v && typeof v === 'object' && 'type' in v) walk(v as Node, visit);
    } else if (value && typeof value === 'object' && 'type' in value && (value as { type: unknown }).type !== undefined) {
      walk(value as Node, visit);
    }
  }
}

function line(node: Node): string {
  const loc = node.loc as { start?: { line?: number } } | undefined;
  return loc?.start?.line ? ` (line ${loc.start.line})` : '';
}

/** An error's message on one line. A parse error's names the line on its
 *  first line and, on its last, a list of token names nobody needs — only
 *  what was found is kept. */
function firstLine(err: unknown): string {
  const lines = (err instanceof Error ? err.message : String(err)).split('\n').filter((l) => l.trim() !== '');
  const where = /^Parse error on line (\d+)/.exec(lines[0] ?? '');
  if (!where) return lines[0] ?? '';
  const got = /got '([^']+)'/.exec(lines[lines.length - 1])?.[1];
  return got === 'EOF'
    ? `the template ends before a tag or block is closed (line ${where[1]})`
    : `the template cannot be read at line ${where[1]}${got ? ` (unexpected ${got})` : ''}`;
}
