// Save-time page validation (ROADMAP item 5, PAGE_WIRING_DESIGN decision 7):
// the page file is a declarative definition validated against the model —
// component names against the registry, bindings against component schemas,
// expressions and callback scripts against the SDM schema + declared roots,
// activity references against real activity ids. Same posture as the engine's
// config-save validation: diagnostics land on the console.

import { parseExpression, parseScript, type Call, type Diagnostic, type Stmt } from '@fluxus/dsl';
import type { PageDef } from './pageDef';
import { componentManifests } from './componentManifests';
import { hasHoles, holes } from './interpolate';
import { activityIdsIn } from './pageHost';

export interface PageFinding {
  where: string;
  diagnostic: Diagnostic;
}

/** The slice of the PageRuntime handle validation needs — kept narrow so this
 *  module doesn't import the runtime factory (no cycle). */
export interface PageValidationHost {
  validateExpression(source: string): Diagnostic[];
  /**
   * The same validation with `records` banned, so a direct record read is
   * reported rather than accepted (2026-08-16). Its findings become warnings
   * here — reading records inline is still legal, it just answers nothing in a
   * host that holds none.
   */
  validateExpressionWithoutRecords(source: string): Diagnostic[];
  validateCallback(source: string): Diagnostic[];
  validateServerExpression(source: string): Diagnostic[];
  /** Whether the model has this activity, in use or not. */
  hasActivity(activityId: string): boolean;
  findActivity(activityId: string): { activity: { record_map?: string }; typeDef?: { id: string } | null } | null;
  /** The record type a page declares itself about, with the workflow that
   *  says how one is created. Null when the model has no such type. */
  findRecordType(typeId: string): {
    workflow: { activities: { record_map?: string; attributes: { key: string; required?: boolean }[] }[] };
  } | null;
}

const note = (findings: PageFinding[], where: string, message: string, severity: Diagnostic['severity'] = 'error') => {
  findings.push({ where, diagnostic: { severity, message, line: 1, col: 1 } });
};

