// Headless submission validation (DSL Phase 4). The workbench capture form
// enforces the attribute trio (show_condition / required / validation)
// interactively; headless callers skip the UI entirely, so the same semantics
// are applied here as one payload check, per DSL_SPEC §5: "in headless mode
// the datasource doubles as validation" and the trio "defines the parameter
// contract". Semantics deliberately mirror AttributesForm:
//   - attribute show_conditions FAIL OPEN (a broken condition must not make a
//     value unreachable) — the activity-level gate inside runActivity is the
//     fail-closed one;
//   - hidden attributes are exempt from `required`; headless-strict addition:
//     supplying a value (or waiver) for a hidden attribute is an error, where
//     the form simply never offers the input;
//   - waived attributes trade the value for a mandatory reason (can_waive only);
//   - validation rules run on non-empty values with the typed value as `value`
//     (empties are required's job); rule errors count as failures;
//   - list datasource membership and reference existence are checked — the
//     form guarantees these by construction (picker/select), headless must not
//     accept what the UI could never produce.
// runActivity remains the enforcement point for the availability gate and
// hooks; this guards only the captured payload, before the pipeline runs.

import { attributeFieldRef } from './attributeTypes';
import type { Engine } from './engine';
import type { WaitingStore } from './store';
import type { ActivityDef, AttributeDef, RecordInstance } from './types';
import { coerceCaptured, coerceCapturedValue, compositeSubs, flattenCaptured, fullId, isBlank, shortName } from './bridge';
import { descriptorShapeIssues, isDescriptorType, isUploadType } from './attributeTypes';

export interface SubmissionIssue {
  /** The attribute at fault; null for payload-shape issues. */
  attribute: string | null;
  message: string;
}

/** Same value extraction as the form's option mapping (AttributesForm.toOption). */
function optionValue(item: unknown, keyField: string): string {
  if (item !== null && typeof item === 'object') {
    const record = item as { id?: unknown; fields?: Record<string, unknown> };
    const bag = record.fields ?? (item as Record<string, unknown>);
    const value = keyField === 'id' && record.id !== undefined ? record.id : bag[keyField];
    return String(value ?? '');
  }
  return String(item ?? '');
}

/** A choice shown but not offered: a row with `not_available: true`
 *  (BOOKING_HOURS §9). The form draws it grey; sent anyway, it is refused. */
export function isNotAvailable(item: unknown): boolean {
  if (item === null || typeof item !== 'object') return false;
  const bag = (item as { fields?: Record<string, unknown> }).fields ?? (item as Record<string, unknown>);
  return bag.not_available === true;
}

/**
 * Waiting (SERVER_DATA_LOADING §4.2): the datasources, show conditions and
 * validation rules it evaluates may read the store, and on the server the
 * store is the database.
 */
