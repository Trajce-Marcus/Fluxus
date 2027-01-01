// Schema-aware static validation (DSL_SPEC §9) — the config-save-time check.
// Walks the AST tracking the static *shape* of each expression (record list of
// type T, record of type T, FK reference, scalar…) so unknown record types,
// unknown fields, and broken FK paths fail when the config is saved, not when
// a user runs the activity. Unknown/dynamic shapes (context, attributes, services)
// propagate silently — no false positives on host-defined content.
// Scripts add scope tracking (let/redeclare/shadowing) and mutation placement
// rules (before hooks validate only; bulk update needs a where; rows have no
// identity) — GRAMMAR §5, DSL_SPEC §6–§7.

import type { Arg, Expr, FunctionDecl, Stmt } from './ast';
import { parseExpression, parseFunction, parseScript } from './parser';
import { FluxSyntaxError } from './errors';
import { neverQueuedMessage, type ServiceModuleDef } from './host';
import { analyseFilter, type QuerySchema } from './queryFilter';

// ── Schema input (derived from the SDM by the host) ─────────────────────────────

export interface FieldSchema {
  /** Custom field type ('text' | 'int' | 'bool' | 'date' | 'fk_ref' | …). Optional — name checking works without it. */
  type?: string;
  /** Target record type when this field is an fk_ref. */
  fkTarget?: string;
}

export interface TypeSchema {
  fields: Record<string, FieldSchema>;
  /**
   * A type no script may change: `update()` and `delete()` on its records are
   * errors. The host says which — e.g. the platform's record of an app in an
   * operation's apps list, which changes only where it is set up.
   */
  readOnly?: boolean;
}

/** Manifest half of a service function — what the validator checks calls against. */
export interface ServiceFunctionSchema {
  params: string[];
  kind: 'read' | 'effect';
  /** Never queued (`ServiceFunctionDef.neverQueued`): `true`, or the refusal's own wording. */
  neverQueued?: boolean | string;
  /** The keys its first argument, a map, takes (`ServiceFunctionDef.mapKeys`). */
  mapKeys?: { required: string[]; optional: string[] };
  /** The fields of each row it returns (`ServiceFunctionDef.rowKeys`). */
  rowKeys?: string[];
}

export interface ServiceModuleSchema {
  functions: Record<string, ServiceFunctionSchema>;
}

export interface DslSchema {
  /** Record types by the name used after `records.` */
  types: Record<string, TypeSchema>;
  /**
   * Service modules by the name used after `services.` (Phase 3). When absent,
   * `services.*` passes through untyped (hosts without a registry); when
   * present, module/function existence, arity, and purity are enforced.
   */
  services?: Record<string, ServiceModuleSchema>;
}

export interface ValidateOptions {
  /** Record type of context.record (the activity's anchor), when known. */
  anchorType?: string;
  /** Whether `context.record_before` can be read: the after hook of an update. */
  recordBefore?: boolean;
  /**
   * Extra roots available at this embedding point (e.g. ['value'] for attribute
   * validation rules, ['event'] for page-builder callbacks). Treated as dynamic.
   */
  extraRoots?: string[];
  /**
   * Standard roots NOT available at this embedding point (e.g. ['attributes']
   * for activity-level availability conditions, which are evaluated before
   * capture begins). Referencing one is an error.
   */
  bannedRoots?: string[];
  /** Named functions callable at this embedding point (name → parameter list). */
  functions?: Record<string, { params: string[] }>;
}

export interface ScriptValidateOptions extends ValidateOptions {
  /**
   * 'before': the gate — mutations and `queue` are errors (DSL_SPEC §6).
   * 'after' (default): effects — mutations and `queue` allowed.
   * 'callback': UI callback scripts — waiting effect calls are the norm (no
   * queue-preference warning), but record mutations are errors: mutations
   * flow only through activities.
   */
  mode?: 'before' | 'after' | 'callback';
}

export interface Diagnostic {
  severity: 'error' | 'warning';
  message: string;
  line: number;
  col: number;
}

const ROOTS = new Set(['context', 'attributes', 'records', 'services']);

/** `model` is a root only where the model collections are declared (see
 *  `hasModelTypes`), so it is deliberately NOT in ROOTS: that set is what makes
 *  a name reserved everywhere — banning `let <root> = …` and warning on a field
 *  of the same name — and `model` is an ordinary word in a business model. */
const CONDITIONAL_ROOTS = new Set(['model']);

/** Model collections are ordinary record types under this prefix, invisible to
 *  scripts: `model.record_types` resolves `sdm_record_types` in the same type
 *  table (QUERYING_THE_MODEL §3). */
export const MODEL_PREFIX = 'sdm_';

const BUILTINS: Record<string, { min: number; max: number }> = {
  iif: { min: 3, max: 3 },
  date: { min: 1, max: 1 },
  now: { min: 0, max: 0 },
  exact: { min: 2, max: 2 },
  len: { min: 1, max: 1 },
  lower: { min: 1, max: 1 },
  upper: { min: 1, max: 1 },
  trim: { min: 1, max: 1 },
  abs: { min: 1, max: 1 },
  round: { min: 1, max: 2 },
  fail: { min: 1, max: 1 },
  warn: { min: 1, max: 1 },
  // invoke(activityId, params?) — run a GET activity and take its answer
  // (DSL_SPEC §5a). Read-only, so it is legal everywhere, before hooks
  // included; that is what makes it usable as a guard. Whether the id names a
  // real GET is checked where the model is in hand (engine validateModel),
  // not here — the DSL stays scope-blind.
  invoke: { min: 1, max: 2 },
};