export function validatePage(host: PageValidationHost, def: PageDef): PageFinding[] {
  const findings: PageFinding[] = [];

  checkPageRecord(host, def, findings);
  checkOpeningActivity(host, def, findings);

  for (const [slotId, config] of Object.entries(def.slotConfigs ?? {})) {
    if (!config) continue;
    const where = (part: string) => `slot '${slotId}' (${config.componentName}) ${part}`;

    const manifest = componentManifests[config.componentName];
    if (!manifest) {
      note(findings, `slot '${slotId}'`, `Unknown component '${config.componentName}' — not in the registry`);
      continue;
    }
    const schemaByName = new Map(manifest.schema.map((p) => [p.name, p]));

    // Static config keys must be declared static-config props.
    for (const [key, value] of Object.entries(config.staticConfig)) {
      const prop = schemaByName.get(key);
      if (!prop) note(findings, where(`prop '${key}'`), `'${manifest.name}' has no prop '${key}'`);
      else if (prop.kind !== 'static-config') note(findings, where(`prop '${key}'`), `'${key}' is ${prop.kind}, not static-config`);

      // Typed-in text may carry `{{ expression }}` holes (2026-09-13), and an
      // expression is an expression wherever it is written: the same check a
      // dynamic prop gets, said at save, where it can still be fixed. Without
      // this a typo inside a hole would first be heard about at render, as a
      // red banner in front of whoever opened the page.
      if (!hasHoles(value)) continue;
      for (const hole of holes(value)) {
        const w = where(`text '${key}'`);
        for (const diagnostic of host.validateExpression(hole.expression)) {
          findings.push({ where: w, diagnostic });
        }
        for (const diagnostic of checkRefs(host, hole.expression, 'expression')) {
          findings.push({ where: w, diagnostic });
        }
      }
    }

    // Dynamic props: declared, and the expression validates (datasource posture).
    for (const [propName, source] of Object.entries(config.dynamicProps)) {
      const w = where(`prop '${propName}'`);
      const prop = schemaByName.get(propName);
      if (!prop) note(findings, w, `'${manifest.name}' has no prop '${propName}'`);
      else if (prop.kind !== 'dynamic-data') note(findings, w, `'${propName}' is ${prop.kind}, not dynamic-data`);
      for (const diagnostic of host.validateExpression(source)) {
        findings.push({ where: w, diagnostic });
      }
      for (const diagnostic of checkRefs(host, source, 'expression')) {
        findings.push({ where: w, diagnostic });
      }
      // A prop that reads records directly answers with whatever the browser
      // happens to hold — everything in the Console, which keeps the
      // partition, and nothing in the Runtime app, which since 2026-08-16
      // holds no records at all. The author is the only one who can fix that,
      // and this is where they are (DATA_THROUGH_ACTIVITIES step 5).
      if (host.validateExpressionWithoutRecords(source).length > 0) {
        note(
          findings,
          w,
          'This reads records directly, so it shows nothing in the Runtime app — name a GET activity instead',
          'warning',
        );
      }
    }

    // Properties the server works out (docs/ACTIVITY_HISTORY.md §2): reading
    // records directly is ordinary there, so no warning about it.
    for (const [propName, source] of Object.entries(config.serverProps ?? {})) {
      const w = where(`prop '${propName}'`);
      const prop = schemaByName.get(propName);
      if (!prop) note(findings, w, `'${manifest.name}' has no prop '${propName}'`);
      else if (prop.kind !== 'server-data') note(findings, w, `'${propName}' is ${prop.kind}, not server-data`);
      for (const diagnostic of host.validateServerExpression(source)) findings.push({ where: w, diagnostic });
      // A warning only: a deleted activity's entries are still worth showing.
      for (const { id, line, col } of activityIdsIn(source)) {
        if (!host.hasActivity(id)) findings.push({ where: w, diagnostic: { severity: 'warning', message: `'${id}' is not an activity in this model`, line, col } });
      }
    }

    // Required data props left unbound render empty — worth a warning.
    for (const prop of manifest.schema) {
      if (prop.kind === 'server-data' && prop.required && !(prop.name in (config.serverProps ?? {}))) {
        note(findings, where(`prop '${prop.name}'`), `required prop '${prop.name}' has no expression`, 'warning');
      }
      if (prop.kind === 'dynamic-data' && prop.required && !(prop.name in config.dynamicProps)) {
        note(findings, where(`prop '${prop.name}'`), `required prop '${prop.name}' has no expression`, 'warning');
      }
      // A declared callback nobody wired (2026-08-26). The control it drives is
      // shown regardless — visibility answers "may I do this?", which belongs
      // to access control and show conditions, not to whether an author got
      // round to the wiring — so an unwired one is a control that reports an
      // error when used. Said here, where it can still be wired.
      if (prop.kind === 'callback' && !prop.silentUnwired && !(prop.name in config.callbacks)) {
        note(
          findings,
          where(`callback '${prop.name}'`),
          `'${prop.name}' is not wired — its control is shown and reports an error when used`,
          'warning',
        );
      }
    }

    // Callbacks: declared, script validates ('callback' mode), activity ids real.
    for (const [callbackName, source] of Object.entries(config.callbacks)) {
      const w = where(`callback '${callbackName}'`);
      const prop = schemaByName.get(callbackName);
      if (!prop) note(findings, w, `'${manifest.name}' has no callback '${callbackName}'`);
      else if (prop.kind !== 'callback') note(findings, w, `'${callbackName}' is ${prop.kind}, not a callback`);
      for (const diagnostic of host.validateCallback(source)) {
        findings.push({ where: w, diagnostic });
      }
      for (const diagnostic of checkRefs(host, source, 'callback')) {
        findings.push({ where: w, diagnostic });
      }
    }
  }

  return findings;
}

/**
 * The page's record declaration (DATA_THROUGH_ACTIVITIES step 3), checked
 * where it can still be fixed: a type the model does not have is an error here
 * rather than a page that opens to a message.
 *
 * A page that reads but declares nothing is a warning, not an error: it is
 * legal (a pure view), it just means those reads leave no trace, and that is
 * worth saying to the person who wired the GET.
 */
function checkPageRecord(host: PageValidationHost, def: PageDef, findings: PageFinding[]): void {
  const declared = def.record;
  const where = 'page record';

  if (!declared) {
    const reads = Object.values(def.slotConfigs ?? {}).some(
      (config) => config && Object.values(config.dynamicProps).some((source) => source.includes('invoke(')),
    );
    if (reads) {
      note(findings, where, 'This page names a GET but is about no record, so its reads are not logged', 'warning');
    }
    return;
  }

  if (!host.findRecordType(declared.type)) {
    note(findings, where, `'${declared.type}' is not a record type in this model`);
  }
  // The record GET (PAGE_RECORD_DATA §3): what can be seen here — it exists
  // and is a GET. Its place on the page's list and its parameters are held
  // when the page is published.
  if (declared.recordGetActivityId) {
    const found = host.findActivity(declared.recordGetActivityId);
    if (!found) note(findings, where, `Record GET '${declared.recordGetActivityId}' is not an activity in this model`);
    else if (found.activity.record_map !== 'GET') note(findings, where, `Record GET '${declared.recordGetActivityId}' is not a GET`);
  }
}

