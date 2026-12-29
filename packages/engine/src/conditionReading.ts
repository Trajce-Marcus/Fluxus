// Reading a condition without running it (docs/WORKFLOW_VIEWER.md §4.3).
//
// A condition is asked "could you pass?" with only some things known: whether
// there is a record, a status or two, the roles held. Each part is true, false,
// or open (`null`), and `and`/`or`/`not` combine the three. Every other part
// goes to the language's own evaluator when all it uses is known, so capitals,
// blanks, `in`, `like` and `lower` cannot drift from what happens at run time.

import { evaluateAst, parseExpression } from '@fluxus/dsl';
import type { Expr } from '@fluxus/dsl';

/** A status: its text, or null for Blank. */
export type Status = string | null;

/** One status whatever its capitals, as the language compares text. */
export const statusKey = (status: Status): string => (status === null ? '' : status.toLowerCase());

/** What is known when a condition is read. Anything absent is open. */
export interface Known {
  /** False: there is no record yet, as when a create runs. */
  record: boolean;
  /** Statuses by path from the record: '' is its own, 'item' a loan's item. */
  statuses?: ReadonlyMap<string, Status>;
  /** Every role the person holds. */
  roleIds?: readonly string[];
}

/** A condition that parsed, one that did not, or none. */
export type ReadCondition = { kind: 'none' } | { kind: 'unreadable' } | { kind: 'read'; expr: Expr };

/** Dotted path of a plain member chain (`context.record.item`), else null. */
export function pathOf(expr: Expr): string | null {
  if (expr.kind === 'ident') return expr.name;
  if (expr.kind !== 'member') return null;
  const object = pathOf(expr.object);
  return object === null ? null : `${object}.${expr.name}`;
}

export function readCondition(source: unknown): ReadCondition {
  if (source === null || source === undefined || source === '') return { kind: 'none' };
  if (typeof source !== 'string') return { kind: 'unreadable' };
  if (source.trim() === '') return { kind: 'none' };
  try {
    return { kind: 'read', expr: parseExpression(source) };
  } catch {
    return { kind: 'unreadable' };
  }
}

/** The path of the record whose `status` this reads — '' for the record's own
 *  — or null when it reads something else. */
export function statusPath(expr: Expr): string | null {
  const path = pathOf(expr);
  if (path === 'context.record.status') return '';
  return path !== null && path.startsWith('context.record.') && path.endsWith('.status')
    ? path.slice('context.record.'.length, -'.status'.length)
    : null;
}

/** Every direct sub-expression. */
export function childrenOf(expr: Expr): Expr[] {
  switch (expr.kind) {
    case 'list': return expr.items;
    case 'object': return expr.entries.map((e) => e.value);
    case 'unary': return [expr.operand];
    case 'binary': return [expr.left, expr.right];
    case 'in': return [expr.target, expr.source];
    case 'between': return [expr.target, expr.lower, expr.upper];
    case 'like': return [expr.target, expr.pattern];
    case 'isnull': return [expr.target];
    case 'member': return [expr.object];
    case 'call': return [expr.callee, ...expr.args.map((a) => a.value)];
    case 'index': return [expr.object, expr.index];
    default: return [];
  }
}

function walk(expr: Expr, visit: (e: Expr) => void): void {
  visit(expr);
  for (const child of childrenOf(expr)) walk(child, visit);
}

/** Built-ins whose answer depends on their arguments alone. */
const PURE = new Set(['iif', 'lower', 'upper', 'trim', 'len', 'round', 'exact', 'date']);

function isKnown(expr: Expr, known: Known): boolean {
  switch (expr.kind) {
    case 'number': case 'string': case 'boolean': case 'null': return true;
    case 'ident': return false; // a bare root or name is never a value we hold
    case 'member': {
      const path = pathOf(expr);
      if (path === null) return false;
      if (path === 'context.user.roles') return known.roleIds !== undefined;
      if (path === 'context.record') return true;
      if (!path.startsWith('context.record.')) return false;
      if (!known.record) return true; // a path through no record is null
      const at = statusPath(expr);
      return at !== null && known.statuses?.has(at) === true;
    }
    case 'call':
      return expr.callee.kind === 'ident' && PURE.has(expr.callee.name)
        && expr.args.every((a) => isKnown(a.value, known));
    default: return childrenOf(expr).every((c) => isKnown(c, known));
  }
}