const CHAIN_METHODS = new Set(['where', 'orderby', 'select', 'values', 'top']);
const DATE_METHODS = new Set(['adddays', 'addmonths', 'addyears']);
const LIST_PROPS = new Set(['count', 'first']);

/** Validate an expression-tier script against the SDM-derived schema. */
export function validateExpression(source: string, schema: DslSchema, options: ValidateOptions = {}): Diagnostic[] {
  let ast: Expr;
  try {
    ast = parseExpression(source);
  } catch (e) {
    if (e instanceof FluxSyntaxError) {
      return [{ severity: 'error', message: e.message, line: e.line, col: e.col }];
    }
    throw e;
  }
  const v = new Validator(schema, options, 'expression');
  v.check(ast, null);
  return v.diagnostics;
}

/** Validate a script-tier source (hook, headless workflow) against the schema. */
export function validateScript(source: string, schema: DslSchema, options: ScriptValidateOptions = {}): Diagnostic[] {
  let stmts: Stmt[];
  try {
    stmts = parseScript(source).body;
  } catch (e) {
    if (e instanceof FluxSyntaxError) {
      return [{ severity: 'error', message: e.message, line: e.line, col: e.col }];
    }
    throw e;
  }
  const v = new Validator(schema, options, options.mode ?? 'after');
  v.checkScript(stmts);
  return v.diagnostics;
}

/**
 * Validate a named function declaration. Bodies are checked in 'after' mode —
 * whether a mutation is allowed depends on the calling surface, which the
 * evaluator enforces at run time.
 */
export function validateFunction(source: string, schema: DslSchema, options: ValidateOptions = {}): Diagnostic[] {
  let decl: FunctionDecl;
  try {
    decl = parseFunction(source);
  } catch (e) {
    if (e instanceof FluxSyntaxError) {
      return [{ severity: 'error', message: e.message, line: e.line, col: e.col }];
    }
    throw e;
  }
  const v = new Validator(schema, options, 'after');
  v.checkFunction(decl);
  return v.diagnostics;
}

/** Manifest half of a service registry — what hosts hand to DslSchema.services. */
export function servicesSchema(modules: ServiceModuleDef[]): Record<string, ServiceModuleSchema> {
  const out: Record<string, ServiceModuleSchema> = {};
  for (const module of modules) {
    out[module.name] = {
      functions: Object.fromEntries(
        Object.entries(module.functions).map(([name, fn]) => {
          // A queued call runs after the activity, with no handle to pass on.
          if (fn.takesRun && !fn.neverQueued) {
            throw new Error(`services.${module.name}.${name} declares takesRun, so it must be neverQueued`);
          }
          return [name, {
            params: fn.params,
            kind: fn.kind,
            ...(fn.neverQueued ? { neverQueued: fn.neverQueued } : {}),
            ...(fn.mapKeys ? { mapKeys: fn.mapKeys } : {}),
            ...(fn.rowKeys ? { rowKeys: fn.rowKeys } : {}),
          }];
        }),
      ),
    };
  }
  return out;
}

/** D8 lint: warn about SDM fields that shadow root names inside query chains. */
export function lintSchema(schema: DslSchema): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const [typeName, type] of Object.entries(schema.types)) {
    for (const field of Object.keys(type.fields)) {
      if (ROOTS.has(field.toLowerCase())) {
        out.push({
          severity: 'warning',
          message: `Field '${field}' on '${typeName}' shadows the '${field.toLowerCase()}' root inside query methods`,
          line: 1,
          col: 1,
        });
      }
    }
  }
  return out;
}

// ── Shapes ──────────────────────────────────────────────────────────────────────

type Shape =
  | { kind: 'unknown' }                             // dynamic (context/attributes content)
  | { kind: 'scalar' }
  | { kind: 'recordsRoot' }
  | { kind: 'servicesRoot' }                        // only when schema.services is declared
  | { kind: 'modelRoot' }                           // the SDM's own collections
  | { kind: 'serviceModule'; name: string }
  | { kind: 'record'; type: string }
  // collection: bare `records.<type>` (create lives here); filtered: a where() ran (D13).
  // query: how far a chain that runs in the database has got (SERVER_DATA_LOADING
  // §5.1) — where* then orderby? then top?; absent once the rest runs in memory,
  // which is also what a list held in a variable is (ruling 8).
  | { kind: 'recordList'; type: string; collection?: boolean; filtered?: boolean; query?: 'where' | 'ordered' | 'topped' }
  | { kind: 'rowList'; keys: string[] }             // result of select()
  | { kind: 'row'; keys: string[] }
  | { kind: 'scalarList' }
  | { kind: 'date' };

const UNKNOWN: Shape = { kind: 'unknown' };
const SCALAR: Shape = { kind: 'scalar' };

type Mode = 'expression' | 'before' | 'after' | 'callback';

class Validator {
  readonly diagnostics: Diagnostic[] = [];
  private schema: DslSchema;
  private options: ValidateOptions;
  private mode: Mode;
  /** Variable shapes, one map per block (scripts tier). */
  private scopes: Map<string, Shape>[] = [];

  constructor(schema: DslSchema, options: ValidateOptions, mode: Mode) {
    this.schema = schema;
    this.options = options;
    this.mode = mode;
  }