export async function validateSubmission(
  engine: Engine<WaitingStore>,
  activity: ActivityDef,
  captured: Record<string, unknown>,
  anchorRecord: RecordInstance | null,
  waived: Record<string, string> = {},
  /**
   * Whether a reference may point at a record — given, a reference the run
   * sends back to a record it refuses is refused ("Record access denied").
   * The server refuses only an app's record: reference fields are not
   * read-checked, for anyone (PUBLIC_ACCESS §10, 2026-12-28). A host without
   * such a rule omits it.
   */
  canRead?: (record: RecordInstance) => boolean,
): Promise<SubmissionIssue[]> {
  const issues: SubmissionIssue[] = [];
  const denied = async (id: string): Promise<boolean> => {
    if (!canRead || !id) return false;
    try {
      return !canRead(await engine.store.getRecord(id));
    } catch {
      return false; // a missing record is not this check's to report
    }
  };
  const byKey = new Map(activity.attributes.map(a => [a.key, a]));

  // Composite cells may arrive nested or as dotted flat keys — normalise to
  // flat, then a valid key is a scalar attribute or a declared cell path.
  const flat = flattenCaptured(activity.attributes, captured);
  const isCellPath = (key: string): boolean => {
    const [head, subKey, ...rest] = key.split('.');
    const subs = compositeSubs(byKey.get(head));
    if (!subs || rest.length > 0 || !subKey) return false;
    return subs.some(s => s.key === subKey);
  };

  // Payload shape first — unknown keys mean the caller misread the signature.
  // Section pseudo-attributes carry no value; a captured one is unknown.
  for (const key of Object.keys(flat)) {
    if (byKey.get(key)?.type === 'section') {
      issues.push({ attribute: key, message: `'${key}' is a section marker — it takes no value` });
    } else if (byKey.has(key) && compositeSubs(byKey.get(key))) {
      issues.push({ attribute: key, message: `'${key}' is a composite — send its cells as an object of sub-attributes, not a single value` });
    } else if (!byKey.has(key) && !isCellPath(key)) {
      issues.push({ attribute: key, message: `Unknown attribute '${key}' for activity '${activity.id}'` });
    }
  }
  for (const key of Object.keys(waived)) {
    if (!byKey.has(key) && !isCellPath(key)) {
      issues.push({ attribute: key, message: `Unknown waived attribute '${key}' for activity '${activity.id}'` });
    }
  }
  if (issues.length > 0) return issues;

  const typed = coerceCaptured(activity.attributes, flat, engine.timeZone);
  const scriptBase = {
    liveAttributes: typed,
    anchorRecord,
    activity: { id: activity.id, name: activity.name },
    // A producer may name a GET rather than spell the query inline
    // (DATA_THROUGH_ACTIVITIES step 4). The same one declaration that filled
    // the input is re-run here, so nothing is written twice and the GET's own
    // gate decides what this caller may be offered. `invoke` is read-only by
    // construction, and a datasource is already evaluated in read posture, so
    // this widens what a producer may *say*, not what it may *do*.
    invoke: (activityId: string, params: Record<string, unknown>) =>
      engine.invoke(activityId, params, anchorRecord),
  };

  const isVisible = async (attr: AttributeDef): Promise<boolean> => {
    if (!attr.show_condition) return true;
    try {
      return (await engine.evaluateAsync(attr.show_condition, scriptBase)) === true;
    } catch {
      return true; // fail open — mirrors the form
    }
  };

  const checkListMembership = async (label: string, key: string, datasource: string, keyField: string, submitted: string[]) => {
    try {
      const result = await engine.evaluateAsync(datasource, scriptBase);
      if (!Array.isArray(result)) {
        issues.push({ attribute: key, message: `${label}: its choices did not come back as a list` });
        return;
      }
      // Said once, however many went, and in words for whoever is filling in
      // the form: what was sent may be a record's id.
      const allowed = new Set(result.filter(item => !isNotAvailable(item)).map(item => optionValue(item, keyField)));
      if (submitted.some(value => !allowed.has(value))) {
        issues.push({ attribute: key, message: submitted.length > 1
          ? `${label}: one of these is no longer available. Please choose again.`
          : `${label}: that is no longer available. Please choose another.` });
      }
    } catch (err) {
      issues.push({ attribute: key, message: `${label}: ${err instanceof Error ? err.message : String(err)}` });
    }
  };

  for (const attr of activity.attributes) {
    // Section markers are presentation-only.
    if (attr.type === 'section') continue;

    // Composite: the same required / waive / validation semantics, per cell.
    const subs = compositeSubs(attr);
    if (subs) {
      if (!(await isVisible(attr))) {
        for (const k of Object.keys(flat)) {
          if (k.startsWith(`${attr.key}.`) && !isBlank(flat[k])) {
            issues.push({ attribute: k, message: `'${k}' is not applicable for this submission` });
          }
        }
        for (const k of Object.keys(waived)) {
          if (k.startsWith(`${attr.key}.`)) issues.push({ attribute: k, message: `'${k}' is not applicable and cannot be waived` });
        }
        continue;
      }
      for (const sub of subs) {
        const path = `${attr.key}.${sub.key}`;
        const cellLabel = `${attr.label} — ${sub.label}`;
        const cellVal = flat[path];
        const cellFilled = !isBlank(cellVal);
        const cellStr = typeof cellVal === 'string' ? cellVal.trim() : '';
        if (!(await isVisible(sub))) {
          if (cellFilled) issues.push({ attribute: path, message: `'${path}' is not applicable for this submission` });
          if (path in waived) issues.push({ attribute: path, message: `'${path}' is not applicable and cannot be waived` });
          continue;
        }
        if (path in waived) {
          if (!sub.can_waive) {
            issues.push({ attribute: path, message: `'${path}' cannot be waived` });
            continue;
          }
          if (cellFilled) issues.push({ attribute: path, message: `'${path}' is waived — it must not also carry a value` });
          if (!String(waived[path] ?? '').trim()) issues.push({ attribute: path, message: `A reason is needed for '${cellLabel}'` });
          continue;
        }
        if (!cellFilled) {
          if (sub.required) issues.push({ attribute: path, message: `${cellLabel} is required` });
          continue;
        }
        for (const m of valueShapeIssues(sub.type, cellVal, cellLabel)) issues.push({ attribute: path, message: m });
        if (sub.validation) {
          try {
            const ok = await engine.evaluateAsync(sub.validation, { ...scriptBase, extras: { value: coerceCapturedValue(sub.type, cellVal, engine.timeZone) } });
            if (ok !== true) issues.push({ attribute: path, message: sub.validation_message ?? `${cellLabel} is invalid` });
          } catch (err) {
            issues.push({ attribute: path, message: `${cellLabel}: ${err instanceof Error ? err.message : String(err)}` });
          }
        }
        if (sub.type === 'reference' && (await denied(cellStr))) {
          issues.push({ attribute: path, message: `${cellLabel}: Record access denied` });
        }
        if (sub.type === 'list') {
          const datasource = sub.type_config?.datasource;
          if (!datasource) issues.push({ attribute: path, message: `${cellLabel}: no choices are set up for this` });
          else await checkListMembership(cellLabel, path, datasource, sub.type_config?.key_field ?? 'id', Array.isArray(cellVal) ? cellVal.map(v => String(v ?? '')) : [cellStr]);
        }
      }
      continue;
    }

    const value = flat[attr.key];
    const filled = !isBlank(value);
    const raw = typeof value === 'string' ? value.trim() : '';
    const isWaived = attr.key in waived;

    if (!(await isVisible(attr))) {
      // A **sourced** attribute is filled from context rather than asked for,
      // so a value arriving for one is expected, not a caller overstepping —
      // the form hides it and submits it just the same (2026-09-15). Everything
      // else keeps the strict rule: a value for an attribute the model rules
      // out means the caller misread the signature.
      if (filled && attr.source === undefined) {
        issues.push({ attribute: attr.key, message: `'${attr.key}' is not applicable for this submission` });
      }
      if (isWaived) issues.push({ attribute: attr.key, message: `'${attr.key}' is not applicable and cannot be waived` });
      if (attr.source === undefined) continue;
    }

    if (isWaived) {
      if (!attr.can_waive) {
        issues.push({ attribute: attr.key, message: `'${attr.key}' cannot be waived` });
        continue;
      }
      if (filled) issues.push({ attribute: attr.key, message: `'${attr.key}' is waived — it must not also carry a value` });
      if (!String(waived[attr.key] ?? '').trim()) issues.push({ attribute: attr.key, message: `A reason is needed for '${attr.label}'` });
      continue;
    }

    if (!filled) {
      if (attr.required) issues.push({ attribute: attr.key, message: `${attr.label} is required` });
      continue;
    }

    // Photo/file: shape, count, and per-file size (§5/§7). A single-valued
    // attribute must not carry an array; a multi one is length-checked against
    // max_count. A photo or file is an object carrying its attachment's
    // `id` — the server replaces the rest with the row's details before this
    // runs (FILES_AND_AUTOMATION_ENTRIES 3.2, 3.4), so the other descriptor
    // fields are not checked here. A geopoint is shape-checked as before.
    // max_size_mb is re-checked after the presign gate.
    if (isDescriptorType(attr.type)) {
      const cfg = attr.type_config ?? {};
      const isMulti = cfg.multi === true;
      const items = Array.isArray(value) ? value : [value];
      if (!isMulti && Array.isArray(value)) {
        issues.push({ attribute: attr.key, message: `${attr.label} takes a single ${attr.type}` });
      }
      if (isMulti && typeof cfg.max_count === 'number' && items.length > cfg.max_count) {
        issues.push({ attribute: attr.key, message: `${attr.label}: at most ${cfg.max_count} allowed` });
      }
      items.forEach((item, i) => {
        const lbl = isMulti ? `${attr.label} #${i + 1}` : attr.label;
        for (const m of valueShapeIssues(attr.type, item, lbl)) issues.push({ attribute: attr.key, message: m });
        const size = item && typeof item === 'object' ? (item as Record<string, unknown>).size : undefined;
        if (typeof cfg.max_size_mb === 'number' && typeof size === 'number' && size > cfg.max_size_mb * 1024 * 1024) {
          issues.push({ attribute: attr.key, message: `${lbl} exceeds ${cfg.max_size_mb} MB` });
        }
      });
    }

    // Attribute-level validation rule (FluxScript; the captured value is `value`)
    if (attr.validation) {
      try {
        const ok = await engine.evaluateAsync(attr.validation, { ...scriptBase, extras: { value: typed[attr.key] } });
        if (ok !== true) issues.push({ attribute: attr.key, message: attr.validation_message ?? `${attr.label} is invalid` });
      } catch (err) {
        issues.push({ attribute: attr.key, message: `${attr.label}: ${err instanceof Error ? err.message : String(err)}` });
      }
    }

    // Datasource membership — headless-only, fail closed: the datasource IS
    // the validation here, so an evaluation error must not wave values through.
    if (attr.type === 'list') {
      const datasource = attr.type_config?.datasource;
      if (!datasource) {
        issues.push({ attribute: attr.key, message: `${attr.label}: no choices are set up for this` });
        continue;
      }
      const submitted = Array.isArray(typed[attr.key])
        ? (typed[attr.key] as unknown[]).map(v => String(v ?? ''))
        : [raw];
      await checkListMembership(attr.label, attr.key, datasource, attr.type_config?.key_field ?? 'id', submitted);
    }

    // Reference existence — the form's picker guarantees this by construction.
    if (attr.type === 'reference') {
      // Where the attribute says which field it fills, that field declares the
      // target — one fact, in one place. An attribute naming no field keeps
      // its own `fk_record_type`.
      const ref = attributeFieldRef(attr.type_config as Record<string, unknown> | undefined);
      const fkType = (ref ? engine.store.resolveAttributeTarget(ref.typeId, ref.fieldKey) : undefined)
        ?? attr.type_config?.fk_record_type;
      if (fkType) {
        let found: RecordInstance | null = null;
        try {
          found = await engine.store.getRecord(raw);
        } catch {
          found = null;
        }
        if (!found || found.typeRef !== (fkType.startsWith('rt_') ? fkType : fullId(fkType))) {
          issues.push({ attribute: attr.key, message: `${attr.label}: no ${shortName(fkType)} record '${raw}'` });
        } else if (canRead && !canRead(found)) {
          issues.push({ attribute: attr.key, message: `${attr.label}: Record access denied` });
        }
      } else if (await denied(raw)) {
        issues.push({ attribute: attr.key, message: `${attr.label}: Record access denied` });
      }
    }
  }

  return issues;
}

/**
 * A structured value's shape problems. A photo or file is an object carrying
 * its attachment's `id`; the server fills in the rest from the attachment
 * (FILES_AND_AUTOMATION_ENTRIES 3.4). A geopoint is checked field by field.
 */
function valueShapeIssues(type: string | undefined, value: unknown, label: string): string[] {
  if (isUploadType(type)) {
    const ok = value !== null && typeof value === 'object' && !Array.isArray(value)
      && typeof (value as Record<string, unknown>).id === 'string';
    return ok ? [] : [`${label} is not a valid ${type}`];
  }
  return descriptorShapeIssues(type, value, label);
}