function hostFor(known: Known) {
  let record: Record<string, unknown> | null = null;
  if (known.record) {
    record = {};
    for (const [path, status] of known.statuses ?? []) {
      let at = record;
      for (const step of path === '' ? [] : path.split('.')) at = (at[step] ??= {}) as Record<string, unknown>;
      at.status = status;
    }
  }
  return { context: { record, user: { roles: [...(known.roleIds ?? [])] } } };
}

/** True, false, open — or an error, which the engine treats as not passing. */
type Outcome = true | false | null | 'error';

function outcome(expr: Expr, known: Known): Outcome {
  if (expr.kind === 'binary' && (expr.op === 'and' || expr.op === 'or')) {
    // The side that settles it alone: false for `and`, true for `or`.
    const settles = expr.op === 'or';
    const left = outcome(expr.left, known);
    if (left === settles || left === 'error') return left;
    const right = outcome(expr.right, known);
    if (left === !settles) return right;
    return right === settles ? settles : null;
  }
  if (expr.kind === 'unary' && expr.op === 'not') {
    const inner = outcome(expr.operand, known);
    return typeof inner === 'boolean' ? !inner : inner;
  }
  if (!isKnown(expr, known)) return null;
  try {
    const value = evaluateAst(expr, hostFor(known));
    if (value === null) return false; // a blank is false, not open
    return typeof value === 'boolean' ? value : 'error';
  } catch {
    return 'error';
  }
}

/** Whether a condition could pass: anything but a certain "no". One that
 *  cannot be read never passes, as when it runs (the gate fails closed). */
export function couldPass(condition: ReadCondition, known: Known): boolean {
  if (condition.kind === 'none') return true;
  if (condition.kind === 'unreadable') return false;
  const result = outcome(condition.expr, known);
  return result === true || result === null;
}

/** What a condition looks at. */
export interface ConditionFacts {
  /** Paths whose status it tests ('' is the record's own). */
  statusPaths: Set<string>;
  /** Statuses it compares with, and whose. */
  statuses: { path: string; status: string }[];
  /** Roles it names. */
  roleIds: Set<string>;
}

/** The status path a compared expression reads, through `lower(…)` and such. */
function comparedPath(expr: Expr): string | null {
  if (expr.kind === 'call' && expr.callee.kind === 'ident' && ['lower', 'upper', 'trim'].includes(expr.callee.name) && expr.args.length === 1) {
    return comparedPath(expr.args[0].value);
  }
  return statusPath(expr);
}

export function conditionFacts(condition: ReadCondition): ConditionFacts {
  const facts: ConditionFacts = { statusPaths: new Set(), statuses: [], roleIds: new Set() };
  if (condition.kind !== 'read') return facts;
  const compare = (a: Expr, b: Expr) => {
    const path = comparedPath(a);
    if (path === null) return;
    for (const item of b.kind === 'list' ? b.items : [b]) {
      if (item.kind === 'string' && item.value.trim() !== '') facts.statuses.push({ path, status: item.value });
    }
  };
  walk(condition.expr, (e) => {
    const path = statusPath(e);
    if (path !== null) facts.statusPaths.add(path);
    if (e.kind === 'binary' && (e.op === '=' || e.op === '!=')) {
      compare(e.left, e.right);
      compare(e.right, e.left);
    }
    if (e.kind === 'in') {
      compare(e.target, e.source);
      if (e.target.kind === 'string' && pathOf(e.source) === 'context.user.roles') facts.roleIds.add(e.target.value);
    }
  });
  return facts;
}

/** Whether any part stays open even with these things known — "+ more". */
export function dependsOnMore(condition: ReadCondition, known: Known): boolean {
  const open = (expr: Expr): boolean => {
    if (expr.kind === 'binary' && (expr.op === 'and' || expr.op === 'or')) return open(expr.left) || open(expr.right);
    if (expr.kind === 'unary' && expr.op === 'not') return open(expr.operand);
    return !isKnown(expr, known);
  };
  return condition.kind === 'read' && open(condition.expr);
}