  private error(expr: Expr | Stmt, message: string): void {
    this.diagnostics.push({ severity: 'error', message, line: expr.pos.line, col: expr.pos.col });
  }

  private warning(expr: Expr | Stmt, message: string): void {
    this.diagnostics.push({ severity: 'warning', message, line: expr.pos.line, col: expr.pos.col });
  }

  // ── Services (Phase 3) ────────────────────────────────────────────────────────

  /** Case-insensitive module lookup; null when the registry has no such module. */
  private serviceModule(name: string): { name: string; schema: ServiceModuleSchema } | null {
    const services = this.schema.services;
    if (!services) return null;
    const lower = name.toLowerCase();
    for (const [key, schema] of Object.entries(services)) {
      if (key.toLowerCase() === lower) return { name: key, schema };
    }
    return null;
  }

  /**
   * Check one service call: function existence, arity, a literal map's keys
   * against `mapKeys`, and purity. Checking each argument is the caller's job.
   * `queued` calls skip the purity complaint — `queue` IS the sanctioned
   * effect path.
   */
  private serviceCall(
    moduleName: string,
    fnName: string,
    at: Expr,
    args: Arg[],
    opts: { queued: boolean },
  ): Shape {
    const argCount = args.length;
    const module = this.serviceModule(moduleName);
    if (module === null) return UNKNOWN; // caller reported the unknown module
    let fn: ServiceFunctionSchema | null = null;
    let fnKey = fnName;
    const lower = fnName.toLowerCase();
    for (const [key, f] of Object.entries(module.schema.functions)) {
      if (key.toLowerCase() === lower) {
        fn = f;
        fnKey = key;
        break;
      }
    }
    if (fn === null) {
      this.error(at, `Service '${module.name}' has no function '${fnName}'`);
      return UNKNOWN;
    }
    const label = `services.${module.name}.${fnKey}`;
    if (argCount !== fn.params.length) {
      this.error(
        at,
        `${label}(${fn.params.join(', ')}) takes ${fn.params.length} argument${fn.params.length === 1 ? '' : 's'}, got ${argCount}`,
      );
    }
    const map = args[0]?.value;
    if (fn.mapKeys && map?.kind === 'object') {
      // Keys compare without case, as identifiers do (GRAMMAR §1).
      const allowed = [...fn.mapKeys.required, ...fn.mapKeys.optional];
      const lowered = new Set(allowed.map((k) => k.toLowerCase()));
      const given = new Set(map.entries.map((e) => e.key.toLowerCase()));
      for (const entry of map.entries) {
        if (!lowered.has(entry.key.toLowerCase())) {
          this.error(map, `${label} has no key '${entry.key}' — it takes ${allowed.map((k) => `'${k}'`).join(', ')}`);
        }
      }
      for (const key of fn.mapKeys.required) {
        if (!given.has(key.toLowerCase())) this.error(map, `${label} needs '${key}'`);
      }
    }
    if (fn.neverQueued && opts.queued) {
      this.error(at, neverQueuedMessage(label, fn.neverQueued));
    }
    if (fn.kind === 'effect' && !opts.queued) {
      if (this.mode === 'expression') {
        this.error(at, `'${label}' has effects — services with effects run in after hooks`);
      } else if (this.mode === 'before') {
        // A function that cannot be queued is not told to queue.
        this.error(at, fn.neverQueued
          ? `Before hooks validate only — call '${label}' in the after hook`
          : `Before hooks validate only — queue '${label}' in the after hook`);
      } else if (this.mode === 'after' && !fn.neverQueued) {
        this.warning(at, `'${label}' has effects — a waiting call is non-transactional; prefer 'queue ${label}(…)'`);
      }
      // 'callback': waiting effect calls are the norm (UI effects), no complaint.
    }
    if (fn.rowKeys) return { kind: 'rowList', keys: fn.rowKeys };
    return UNKNOWN;
  }

  // ── Statements (scripts tier) ─────────────────────────────────────────────────

  checkScript(stmts: Stmt[]): void {
    this.scopes.push(new Map());
    stmts.forEach((s) => this.checkStmt(s));
    this.scopes.pop();
  }

  checkFunction(decl: FunctionDecl): void {
    this.scopes.push(new Map());
    for (const param of decl.params) {
      this.declare(param, UNKNOWN, decl);
    }
    decl.body.forEach((s) => this.checkStmt(s));
    this.scopes.pop();
  }