/** *Start as it opens* (BOOKING §8.6): what can be seen here. Its place on the
 *  page's list is held when the page is published. */
function checkOpeningActivity(host: PageValidationHost, def: PageDef, findings: PageFinding[]): void {
  const id = def.openingActivityId;
  if (!id) return;
  const where = 'start as it opens';
  const found = host.findActivity(id);
  if (!found) note(findings, where, `'${id}' is not an activity in this model`);
  else if (found.typeDef) note(findings, where, `'${id}' is an activity of ${found.typeDef.id} — only one of the app's own can start as the page opens`);
  else if (found.activity.record_map === 'GET') note(findings, where, `'${id}' is a GET — it only reads`);
}

/**
 * Resolve literal activity ids against the SDM — `services.activities.run` in
 * a callback, and `invoke` in a dynamic-prop expression (the page naming its
 * producer, DATA_THROUGH_ACTIVITIES step 2). Non-literal first arguments are
 * left to runtime; the reference check is for the common, statically-knowable
 * case, and it is the only check that knows which surface the source came from.
 */
function checkRefs(host: PageValidationHost, source: string, kind: 'expression' | 'callback'): Diagnostic[] {
  let root: Stmt[] | unknown;
  try {
    root = kind === 'callback' ? parseScript(source).body : parseExpression(source);
  } catch {
    return []; // syntax errors already reported by the shared validators
  }
  const out: Diagnostic[] = [];
  walk(root, (call) => {
    const callee = call.callee;
    const first = call.args[0]?.value;

    // invoke(activityId, params?) — only a GET can answer, and only a dynamic
    // prop can wait for one: a callback script is synchronous and void, so the
    // page host supplies no `invoke` there and the evaluator would fail at run
    // time. Say so at save time instead.
    if (callee.kind === 'ident' && callee.name === 'invoke') {
      if (kind === 'callback') {
        out.push({
          severity: 'error',
          message: 'invoke() is not available in a callback — name the GET from a dynamic prop instead',
          line: call.pos.line,
          col: call.pos.col,
        });
      } else if (first?.kind === 'string') {
        const found = host.findActivity(first.value);
        if (!found) {
          out.push({ severity: 'error', message: `Unknown activity '${first.value}'`, line: first.pos.line, col: first.pos.col });
        } else if (found.activity.record_map !== 'GET') {
          out.push({
            severity: 'error',
            message: `'${first.value}' is not a GET activity — only a GET can answer invoke()`,
            line: first.pos.line,
            col: first.pos.col,
          });
        }
      }
      return;
    }

    if (
      callee.kind === 'member' && callee.name === 'run' &&
      callee.object.kind === 'member' && callee.object.name === 'activities' &&
      callee.object.object.kind === 'ident' && callee.object.object.name === 'services'
    ) {
      if (first?.kind === 'string' && !host.findActivity(first.value)) {
        out.push({
          severity: 'error',
          message: `Unknown activity '${first.value}'`,
          line: first.pos.line,
          col: first.pos.col,
        });
      }
    }
  });
  return out;
}

/** Visit every Call node reachable from a value (statements, expressions, args). */
function walk(node: unknown, visit: (call: Call) => void): void {
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit);
    return;
  }
  if (node === null || typeof node !== 'object') return;
  const rec = node as Record<string, unknown>;
  if (rec.kind === 'call') visit(node as Call);
  for (const [key, value] of Object.entries(rec)) {
    if (key === 'pos') continue;
    walk(value, visit);
  }
}

/** Console reporting, same voice as the engine's reportModelFindings. */
export function reportPageFindings(host: PageValidationHost, pagePath: string, def: PageDef): PageFinding[] {
  const findings = validatePage(host, def);
  for (const { where, diagnostic } of findings) {
    const label = `[page ${pagePath}] ${where} [${diagnostic.line}:${diagnostic.col}] ${diagnostic.message}`;
    if (diagnostic.severity === 'error') console.error(label);
    else console.warn(label);
  }
  return findings;
}