  private checkStmt(stmt: Stmt): void {
    switch (stmt.kind) {
      case 'let': {
        const shape = this.check(stmt.value, null);
        this.declare(stmt.name, shape, stmt);
        return;
      }
      case 'assign': {
        const shape = this.check(stmt.value, null);
        if (stmt.target.kind === 'ident') {
          const name = stmt.target.name;
          if (ROOTS.has(name)) {
            this.error(stmt, `'${name}' is a root and cannot be assigned`);
            return;
          }
          const scope = this.scopeWith(name);
          if (scope === null) {
            this.error(stmt, `Unknown variable '${name}' — declare it with 'let ${name} = …'`);
            return;
          }
          scope.set(name, held(shape));
          return;
        }
        const object = this.check(stmt.target.object, null);
        if (object.kind === 'record') {
          this.error(
            stmt,
            `Records are read-only values — use .update({ ${stmt.target.name}: … }) to change '${stmt.target.name}'`,
          );
        } else if (object.kind !== 'unknown' && object.kind !== 'row' && object.kind !== 'rowList') {
          this.error(stmt, `Cannot set '.${stmt.target.name}' on this value`);
        }
        return;
      }
      case 'if': {
        this.check(stmt.cond, null);
        this.scopes.push(new Map());
        stmt.then.forEach((s) => this.checkStmt(s));
        this.scopes.pop();
        if (stmt.else) {
          this.scopes.push(new Map());
          stmt.else.forEach((s) => this.checkStmt(s));
          this.scopes.pop();
        }
        return;
      }
      case 'foreach': {
        const source = this.check(stmt.source, null);
        this.scopes.push(new Map());
        this.declare(stmt.name, this.elementOf(source), stmt);
        stmt.body.forEach((s) => this.checkStmt(s));
        this.scopes.pop();
        return;
      }
      case 'queue': {
        if (this.mode === 'before') {
          this.error(stmt, "'queue' runs in after hooks only — before hooks validate, they don't act");
        }
        if (!isServiceCall(stmt.call.callee)) {
          this.error(stmt, "'queue' needs a service call: queue services.module.fn(...)");
        } else if (this.schema.services) {
          // queue services.<module>.<fn>(...) — resolve module + function against
          // the registry; `queue` is the effect path, so purity is not flagged.
          const callee = stmt.call.callee as Expr & { kind: 'member' };
          const moduleExpr = callee.object as Expr & { kind: 'member' };
          const module = this.serviceModule(moduleExpr.name);
          if (module === null) {
            this.error(moduleExpr, `Unknown service module '${moduleExpr.name}'`);
          } else {
            this.serviceCall(module.name, callee.name, callee, stmt.call.args, { queued: true });
          }
        }
        stmt.call.args.forEach((arg) => this.check(arg.value, null));
        return;
      }
      case 'return':
        if (stmt.value) this.check(stmt.value, null);
        return;
      case 'exprstmt':
        this.check(stmt.expr, null);
        return;
    }
  }

  private declare(name: string, shape: Shape, at: Expr | Stmt | FunctionDecl): void {
    const here = { pos: at.pos } as Stmt;
    if (ROOTS.has(name) || this.options.extraRoots?.some((r) => r.toLowerCase() === name)) {
      this.error(here, `'${name}' is a root and cannot be redeclared`);
      return;
    }
    if (name in BUILTINS || this.functionSpec(name) !== null) {
      this.error(here, `'${name}' is a function name and cannot be redeclared`);
      return;
    }
    const scope = this.scopes[this.scopes.length - 1];
    if (scope.has(name)) {
      this.error(here, `'${name}' is already declared in this block`);
      return;
    }
    scope.set(name, held(shape));
  }

  private scopeWith(name: string): Map<string, Shape> | null {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      if (this.scopes[i].has(name)) return this.scopes[i];
    }
    return null;
  }

  private lookupVar(name: string): Shape | null {
    return this.scopeWith(name)?.get(name) ?? null;
  }

  private functionSpec(name: string): { params: string[] } | null {
    const fns = this.options.functions;
    if (!fns) return null;
    if (name in fns) return fns[name];
    for (const key of Object.keys(fns)) {
      if (key.toLowerCase() === name) return fns[key];
    }
    return null;
  }

  /** itemType: record type whose fields are in bare-field scope (inside chain args), else null. */
  check(expr: Expr, itemType: string | null): Shape {
    switch (expr.kind) {
      case 'number':
      case 'string':
      case 'boolean':
      case 'null':
        return SCALAR;

      case 'ident': {
        if (itemType !== null) {
          if (expr.name === 'id') return SCALAR;
          const field = this.fieldOf(itemType, expr.name);
          if (field !== null) return this.fieldShape(field);
          // fall through to variables and roots — the outer scope is still visible inside chains
        }
        const variable = this.lookupVar(expr.name);
        if (variable !== null) return variable;
        if (ROOTS.has(expr.name) && this.options.bannedRoots?.some((r) => r.toLowerCase() === expr.name)) {
          this.error(expr, `'${expr.name}' is not available at this embedding point`);
          return UNKNOWN;
        }
        if (expr.name === 'records') return { kind: 'recordsRoot' };
        // The model reuses the record machinery wholesale — same type table,
        // same shapes, same chain — so it needs a root marker and nothing else.
        //
        // Only a root where the model types are actually declared. Otherwise
        // `model` stays an ordinary name, so adding this root does not make it
        // a reserved word in every host — `let model = 1` and a record type
        // with a field keyed `model` (vehicle model, equipment model) go on
        // working everywhere the editor is not.
        if (expr.name === 'model' && this.hasModelTypes()) return { kind: 'modelRoot' };
        if (expr.name === 'services' && this.schema.services) return { kind: 'servicesRoot' };
        if (expr.name === 'model' && !this.hasModelTypes()) {
          // Same reasoning as the evaluator's: an ordinary name here, but the
          // useful error names the reason rather than calling it a typo. A
          // declared `let model = …` already won above, so this only fires for
          // a genuine attempt to reach the model.
          this.error(expr, "'model' is not available at this embedding point");
          return UNKNOWN;
        }
        if (ROOTS.has(expr.name)) return UNKNOWN;
        if (this.options.extraRoots?.some((r) => r.toLowerCase() === expr.name)) return UNKNOWN;
        if (itemType !== null) {
          this.error(expr, `'${itemType}' has no field '${expr.name}'`);
        } else {
          this.error(expr, `Unknown name '${expr.name}' — bare field names are only available inside query methods`);
        }
        return UNKNOWN;
      }

      case 'list':
        expr.items.forEach((item) => this.check(item, itemType));
        return { kind: 'scalarList' };

      case 'object':
        expr.entries.forEach((entry) => this.check(entry.value, itemType));
        return { kind: 'row', keys: expr.entries.map((e) => e.key) };

      case 'unary':
        this.check(expr.operand, itemType);
        return SCALAR;

      case 'binary': {
        const sides = [this.check(expr.left, itemType), this.check(expr.right, itemType)];
        if (['-', '*', '/', '%'].includes(expr.op) && sides.some((s) => s.kind === 'date')) {
          this.error(expr, `'${expr.op}' needs numbers, not a date — to move a date, use .addDays(n), .addMonths(n) or .addYears(n)`);
        }
        return SCALAR;
      }

      case 'in':
        this.check(expr.target, itemType);
        this.check(expr.source, itemType);
        return SCALAR;

      case 'between':
        this.check(expr.target, itemType);
        this.check(expr.lower, itemType);
        this.check(expr.upper, itemType);
        return SCALAR;

      case 'like':
        this.check(expr.target, itemType);
        this.check(expr.pattern, itemType);
        return SCALAR;

      case 'isnull':
        this.check(expr.target, itemType);
        return SCALAR;

      case 'index':
        this.check(expr.index, itemType);
        return this.elementOf(this.check(expr.object, itemType));

      case 'member':
        return this.member(this.check(expr.object, itemType), expr, itemType);

      case 'call':
        return this.call(expr, itemType);
    }
  }

  // ── Member shapes ─────────────────────────────────────────────────────────────

  /** Whether this host declared the model collections. When it did not,
   *  `model` is not a root at all — see the reasoning at its use. */
  private hasModelTypes(): boolean {
    for (const key of Object.keys(this.schema.types)) {
      if (key.startsWith(MODEL_PREFIX)) return true;
    }
    return false;
  }

  private member(object: Shape, expr: Expr & { kind: 'member' }, itemType: string | null): Shape {
    const name = expr.name;

    switch (object.kind) {
      case 'recordsRoot': {
        if (name.startsWith(MODEL_PREFIX)) {
          this.error(expr, `'${name}' is a model collection — reach it as model.${name.slice(MODEL_PREFIX.length)}`);
          return UNKNOWN;
        }
        if (!(name in this.schema.types)) {
          this.error(expr, `Unknown record type '${name}'`);
          return UNKNOWN;
        }
        return { kind: 'recordList', type: name, collection: true, query: 'where' };
      }

      case 'modelRoot': {
        // A host that did not declare the model types has none in its schema,
        // so this is the clean failure that keeps exposure opt-in.
        const type = MODEL_PREFIX + name;
        if (!(type in this.schema.types)) {
          this.error(expr, `Unknown model collection '${name}'`);
          return UNKNOWN;
        }
        return { kind: 'recordList', type, collection: true, query: 'where' };
      }

      case 'servicesRoot': {
        const module = this.serviceModule(name);
        if (module === null) {
          this.error(expr, `Unknown service module '${name}'`);
          return UNKNOWN;
        }
        return { kind: 'serviceModule', name: module.name };
      }

      case 'serviceModule': {
        // identifiers arrive lowercased — recover the declared casing for the message
        const declared =
          Object.keys(this.serviceModule(object.name)?.schema.functions ?? {}).find(
            (k) => k.toLowerCase() === name,
          ) ?? name;
        this.error(expr, `Service functions are called, not read: services.${object.name}.${declared}(…)`);
        return UNKNOWN;
      }

      case 'record': {
        if (name === 'id') return SCALAR;
        const field = this.fieldOf(object.type, name);
        if (field !== null) return this.fieldShape(field);
        const reverse = this.reverseOf(object.type, name);
        if (reverse !== null) return { kind: 'recordList', type: reverse, query: 'where' };
        this.error(expr, `'${object.type}' has no field '${name}'`);
        return UNKNOWN;
      }

      case 'recordList': {
        if (name === 'count') return SCALAR;
        if (name === 'first') return { kind: 'record', type: object.type };
        if (CHAIN_METHODS.has(name)) {
          this.error(expr, `'${name}' is a method — call it: .${name}(...)`);
          return UNKNOWN;
        }
        this.error(expr, `Lists have no property '${name}'`);
        return UNKNOWN;
      }

      case 'rowList': {
        if (name === 'count') return SCALAR;
        if (name === 'first') return { kind: 'row', keys: object.keys };
        if (CHAIN_METHODS.has(name)) {
          this.error(expr, `'${name}' is a method — call it: .${name}(...)`);
          return UNKNOWN;
        }
        this.error(expr, `Lists have no property '${name}'`);
        return UNKNOWN;
      }

      case 'scalarList': {
        if (name === 'count') return SCALAR;
        if (name === 'first') return SCALAR;
        this.error(expr, `Lists have no property '${name}'`);
        return UNKNOWN;
      }

      case 'row': {
        if (!object.keys.some((k) => k.toLowerCase() === name)) {
          this.error(expr, `This row has no column '${name}' (columns: ${object.keys.join(', ')})`);
        }
        return UNKNOWN;
      }

      case 'unknown': {
        // context.record is typable when the host declares the anchor type
        if (this.options.anchorType && this.isCtxRecord(expr)) {
          return { kind: 'record', type: this.options.anchorType };
        }
        if (name === 'record_before' && expr.object.kind === 'ident' && expr.object.name === 'context') {
          if (!this.options.recordBefore) {
            this.error(expr, 'context.record_before can only be read in the after hook of an update');
          } else if (this.options.anchorType) {
            return { kind: 'record', type: this.options.anchorType };
          }
        }
        return UNKNOWN;
      }

      case 'scalar':
      case 'date':
        this.error(expr, `Cannot access '.${name}' on a ${object.kind === 'date' ? 'date' : 'simple value'}`);
        return UNKNOWN;
    }
  }

  private isCtxRecord(expr: Expr & { kind: 'member' }): boolean {
    return expr.name === 'record' && expr.object.kind === 'ident' && expr.object.name === 'context';
  }

  // ── Calls ─────────────────────────────────────────────────────────────────────

  private call(expr: Expr & { kind: 'call' }, itemType: string | null): Shape {
    const { callee } = expr;

    if (callee.kind === 'ident') {
      const spec = BUILTINS[callee.name];
      if (!spec) {
        const fn = this.functionSpec(callee.name);
        if (fn !== null) {
          if (expr.args.length !== fn.params.length) {
            this.error(
              expr,
              `${callee.name}() takes ${fn.params.length} argument${fn.params.length === 1 ? '' : 's'}, got ${expr.args.length}`,
            );
          }
          expr.args.forEach((arg) => this.check(arg.value, itemType));
          return UNKNOWN;
        }
        this.error(expr, `Unknown function '${callee.name}'`);
        expr.args.forEach((arg) => this.check(arg.value, itemType));
        return UNKNOWN;
      }
      if ((callee.name === 'fail' || callee.name === 'warn') && this.mode === 'expression') {
        this.error(expr, `${callee.name}() belongs to scripts (hooks, functions), not expressions`);
      }
      if (expr.args.length < spec.min || expr.args.length > spec.max) {
        const wants = spec.min === spec.max ? `${spec.min}` : `${spec.min}–${spec.max}`;
        this.error(expr, `${callee.name}() takes ${wants} argument${spec.max === 1 ? '' : 's'}, got ${expr.args.length}`);
      }
      expr.args.forEach((arg) => this.check(arg.value, itemType));
      if (callee.name === 'now' || callee.name === 'date') return { kind: 'date' };
      // A GET's answer is whatever its `returns` yields — a scalar, a row, a
      // list. Only the activity knows, so the shape stays open here.
      if (callee.name === 'invoke') return UNKNOWN;
      return SCALAR;
    }

    if (callee.kind === 'member') {
      const object = this.check(callee.object, itemType);
      const method = callee.name;

      if (method === 'create' || method === 'update' || method === 'delete') {
        const handled = this.mutation(object, method, expr, itemType);
        if (handled !== null) return handled;
        // not a records mutation — fall through (e.g. a service module's own method)
      }
      if (method === 'addactivity') {
        const handled = this.addActivityCall(object, expr, itemType);
        if (handled !== null) return handled;
      }

      if (object.kind === 'rowList' && CHAIN_METHODS.has(method)) {
        // Inside the method a row's columns are bare names, as a record's fields are.
        this.scopes.push(new Map(object.keys.map((key) => [key.toLowerCase(), UNKNOWN])));
        const shape = this.chain(object, method, expr, itemType);
        this.scopes.pop();
        return shape;
      }
      if ((object.kind === 'recordList' || object.kind === 'scalarList') && CHAIN_METHODS.has(method)) {
        return this.chain(object, method, expr, itemType);
      }
      if (object.kind === 'date' && DATE_METHODS.has(method)) {
        if (expr.args.length !== 1) this.error(expr, `${method}() takes 1 argument`);
        expr.args.forEach((arg) => this.check(arg.value, itemType));
        return { kind: 'date' };
      }
      if (object.kind === 'serviceModule') {
        const shape = this.serviceCall(object.name, method, expr, expr.args, { queued: false });
        expr.args.forEach((arg) => this.check(arg.value, itemType));
        return shape;
      }
      if (object.kind === 'unknown') {
        // services.x.y(...) without a registry, and other host-defined calls —
        // arguments still get checked
        expr.args.forEach((arg) => this.check(arg.value, itemType));
        return UNKNOWN;
      }
      if ((object.kind === 'recordList' || object.kind === 'rowList' || object.kind === 'scalarList') && LIST_PROPS.has(method)) {
        this.error(expr, `'${method}' is a property, not a method — drop the parentheses: .${method}`);
        return UNKNOWN;
      }
      this.error(expr, `Unknown method '${method}'`);
      expr.args.forEach((arg) => this.check(arg.value, itemType));
      return UNKNOWN;
    }

    this.error(expr, 'This is not something that can be called');
    return UNKNOWN;
  }

  /**
   * Mutation placement rules (D13/D14, DSL_SPEC §6–§7). Returns null when the
   * call is not a records mutation and should fall through to generic handling.
   */
  private mutation(object: Shape, method: 'create' | 'update' | 'delete', expr: Expr & { kind: 'call' }, itemType: string | null): Shape | null {
    const target =
      object.kind === 'record' || object.kind === 'recordList' || object.kind === 'rowList' ? object : null;
    if (target === null && !(object.kind === 'unknown' && this.isCtxRecordChain(expr.callee))) return null;

    if (this.mode === 'expression') {
      this.error(expr, `${method}() is not allowed in expressions — mutations run in after hooks`);
    } else if (this.mode === 'before') {
      this.error(expr, `Before hooks validate only — move ${method}() to the after hook`);
    } else if (this.mode === 'callback') {
      this.error(expr, `${method}() is not allowed in callbacks — mutations flow through activities (services.activities.run)`);
    }

    const type =
      object.kind === 'record' || object.kind === 'recordList'
        ? object.type
        : this.options.anchorType ?? null;

    if (method !== 'create' && type !== null && this.schema.types[type]?.readOnly) {
      this.error(expr, `${type} records never change through a script — ${method}() is not allowed on them`);
    }

    if (method === 'create') {
      if (object.kind !== 'recordList' || !object.collection) {
        this.error(expr, 'create is collection-level: records.<type>.create({...})');
        expr.args.forEach((arg) => this.check(arg.value, itemType));
        return UNKNOWN;
      }
      this.checkFieldsArg(expr, object.type, itemType, 'create');
      return { kind: 'record', type: object.type };
    }

    if (method === 'delete') {
      // Deleting destroys the record and its history, so the same two rules as
      // bulk update apply — identity is required, and "everything" must be said
      // out loud rather than fallen into.
      if (object.kind === 'rowList') {
        this.error(expr, 'Projected rows have no identity and cannot be deleted — delete the records themselves');
        return UNKNOWN;
      }
      if (object.kind === 'recordList' && !object.filtered) {
        this.error(expr, `Bulk delete needs a filter: records.${object.type}.where(...).delete() — deleting every record must say .where(true)`);
      }
      if (expr.args.length !== 0) this.error(expr, 'delete() takes no arguments');
      expr.args.forEach((arg) => this.check(arg.value, itemType));
      if (object.kind === 'record') return object;
      if (object.kind === 'recordList') return SCALAR; // bulk delete yields the affected count
      return UNKNOWN;
    }

    // update
    if (object.kind === 'rowList') {
      this.error(expr, 'Projected rows have no identity and cannot be updated — update the records themselves');
      expr.args.forEach((arg) => this.check(arg.value, itemType));
      return UNKNOWN;
    }
    if (object.kind === 'recordList' && !object.filtered) {
      this.error(expr, `Bulk update needs a filter: records.${object.type}.where(...).update({...}) — updating every record must say .where(true)`);
    }
    this.checkFieldsArg(expr, type, itemType, 'update');
    if (object.kind === 'record') return object;
    if (object.kind === 'recordList') return SCALAR; // bulk update yields the affected count
    return UNKNOWN;
  }

  /**
   * `r.addActivity('<activity id>', { … })` (FILES_AND_AUTOMATION_ENTRIES 4.2):
   * a mutation, so after hooks only; on one record, never a list; an activity
   * id and an object. Whether the id names an activity that may be started is
   * the model's to say (validateModel). Null when the call is not on a record.
   */
  private addActivityCall(object: Shape, expr: Expr & { kind: 'call' }, itemType: string | null): Shape | null {
    const onRecord = object.kind === 'record' || (object.kind === 'unknown' && this.isCtxRecordChain(expr.callee));
    const onList = object.kind === 'recordList' || object.kind === 'rowList';
    if (!onRecord && !onList) return null;

    if (this.mode === 'expression') {
      this.error(expr, 'addActivity() is not allowed in expressions — it runs in after hooks');
    } else if (this.mode === 'before') {
      this.error(expr, 'Before hooks validate only — move addActivity() to the after hook');
    } else if (this.mode === 'callback') {
      this.error(expr, 'addActivity() is not allowed in callbacks — run activities through services.activities.run');
    }
    if (onList) this.error(expr, 'addActivity runs on one record, not a list');

    const type = object.kind === 'record' ? object.type : this.options.anchorType ?? null;
    if (type !== null && this.schema.types[type]?.readOnly) {
      this.error(expr, `${type} records never change through a script — addActivity() is not allowed on them`);
    }
    if (expr.args.length !== 2) {
      this.error(expr, "addActivity() takes an activity id and an object: addActivity('act_…', { attribute: value, … })");
    }
    expr.args.forEach((arg) => this.check(arg.value, itemType));
    return UNKNOWN;
  }

  /** `context.record.update(...)` (or deeper) when the anchor type is not declared: still a mutation. */
  private isCtxRecordChain(callee: Expr): boolean {
    let node = callee;
    while (node.kind === 'member') {
      if (this.isCtxRecord(node)) return true;
      node = node.object;
    }
    return false;
  }

  /** The single object argument of create/update; keys checked against the target type. */
  private checkFieldsArg(expr: Expr & { kind: 'call' }, type: string | null, itemType: string | null, what: string): void {
    if (expr.args.length !== 1) {
      this.error(expr, `${what}() takes one object: ${what}({ field: value, … })`);
      expr.args.forEach((arg) => this.check(arg.value, itemType));
      return;
    }
    const arg = expr.args[0].value;
    this.check(arg, itemType);
    if (arg.kind !== 'object') return; // dynamic argument — checked at run time
    if (type === null || !(type in this.schema.types)) return;
    for (const entry of arg.entries) {
      if (entry.key === 'id') {
        this.error(arg, `'id' is not writable`);
        continue;
      }
      if (this.fieldOf(type, entry.key.toLowerCase()) === null) {
        this.error(arg, `'${type}' has no field '${entry.key}'`);
      }
    }
  }

  private chain(object: Shape & { kind: 'recordList' | 'rowList' | 'scalarList' }, method: string, expr: Expr & { kind: 'call' }, outerItemType: string | null): Shape {
    // Bare-field scope for chain args: the element type when filtering records.
    const innerType = object.kind === 'recordList' ? object.type : outerItemType;
    const checkArg = (arg: Arg) => this.check(arg.value, innerType);

    // Where the chain still runs in the database, its filters and sort keys
    // must be able to become SQL (SERVER_DATA_LOADING §5.2, §5.6).
    const stage = object.kind === 'recordList' ? object.query : undefined;
    const inDatabase = (arg: Arg) => {
      if (object.kind === 'recordList') this.queryFilter(arg.value, object.type, method === 'orderby');
    };

    switch (method) {
      case 'where':
        if (expr.args.length !== 1) this.error(expr, 'where() takes one condition');
        expr.args.forEach(checkArg);
        if (stage === 'where') expr.args.forEach(inDatabase);
        return object.kind === 'recordList'
          ? { ...object, collection: false, filtered: true, query: stage === 'where' ? 'where' : undefined }
          : object;
      case 'top':
        if (expr.args.length !== 1) this.error(expr, 'top() takes one number');
        expr.args.forEach((arg) => this.check(arg.value, outerItemType));
        return object.kind === 'recordList'
          ? { ...object, collection: false, query: stage === 'where' || stage === 'ordered' ? 'topped' : undefined }
          : object;
      case 'orderby':
        if (expr.args.length === 0) this.error(expr, 'orderBy() needs at least one field');
        expr.args.forEach(checkArg);
        if (stage === 'where') expr.args.forEach(inDatabase);
        return object.kind === 'recordList'
          ? { ...object, collection: false, query: stage === 'where' ? 'ordered' : undefined }
          : object;
      case 'select': {
        if (expr.args.length === 0) this.error(expr, 'select() needs at least one field');
        const keys: string[] = [];
        for (const arg of expr.args) {
          checkArg(arg);
          if (arg.alias) keys.push(arg.alias);
          else if (arg.value.kind === 'ident') keys.push(arg.value.name);
          else this.error(arg.value, 'Give this select expression a name: alias: expression');
        }
        return { kind: 'rowList', keys };
      }
      case 'values':
        if (expr.args.length !== 1) this.error(expr, 'values() takes one field');
        expr.args.forEach(checkArg);
        return { kind: 'scalarList' };
      default:
        this.error(expr, `Unknown chain method '${method}'`);
        return UNKNOWN;
    }
  }

  /** Report the parts of a filter or sort key that cannot become SQL (§5.2). */
  private queryFilter(expr: Expr, type: string, sortKey: boolean): void {
    for (const refusal of analyseFilter(expr, type, this.querySchema(), MODEL_PREFIX, sortKey).refusals) {
      this.error(refusal.expr, refusal.message);
    }
  }

  private querySchema(): QuerySchema {
    return {
      fields: (type) => {
        const schema = this.schema.types[type];
        if (!schema) return null;
        return Object.fromEntries(Object.entries(schema.fields).map(([key, field]) => [key, field.type ?? 'text']));
      },
      fkTarget: (type, key) => this.schema.types[type]?.fields[key]?.fkTarget ?? null,
      reverseRef: (type, name) => this.reverseOf(type, name) !== null,
    };
  }

  // ── Schema lookups (case-insensitive) ─────────────────────────────────────────

  private fieldOf(typeName: string, fieldName: string): FieldSchema | null {
    const type = this.schema.types[typeName];
    if (!type) return null;
    if (fieldName in type.fields) return type.fields[fieldName];
    for (const key of Object.keys(type.fields)) {
      if (key.toLowerCase() === fieldName) return type.fields[key];
    }
    return null;
  }

  private fieldShape(field: FieldSchema): Shape {
    if (field.fkTarget) {
      if (!(field.fkTarget in this.schema.types)) return UNKNOWN; // broken schema — lint elsewhere
      return { kind: 'record', type: field.fkTarget }; // FK auto-deref: dots continue into the target
    }
    if (field.type === 'date' || field.type === 'datetime') return { kind: 'date' };
    return SCALAR;
  }

  /** Reverse-FK navigation (D12): `record.<sourceType>` where sourceType has an FK to this type. */
  private reverseOf(typeName: string, name: string): string | null {
    for (const [sourceName, source] of Object.entries(this.schema.types)) {
      if (sourceName.toLowerCase() !== name) continue;
      for (const field of Object.values(source.fields)) {
        if (field.fkTarget === typeName) return sourceName;
      }
    }
    return null;
  }

  private elementOf(shape: Shape): Shape {
    switch (shape.kind) {
      case 'recordList':
        return { kind: 'record', type: shape.type };
      case 'rowList':
        return { kind: 'row', keys: shape.keys };
      case 'scalarList':
        return SCALAR;
      default:
        return UNKNOWN;
    }
  }
}

/** A list held in a variable is filtered in memory (ruling 8), not queried. */
function held(shape: Shape): Shape {
  return shape.kind === 'recordList' && shape.query ? { ...shape, query: undefined } : shape;
}

/** `queue`'s operand must be a call on a member chain rooted at `services`. */
function isServiceCall(callee: Expr): boolean {
  let node = callee;
  while (node.kind === 'member') node = node.object;
  return node.kind === 'ident' && node.name === 'services';
}
