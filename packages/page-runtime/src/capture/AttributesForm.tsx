// The standard capture form — every attribute type, show conditions,
// validation rules, waivers and the before-hook warning decision. It was the
// workbench's until 2026-08-16; it lives here because both a record UI and a
// page open the same form, and the only thing that differed was the host it
// asked (see ./host.ts).

import { useEffect, useMemo, useState } from 'react';
import { useCaptureHost, type CaptureScript } from './host';
import { coerceCaptured, coerceCapturedValue, compositeSubs, defaultFormValue, evaluateWithGets, isBlank } from '@fluxus/engine';
import type { ActivityDef, AttributeDef, RecordInstance, RunActivityResult } from '@fluxus/engine';
import type { UploadService } from '@fluxus/client';
import { DateTimeInput, FileInput, GeoPointInput, NumberInput, PhotoInput, TextAreaInput, TimeInput } from './attributeWidgets';
import { SearchRecordPicker } from './RecordPicker';
import { Turnstile } from './Turnstile';
import { isSessionEnded } from './publicAccess';
import type { RecordPickerCandidate, RecordPickerProps } from './host';
import { ACCESS_EMAIL, attributeFieldRef } from '@fluxus/engine';
import { contextFilledKeys, seedValue } from './seed';
import { askOnce, choiceText, chosenValues, stillOffered, toOption, withTick, type ListOption } from './listChoices';
import type { AttributeSeed } from '../pageHost';

/** The capture widget for a non-reference/non-list attribute or composite cell. */
function ScalarInput({ attr, value, onChange, uploads }: {
  attr: AttributeDef;
  value: unknown;
  onChange: (value: unknown) => void;
  uploads: UploadService;
}) {
  const str = typeof value === 'string' ? value : '';
  switch (attr.type) {
    case 'photo':
      return <PhotoInput value={value} attributeKey={attr.key} config={attr.type_config} uploads={uploads}
        onChange={(v) => onChange(v)} />;
    case 'file':
      return <FileInput value={value} attributeKey={attr.key} config={attr.type_config} uploads={uploads}
        onChange={(v) => onChange(v)} />;
    case 'geopoint':
      return <GeoPointInput value={value} onChange={onChange} />;
    case 'datetime':
      return <DateTimeInput value={str} onChange={onChange} />;
    case 'time':
      return <TimeInput value={str} onChange={onChange} />;
    case 'int':
      return <NumberInput value={str} step={1} placeholder={attr.description} onChange={onChange} />;
    case 'decimal':
      return <NumberInput value={str} step={attr.type_config?.decimal_places ? 1 / 10 ** attr.type_config.decimal_places : undefined} placeholder={attr.description} onChange={onChange} />;
    case 'text':
      if (attr.type_config?.multiline) return <TextAreaInput value={str} onChange={onChange} placeholder={attr.description} />;
      return <TextInput value={str} onChange={onChange} placeholder={attr.description} />;
    case 'date':
      return <input type="date" value={str} onChange={(e) => onChange(e.target.value)} style={plainInputStyle} />;
    default:
      return <TextInput value={str} onChange={onChange} placeholder={attr.description} />;
  }
}

const plainInputStyle: React.CSSProperties = {
  width: '100%', padding: '6px 10px', border: '1px solid #d1d5db', borderRadius: 4,
  fontSize: 14, outline: 'none', boxSizing: 'border-box',
};

function TextInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return <input type="text" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} style={plainInputStyle} />;
}

interface Props {
  activity: ActivityDef;
  anchorRecord: RecordInstance | null;
  recordTypeId: string;
  /** Records a control is about, filling one named attribute (see ./seed.ts). */
  seed?: AttributeSeed;
  /** The record the page is about — `context.page.record`, and what a sourced attribute reads. */
  pageRecord?: RecordInstance | null;
  /**
   * Runs the activity. 'needs-confirmation' means the before hook warn()ed and
   * nothing persisted — the form shows Continue/Cancel and re-submits with
   * acknowledgedWarnings on Continue. `waived` carries the attributes the user
   * declared unavailable (key → reason).
   */
  onSubmit: (
    captured: Record<string, unknown>,
    options?: { acknowledgedWarnings?: boolean; waived?: Record<string, string> }
  ) => Promise<RunActivityResult>;
  onClose: () => void;
  /** Being submitted, or no longer: for a dialog with a close button of its own. */
  onBusy?: (busy: boolean) => void;
}

/** Initial capture value for an attribute: multi → array, file/photo → its
 *  natural empty, everything else the scalar string. */
function emptyValue(attr: AttributeDef): unknown {
  if (attr.type_config?.multi) return [];
  return '';
}

export function AttributesForm({ activity, anchorRecord, recordTypeId, seed, pageRecord, onSubmit, onClose, onBusy }: Props) {
  const { evaluate, timeZone, uploads, resolveDisplayLabel, resolveAttributeDisplayField, resolveAttributeTarget, recordPicker, publicAccess } = useCaptureHost();

  /** The answer of a `source` or a `default_value`, or undefined when it cannot be had. */
  const sourceValue = (source: string, what = 'source'): unknown => {
    try {
      const value = evaluate(source, {
        attributes: {},
        anchorRecord,
        pageRecord,
        activity: { id: activity.id, name: activity.name },
      });
      return value === null || value === undefined ? undefined : value;
    } catch (err) {
      console.warn(`${what} failed for '${source}':`, err);
      return undefined;
    }
  };

  /** The default value its activity specifies, or undefined. An update specifies none. */
  const specifiedDefault = (a: AttributeDef): unknown => {
    if (activity.record_map === 'UPDATE' || a.default_value === undefined) return undefined;
    const value = defaultFormValue(a, sourceValue(a.default_value, 'default_value'), timeZone);
    return isBlank(value) ? undefined : value;
  };

  // Form state is FLAT: composite attributes contribute one entry per cell
  // under the dotted path `attr.sub` — the engine nests them again. Section
  // markers carry no value. Scalars are strings; file/photo attributes hold
  // descriptor objects (or arrays when multi).
  const [values, setValues] = useState<Record<string, unknown>>(() => {
    const out: Record<string, unknown> = {};
    for (const a of activity.attributes) {
      if (a.type === 'section') continue;
      const subs = compositeSubs(a);
      if (subs) {
        for (const sub of subs) out[`${a.key}.${sub.key}`] = emptyValue(sub);
        continue;
      }
      // A control may fill one named attribute with the records it is about —
      // the ticked rows of a bulk action, a row action's own row. It wins over
      // the UPDATE prefill, since it is the more specific statement of what
      // this run is about, and the author still edits it in the form.
      const seeded = seed && seed.attribute === a.key ? seedValue(a, seed.records) : undefined;
      // `source` — where the value comes from instead of being asked for. It is
      // evaluated once, when the form opens: the record a new one is created
      // under does not change while someone fills the rest in. An expression
      // that cannot resolve leaves the value empty rather than failing the
      // form, which is what happens wherever there is no page.
      const sourced = a.source !== undefined && seeded?.value === undefined
        ? sourceValue(a.source)
        : undefined;
      out[a.key] = seeded?.value !== undefined
        ? seeded.value
        : sourced !== undefined
          ? sourced
          : activity.record_map === 'UPDATE' && anchorRecord && anchorRecord.customFields[a.key] != null
            ? anchorRecord.customFields[a.key]
            : specifiedDefault(a) ?? emptyValue(a); // a blank field is stored as null (2026-09-26); the form starts it empty
    }
    return out;
  });

  // Display labels for reference fields — separate from the stored IDs
  const [displayLabels, setDisplayLabels] = useState<Record<string, string>>(() => {
    return Object.fromEntries(
      activity.attributes
        .filter(a => a.type === 'reference' && (activity.record_map === 'UPDATE' ? anchorRecord : specifiedDefault(a) !== undefined))
        .map(a => {
          const rawId = String(values[a.key] ?? '');
          if (!rawId) return [a.key, ''];
          const ref = attributeFieldRef(a.type_config as Record<string, unknown> | undefined);
          const fkRecordType = (ref ? resolveAttributeTarget(ref.typeId, ref.fieldKey) : undefined)
            ?? a.type_config?.fk_record_type;
          if (!fkRecordType) return [a.key, rawId];
          // One that is no field of a record has only its own `display_field`.
          const fkDisplayField = (ref
            ? resolveAttributeDisplayField(ref.typeId, ref.fieldKey)
            : resolveAttributeDisplayField(recordTypeId, a.key)) ?? a.type_config?.display_field;
          return [a.key, resolveDisplayLabel(fkRecordType, fkDisplayField, rawId)];
        })
    );
  });

  const [openPickerFor, setOpenPickerFor] = useState<string | null>(null);
  // A seed the attribute cannot hold — forty records into a single-valued
  // attribute — is an authoring mistake, and it shows in the same banner a
  // failed run does rather than being dropped on the way in.
  /** A run is in flight — the form is inert until it answers. */
  const [busy, setBusy] = useState(false);
  useEffect(() => onBusy?.(busy), [busy, onBusy]);
  /** How many times a Submit was refused: each one makes the lists ask again,
   *  since a choice may have gone ("Please choose another"). */
  const [refusals, setRefusals] = useState(0);
  const [submitError, setSubmitError] = useState<string | null>(() => {
    if (!seed) return null;
    const attr = activity.attributes.find((a) => a.key === seed.attribute);
    return attr ? seedValue(attr, seed.records).error ?? null : null;
  });
  // Attributes declared unavailable ("can't provide"): key → the user's reason.
  // Presence of a key means the toggle is on; the value input is replaced by
  // the reason box and the captured value is cleared.
  const [waived, setWaived] = useState<Record<string, string>>({});
  // Before-hook warnings awaiting the user's Continue/Cancel decision, together
  // with a frozen snapshot of the values/waivers that were validated and warned
  // about. Continue submits the snapshot — editing the form cannot sneak past
  // the validations that already ran (the fields are locked while pending anyway).
  const [pending, setPending] = useState<{
    warnings: string[];
    captured: Record<string, unknown>;
    waived: Record<string, string>;
  } | null>(null);

  // A visitor's form (PUBLIC_ACCESS §8.1): before the session, Submit sends a
  // code — after the Turnstile check — and the form asks for it; the snapshot
  // it validated is what runs once the code is right, its files uploaded
  // first. In the session, Submit runs at once.
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaRound, setCaptchaRound] = useState(0);
  const [codeStep, setCodeStep] = useState<{
    publicAccessId: string;
    captured: Record<string, unknown>;
    waived: Record<string, string>;
    options?: { acknowledgedWarnings?: boolean };
  } | null>(null);
  const [code, setCode] = useState('');
  const newCaptcha = () => {
    setCaptchaToken(null);
    setCaptchaRound((n) => n + 1);
  };

  const toggleWaive = (key: string, on: boolean) => {
    setWaived(w => {
      const next = { ...w };
      if (on) next[key] = next[key] ?? '';
      else delete next[key];
      return next;
    });
    if (on) {
      setValues(v => ({ ...v, [key]: '' }));
      setDisplayLabels(d => ({ ...d, [key]: '' }));
    }
  };

  // show_condition (FluxScript) decides which attributes are presented.
  // Evaluation errors leave the attribute visible — a broken condition should
  // never make an input unreachable.
  // Captured strings coerced to typed script values (dates, numbers) per attribute type
  const typedValues = coerceCaptured(activity.attributes, values, timeZone);

  // Conditions and validation rules re-run on every keystroke, so they are
  // evaluated in place, against what the host already holds — no `invoke`, no
  // waiting. A dropdown's datasource is the one capture expression allowed a
  // round trip (ListField below).
  const isVisible = (attr: AttributeDef): boolean => {
    // An attribute that arrived filled from context is not a question (ruled
    // 2026-09-15): the person already chose the WBS node they clicked on, and
    // showing them a picker to choose it again invites them to change it into
    // something the click did not mean. It is still in the payload — hidden
    // from the form, not withheld from the run.
    //
    // Both ways in count: a seed the page supplied, and a `source` the
    // activity declared.
    //
    // A sourced attribute is hidden **even when the source resolved to
    // nothing** (2026-09-21, the user's call). It used to stay visible so a
    // page that could not answer it left someone who could — but that made one
    // activity serve two launches badly: the WBS create is seeded with a parent
    // from "Add child" and has none from "New node", and the unseeded case then
    // showed a parent picker on a form whose answer is "no parent". Sourcing
    // says the value is not this person's question; failing to resolve does not
    // turn it back into one. The cost, accepted: a source that silently yields
    // nothing leaves the field blank rather than fillable by hand.
    if (seed && seed.attribute === attr.key && !seedValue(attr, seed.records).error) return false;
    if (attr.source !== undefined) return false;
    if (!attr.show_condition) return true;
    try {
      return evaluate(attr.show_condition, {
        attributes: typedValues,
        anchorRecord,
        pageRecord,
        activity: { id: activity.id, name: activity.name },
      }) === true;
    } catch (err) {
      console.warn(`show_condition failed for '${attr.key}':`, err);
      return true;
    }
  };

  const visibleAttributes = activity.attributes.filter(isVisible);

  // One "capture unit" per input the user can fill: a scalar attribute, or one
  // cell of a composite (dotted key, per-cell required/waive/validation from
  // the column definition). The submit checks below run over units so both
  // shapes share the same semantics.
  interface CaptureUnit {
    key: string;
    label: string;
    required?: boolean;
    can_waive?: boolean;
    validation?: string;
    validation_message?: string;
    typed: () => unknown;
  }
  const captureUnits: CaptureUnit[] = visibleAttributes.flatMap((attr): CaptureUnit[] => {
    if (attr.type === 'section') return [];
    const subs = compositeSubs(attr);
    if (!subs) {
      return [{
        key: attr.key,
        label: attr.label,
        required: attr.required,
        can_waive: attr.can_waive,
        validation: attr.validation,
        validation_message: attr.validation_message,
        typed: () => typedValues[attr.key],
      }];
    }
    // Sub-attribute show_conditions apply within the row (fail open, like
    // attribute-level ones) — hidden cells are exempt from checks and payload.
    return subs.filter(isVisible).map(sub => {
      const key = `${attr.key}.${sub.key}`;
      return {
        key,
        label: `${attr.label} — ${sub.label}`,
        required: sub.required,
        can_waive: sub.can_waive,
        validation: sub.validation,
        validation_message: sub.validation_message,
        typed: () => coerceCapturedValue(sub.type, values[key], timeZone),
      };
    });
  });

  // The submission payload: hidden attributes are not part of it — except one
  // that was **filled from context** rather than hidden by the model. Hiding
  // says two different things and only one of them means "not captured": an
  // attribute the model rules out does not apply to this run, while one filled
  // from context is already answered. Dropping the second would create a WBS
  // node with no project (2026-09-15).
  //
  // Both ways in count, and `isVisible` hides both — but until 2026-09-18 only
  // the sourced half was added back here, so a **seeded** attribute was hidden
  // from the form and then dropped from the submission. "Add child" on a WBS
  // row created a node at the root; a bulk action carried none of the records
  // that were ticked. Nothing had ever tested the payload of a seeded run.
  const contextKeys = contextFilledKeys(activity.attributes, values, seed);
  const capturedForSubmit = () => {
    const keys = new Set([...captureUnits.map(u => u.key), ...contextKeys]);
    return Object.fromEntries(Object.entries(values).filter(([k]) => keys.has(k)));
  };

  const submit = async (
    captured: Record<string, unknown>,
    capturedWaived: Record<string, string>,
    options?: { acknowledgedWarnings?: boolean }
  ) => {
    // The run is a round trip, and until 2026-09-21 nothing said so: the button
    // stayed live, so a second click ran the activity a second time — a
    // duplicate record, or a second entry on the history. The form goes inert
    // for the duration and the button says what is happening.
    setBusy(true);
    try {
      let payload = captured;
      if (publicAccess) {
        if (!publicAccess.hasSession(activity.record_map === 'CREATE', captured)) {
          if (publicAccess.captchaSiteKey && !captchaToken) {
            setSubmitError('Please complete the check above Submit first');
            return;
          }
          const publicAccessId = await publicAccess.sendCode(activity.id, publicAccess.withoutPending(captured), capturedWaived, captchaToken ?? '');
          newCaptcha();
          setSubmitError(null);
          setCode('');
          setCodeStep({ publicAccessId, captured, waived: capturedWaived, options });
          return;
        }
        // The files picked before the session upload now; the form keeps the
        // stored ones, so sending again does not upload twice.
        payload = await publicAccess.uploadPending(captured);
        setValues((v) => ({ ...v, ...payload }));
      }
      const result = await onSubmit(payload, { ...options, waived: capturedWaived });
      if (result.status === 'needs-confirmation') {
        setPending({ warnings: result.warnings, captured: payload, waived: capturedWaived });
      } else {
        setPending(null);
      }
    } catch (err) {
      // fail() in a hook and constraint violations (required/unique/immutable)
      // surface here; the modal stays open so the user can correct and resubmit.
      setPending(null);
      setRefusals((n) => n + 1);
      if (publicAccess && isSessionEnded(err)) {
        publicAccess.endSession();
        // Only a create is confirmed by this form; for anything else the page
        // was opened from a magic link, and the host asks for the code.
        setSubmitError(activity.record_map === 'CREATE'
          ? 'Please confirm your email again — submit for a new code'
          : 'Your session had ended — once your email is confirmed, submit again');
      } else {
        setSubmitError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      // A run that landed closes the dialog from above, so this may set state on
      // a component already gone — harmless, and the alternative (tracking
      // mountedness) is machinery for nothing. A run that failed or needs
      // confirmation leaves the form open and usable again.
      setBusy(false);
    }
  };

  const confirmCode = async () => {
    if (!publicAccess || !codeStep) return;
    setBusy(true);
    try {
      await publicAccess.confirmCode(codeStep.publicAccessId, code.trim(), codeStep.captured);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
      setBusy(false);
      return;
    }
    const step = codeStep;
    setCodeStep(null);
    setSubmitError(null);
    await submit(step.captured, step.waived, step.options);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const isWaived = (key: string) => key in waived;
    // Required units must be captured (hidden ones are exempt by
    // construction; waived ones trade the value for a mandatory reason)
    const missing = captureUnits.filter(
      u => u.required && !isWaived(u.key) && isBlank(values[u.key])
    );
    if (missing.length > 0) {
      setSubmitError(`Required: ${missing.map(u => u.label).join(', ')}`);
      return;
    }
    const reasonless = captureUnits.filter(u => isWaived(u.key) && !waived[u.key].trim());
    if (reasonless.length > 0) {
      setSubmitError(`A reason is needed for: ${reasonless.map(u => u.label).join(', ')}`);
      return;
    }
    // Validation rules (FluxScript; the captured value is `value`)
    const failures: string[] = [];
    for (const unit of captureUnits) {
      if (!unit.validation || isBlank(values[unit.key])) continue; // empties are required's job
      try {
        const ok = evaluate(unit.validation, {
          attributes: typedValues,
          anchorRecord,
          pageRecord,
          activity: { id: activity.id, name: activity.name },
          extras: { value: unit.typed() },
        });
        if (ok !== true) failures.push(unit.validation_message ?? `${unit.label} is invalid`);
      } catch (err) {
        failures.push(`${unit.label}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (failures.length > 0) {
      setSubmitError(failures.join(' · '));
      return;
    }
    setSubmitError(null);
    // Only visible units can be waived in this submission
    const visibleKeys = new Set(captureUnits.map(u => u.key));
    const capturedWaived = Object.fromEntries(
      Object.entries(waived).filter(([k]) => visibleKeys.has(k)).map(([k, r]) => [k, r.trim()])
    );
    submit(capturedForSubmit(), capturedWaived);
  };

  return (
    <div style={{ position: 'relative' }}>
      <form onSubmit={handleSubmit}>
        {/* Fields lock while a warning decision is pending — the snapshot that
            was validated is what Continue submits, so editing must wait. */}
        <fieldset disabled={pending !== null || codeStep !== null || busy} style={{ border: 'none', padding: 0, margin: 0, minInlineSize: 'auto', opacity: pending || codeStep || busy ? 0.6 : 1 }}>
        {visibleAttributes.map(attr => attr.type === 'section' ? (
          <div key={attr.key} style={{ margin: '16px 0 10px' }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: '#0f172a', borderBottom: '1px solid #e2e8f0', paddingBottom: 4 }}>
              {attr.label}
            </div>
            {attr.description && (
              <div className="afm-note" style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>{attr.description}</div>
            )}
          </div>
        ) : attr.type === 'composite' ? (
          <CompositeField
            key={attr.key}
            attr={attr}
            values={values}
            waived={waived}
            anchorRecord={anchorRecord}
            pageRecord={pageRecord}
            activity={activity}
            uploads={uploads}
            isSubVisible={isVisible}
            refusals={refusals}
            onValue={(key, val) => setValues(v => ({ ...v, [key]: val }))}
            onToggleWaive={toggleWaive}
            onWaiveReason={(key, reason) => setWaived(w => ({ ...w, [key]: reason }))}
          />
        ) : (
          <div key={attr.key} style={{ marginBottom: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 4 }}>
              <label style={{ fontSize: 13, color: '#374151' }}>
                {attr.label}
                {attr.required && <span style={{ color: '#b91c1c' }}> *</span>}
              </label>
              {attr.can_waive && (
                <label className="afm-waive" style={{ fontSize: 12, color: '#64748b', cursor: 'pointer', userSelect: 'none' }}>
                  <input
                    type="checkbox"
                    checked={attr.key in waived}
                    onChange={e => toggleWaive(attr.key, e.target.checked)}
                    style={{ verticalAlign: 'middle', marginRight: 4 }}
                  />
                  Can't provide
                </label>
              )}
            </div>
            {attr.type === 'list' && attr.type_config?.multi && attr.description && (
              <div className="afm-note" style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>{attr.description}</div>
            )}

            {attr.key in waived ? (
              // Value traded for a mandatory reason — nothing is written to the field
              <input
                type="text"
                value={waived[attr.key]}
                onChange={e => setWaived(w => ({ ...w, [attr.key]: e.target.value }))}
                placeholder="Why can't this be provided?"
                style={{
                  width: '100%',
                  padding: '6px 10px',
                  border: '1px solid #fde68a',
                  background: '#fffbeb',
                  borderRadius: 4,
                  fontSize: 14,
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            ) : attr.type === 'reference' && !recordPicker && !attr.type_config?.datasource ? (
              // No picker from this host and no datasource of its own: the id
              // is typed, which is what a page has always offered here.
              // Browsing records to choose one needs records, and a page holds
              // none — and an attribute that names no GET has no other source
              // of candidates either. Nothing existing changes.
              <TextInput
                value={String(values[attr.key] ?? '')}
                onChange={val => setValues(v => ({ ...v, [attr.key]: val }))}
                placeholder={attr.description ?? 'Record id'}
              />
            ) : attr.type === 'reference' ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{
                  flex: 1,
                  padding: '6px 10px',
                  border: '1px solid #d1d5db',
                  borderRadius: 4,
                  fontSize: 13,
                  color: values[attr.key] ? '#0f172a' : '#94a3b8',
                  background: '#f9fafb',
                  minHeight: 32,
                }}>
                  {displayLabels[attr.key] || String(values[attr.key] ?? '') || 'None selected'}
                </div>
                <button
                  type="button"
                  onClick={() => setOpenPickerFor(attr.key)}
                  style={{
                    padding: '6px 12px',
                    background: '#f1f5f9',
                    color: '#374151',
                    border: '1px solid #e2e8f0',
                    borderRadius: 4,
                    fontSize: 13,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {values[attr.key] ? 'Change…' : 'Select…'}
                </button>
                {!!values[attr.key] && (
                  <button
                    type="button"
                    onClick={() => {
                      setValues(v => ({ ...v, [attr.key]: '' }));
                      setDisplayLabels(d => ({ ...d, [attr.key]: '' }));
                    }}
                    style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: '0 2px' }}
                    title="Clear"
                  >
                    ×
                  </button>
                )}
              </div>
            ) : attr.type === 'list' ? (
              <ListField
                attr={attr}
                value={values[attr.key]}
                allValues={values}
                anchorRecord={anchorRecord}
                pageRecord={pageRecord}
                activity={activity}
                refusals={refusals}
                onChange={val => setValues(v => ({ ...v, [attr.key]: val }))}
              />
            ) : (
              <ScalarInput
                attr={attr}
                value={values[attr.key]}
                uploads={uploads}
                onChange={val => setValues(v => ({ ...v, [attr.key]: val }))}
              />
            )}
          </div>
        ))}
        </fieldset>

        {submitError && !codeStep && (
          <div style={{
            marginBottom: 10,
            padding: '8px 12px',
            background: '#fef2f2',
            border: '1px solid #fecaca',
            borderRadius: 4,
            color: '#b91c1c',
            fontSize: 13,
          }}>
            {submitError}
          </div>
        )}

        {pending && (
          // The before hook warn()ed: nothing has been saved yet. Same layout
          // as the fail banner — messages above, buttons below.
          <div style={{
            marginBottom: 10,
            padding: '8px 12px',
            background: '#fffbeb',
            border: '1px solid #fde68a',
            borderRadius: 4,
            color: '#92400e',
            fontSize: 13,
          }}>
            {pending.warnings.map((w, i) => (
              <div key={i}>⚠ {w}</div>
            ))}
          </div>
        )}

        {publicAccess && !codeStep && !publicAccess.hasSession(activity.record_map === 'CREATE', values) && publicAccess.captchaSiteKey && (
          <Turnstile key={captchaRound} siteKey={publicAccess.captchaSiteKey} onToken={setCaptchaToken} />
        )}

        {!codeStep && (
        <div className="afm-actions" style={{ display: 'flex', gap: 8, marginTop: 4 }}>
          {pending ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => submit(pending.captured, pending.waived, { acknowledgedWarnings: true })}
                style={{ padding: '7px 16px', background: '#d97706', color: '#fff', border: 'none', borderRadius: 4, fontSize: 13, fontWeight: 600, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.7 : 1, display: 'inline-flex', alignItems: 'center', gap: 8 }}
              >
                {busy && <span className="afm-spinner afm-spinner--light" aria-hidden="true" />}
                {busy ? 'Working…' : 'Continue anyway'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setPending(null)}
                style={{ padding: '7px 16px', background: '#fff', color: '#374151', border: '1px solid #d1d5db', borderRadius: 4, fontSize: 13, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.7 : 1 }}
              >
                Cancel
              </button>
            </>
          ) : (
            <>
              <button
                type="submit"
                disabled={busy}
                style={{ padding: '7px 16px', background: '#2563eb', color: '#fff', border: 'none', borderRadius: 4, fontSize: 13, fontWeight: 600, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.8 : 1, display: 'inline-flex', alignItems: 'center', gap: 8 }}
              >
                {busy && <span className="afm-spinner afm-spinner--light" aria-hidden="true" />}
                {busy ? 'Submitting…' : 'Submit'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                style={{ padding: '7px 16px', background: '#fff', color: '#374151', border: '1px solid #d1d5db', borderRadius: 4, fontSize: 13, cursor: 'pointer' }}
              >
                Cancel
              </button>
            </>
          )}
        </div>
        )}
      </form>

      {codeStep && (
        <CodeDialog
          email={String(codeStep.captured[ACCESS_EMAIL] ?? '')}
          code={code}
          onCode={setCode}
          busy={busy}
          error={submitError}
          onConfirm={() => void confirmCode()}
          onBack={() => { setCodeStep(null); setSubmitError(null); }}
        />
      )}

      {openPickerFor && (() => {
        const attr = activity.attributes.find(a => a.key === openPickerFor)!;
        // The attribute names the field it fills; that field names the type it
        // points at. One `parent_id` field per record type, each with its own
        // answer, and no shared attribute having to pick one for everybody.
        const ref = attributeFieldRef(attr.type_config as Record<string, unknown> | undefined);
        const fkRecordType = (ref ? resolveAttributeTarget(ref.typeId, ref.fieldKey) : undefined)
          ?? attr.type_config?.fk_record_type;
        if (!fkRecordType) return null;
        // **The display field travels in, and the label travels out** (§6).
        // It used to be resolved here, off the snapshot, after the picker
        // handed back a record — which on a page returns the raw id, because a
        // page holds no snapshot. The picker is told which field to show and
        // says what it showed.
        //
        // Two sources, in this order (§3/§5 over §6, settled 2026-09-23):
        // the attribute's own `display_field` is this picker's override, said
        // once for one question; the target field's `fk_display_field` is the
        // model's standing answer, said once and used everywhere.
        //
        // **And no third.** A `list` falls back to a literal `name` because it
        // has no field declaration to consult and never will; a reference does,
        // so guessing here would hide a modelling gap behind plausible-looking
        // rows (the user's call). Undefined reaches the picker and the picker
        // says what is missing. `validateModel` refuses such a field at save,
        // so this is the net under a model that drifted, not the usual path.
        const fkDisplayField = attr.type_config?.display_field
          ?? (ref
            ? resolveAttributeDisplayField(ref.typeId, ref.fieldKey)
            : resolveAttributeDisplayField(recordTypeId, attr.key));
        const picked = (value: string, label: string) => {
          setValues(v => ({ ...v, [openPickerFor]: value }));
          setDisplayLabels(d => ({ ...d, [openPickerFor]: label || value }));
          setOpenPickerFor(null);
        };
        // An attribute that names a GET searches over it, on **every** host:
        // that needs nothing the host has not already supplied. One that names
        // none falls back to the host's own picker — the workbench's, browsing
        // the record snapshot.
        if (attr.type_config?.datasource) {
          return (
            <SearchingPicker
              attr={attr}
              allValues={values}
              anchorRecord={anchorRecord}
              pageRecord={pageRecord}
              activity={activity}
              targetTypeId={fkRecordType}
              displayField={fkDisplayField}
              onSelect={picked}
              onClose={() => setOpenPickerFor(null)}
            />
          );
        }
        if (!recordPicker) return null;
        const RecordPicker = recordPicker;
        return (
          <RecordPicker
            targetTypeId={fkRecordType}
            displayField={fkDisplayField}
            onSelect={picked}
            onClose={() => setOpenPickerFor(null)}
          />
        );
      })()}
    </div>
  );
}

// ── The code step (PUBLIC_ACCESS §8.1) ─────────────────────────────────────────
// A dialog of its own over the form (2026-12-29, the user's call: as a line
// under the form's fields it was easy to miss). The form stays underneath with
// everything typed, and Back returns to it — submitting again is what sends a
// new code, since each one needs a fresh Turnstile check. It always says a code
// was sent; whether one was is not the page's to tell.

function CodeDialog({ email, code, onCode, busy, error, onConfirm, onBack }: {
  email: string;
  code: string;
  onCode: (code: string) => void;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onBack: () => void;
}) {
  // Escape goes back to the form. Caught before the form's own dialog hears
  // it, which would close and lose everything typed.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (!busy) onBack();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [busy, onBack]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Check your email"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100 }}
    >
      <form
        onSubmit={(e) => { e.preventDefault(); if (!busy && code.trim() !== '') onConfirm(); }}
        style={{ background: '#fff', borderRadius: 8, padding: 24, width: 380, maxWidth: 'calc(100vw - 32px)', boxSizing: 'border-box', boxShadow: '0 12px 40px rgba(0,0,0,0.25)' }}
      >
        <div style={{ fontWeight: 700, fontSize: 18, marginBottom: 8 }}>Check your email</div>
        <p style={{ fontSize: 14, color: '#374151', lineHeight: 1.5, margin: '0 0 8px' }}>
          We have emailed a code to {email ? <strong>{email}</strong> : 'you'}. Enter it here to confirm the address is yours.
        </p>
        <p style={{ fontSize: 14, color: '#374151', lineHeight: 1.5, margin: '0 0 14px' }}>
          <strong>Your form is not sent until you do.</strong> The code works once, within 10 minutes.
        </p>
        <input value={code} onChange={(e) => onCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" autoFocus
          placeholder="Code" aria-label="Code" style={{ ...plainInputStyle, fontSize: 18, padding: '10px 12px' }} />
        {error && (
          <div role="alert" style={{ marginTop: 10, padding: '8px 12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 4, color: '#b91c1c', fontSize: 13 }}>
            {error}
          </div>
        )}
        <div className="afm-actions" style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <button type="submit" disabled={busy || code.trim() === ''}
            style={{ padding: '8px 18px', background: '#2563eb', color: '#fff', border: 'none', borderRadius: 4, fontSize: 14, fontWeight: 600, cursor: busy ? 'default' : 'pointer', opacity: busy || code.trim() === '' ? 0.7 : 1, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            {busy && <span className="afm-spinner afm-spinner--light" aria-hidden="true" />}
            {busy ? 'Working…' : 'Confirm'}
          </button>
          <button type="button" disabled={busy} onClick={onBack}
            style={{ padding: '8px 18px', background: '#fff', color: '#374151', border: '1px solid #d1d5db', borderRadius: 4, fontSize: 14, cursor: busy ? 'default' : 'pointer' }}>
            Back
          </button>
        </div>
        <p style={{ fontSize: 12, color: '#64748b', lineHeight: 1.5, margin: '12px 0 0' }}>
          No code? Check your junk folder, or go back and submit again for a new one.
        </p>
      </form>
    </div>
  );
}

// ── List attribute (DSL-driven) ────────────────────────────────────────────────
// Options come from evaluating the attribute's FluxScript datasource with the
// current form values injected as `attributes` — which is what makes dependent
// attributes (city → suburb) work: this re-runs on every form value change, so
// the datasource re-evaluates with the latest attribute values.
//
// Asynchronous since 2026-08-16: the datasource may name a GET
// (`invoke('act_get_crews', { region: attributes.region })`), which is a round
// trip, so it runs through `evaluateWithGets` — evaluate, fetch what the round
// asked for, evaluate again. A datasource that names no GET resolves on the
// first round without touching the network, so the loading state shows only
// when something is genuinely being fetched.

interface ListFieldProps {
  attr: AttributeDef;
  value: unknown;
  allValues: Record<string, unknown>;
  anchorRecord: RecordInstance | null;
  pageRecord?: RecordInstance | null;
  activity: ActivityDef;
  /** See the form's own: a refused Submit makes the list ask again. */
  refusals: number;
  onChange: (value: unknown) => void;
}

function ListField({ attr, value, allValues, anchorRecord, pageRecord, activity, refusals, onChange }: ListFieldProps) {
  const { evaluate, query, timeZone } = useCaptureHost();
  const datasource = attr.type_config?.datasource ?? '';
  const keyField = attr.type_config?.key_field ?? 'id';
  const displayField = attr.type_config?.display_field ?? 'name';

  const [{ options, error, loading }, setState] = useState<{
    options: ListOption[];
    error: string | null;
    loading: boolean;
  }>({ options: [], error: null, loading: true });
  const multi = attr.type_config?.multi === true;
  const chosen = chosenValues(value);
  // Its answers are kept while the form is open, so it goes to the server
  // again only when what it asks about changes — or after a refused Submit.
  const asking = useMemo(
    () => query && askOnce(query, () => setState(s => ({ ...s, loading: true }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query, refusals],
  );

  const script: Omit<CaptureScript, 'invoke'> = {
    attributes: coerceCaptured(activity.attributes, allValues, timeZone),
    anchorRecord,
    pageRecord,
    activity: { id: activity.id, name: activity.name },
  };

  useEffect(() => {
    if (!datasource) {
      setState({ options: [], error: 'No choices are set up for this.', loading: false });
      return;
    }
    // A run that overtakes an in-flight one discards the stale answer rather
    // than painting it — the same rule the page's dynamic props follow.
    let cancelled = false;
    void (async () => {
      try {
        const result = await evaluateWithGets(
          invoke => evaluate(datasource, { ...script, invoke }),
          { query: asking, anchorId: anchorRecord?.id, timeZone, label: `Datasource for '${attr.key}'` },
        );
        if (cancelled) return;
        if (!Array.isArray(result)) {
          setState({ options: [], error: 'Its choices did not come back as a list.', loading: false });
          return;
        }
        setState({ options: result.map(item => toOption(item, keyField, displayField)), error: null, loading: false });
      } catch (err) {
        if (cancelled) return;
        setState({ options: [], error: err instanceof Error ? err.message : String(err), loading: false });
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasource, keyField, displayField, JSON.stringify(allValues), anchorRecord?.id, asking]);

  // A stale selection (e.g. suburb after the city changed) clears itself —
  // but not while the options are still on their way, or every dependent
  // dropdown would blank itself on each fetch; nor when they could not be had,
  // which says nothing about what was chosen: the server says why at Submit.
  // Of several, only the ones that went.
  useEffect(() => {
    if (loading || error) return;
    const kept = stillOffered(chosen, options);
    if (kept.length < chosen.length) onChange(multi ? kept : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(chosen), options, loading, error]);

  if (error) {
    return <div role="alert" style={{ fontSize: 13, color: '#b91c1c' }}>{error}</div>;
  }

  if (loading) {
    return (
      <div style={{ ...plainInputStyle, color: '#94a3b8', background: '#f9fafb' }}>Loading…</div>
    );
  }

  if (multi) {
    return <TickBoxes label={attr.label} options={options} chosen={chosen} onChange={onChange} />;
  }

  return (
    <select
      value={chosen[0] ?? ''}
      onChange={e => onChange(e.target.value)}
      style={{
        width: '100%',
        padding: '6px 10px',
        border: '1px solid #d1d5db',
        borderRadius: 4,
        fontSize: 14,
        outline: 'none',
        boxSizing: 'border-box',
        background: '#fff',
        color: chosen.length > 0 ? '#0f172a' : '#94a3b8',
      }}
    >
      <option value="">— select —</option>
      {options.map(o => (
        <option key={o.value} value={o.value} disabled={o.notAvailable} style={{ color: o.notAvailable ? '#94a3b8' : '#0f172a' }}>{choiceText(o)}</option>
      ))}
    </select>
  );
}

/** A list that takes several (`type_config.multi`): one tick box a choice. */
export function TickBoxes({ label, options, chosen, onChange }: {
  label: string;
  options: ListOption[];
  chosen: string[];
  onChange: (values: string[]) => void;
}) {
  if (options.length === 0) return <div style={{ fontSize: 13, color: '#94a3b8' }}>Nothing to choose from</div>;
  return (
    <div role="group" aria-label={label} className="afm-ticks" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {options.map(o => (
        <label key={o.value} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: o.notAvailable ? '#94a3b8' : '#0f172a', cursor: o.notAvailable ? 'default' : 'pointer' }}>
          <input type="checkbox" checked={chosen.includes(o.value)} disabled={o.notAvailable} onChange={e => onChange(withTick(chosen, options, o.value, e.target.checked))} />
          {choiceText(o)}
        </label>
      ))}
    </div>
  );
}

// ── Record picker over a GET (RECORD_PICKER §10) ──────────────────────────────
// **The form evaluates the datasource, not the picker.** Every other caller of
// the evaluate-fetch-evaluate helper is a form field, and a page's other route
// to a GET is the component container's batched pass; having the picker
// evaluate would work — it renders inside the form's provider — but it would
// make the workbench's dialog and this one structurally different components
// rather than two fills of one slot.
//
// The search term arrives from the picker, already debounced and already past
// its minimum length, and goes in as the **`term` root** rather than into the
// form's values: those are unknown-shaped, so `attributes.term` would raise no
// error at save and read as blank at runtime — and naming it there would
// re-evaluate every other datasource on the form on every keystroke.
//
// The rules are `ListField`'s, because the same round trip is underneath: a run
// overtaken by a newer one discards its answer, an error shows in place of the
// list, loading shows only when something is genuinely in flight, and a host
// with no `query` makes `invoke` fail loudly and reports it.

interface SearchingPickerProps {
  attr: AttributeDef;
  allValues: Record<string, unknown>;
  anchorRecord: RecordInstance | null;
  pageRecord?: RecordInstance | null;
  activity: ActivityDef;
  targetTypeId: string;
  displayField?: string;
  onSelect: RecordPickerProps['onSelect'];
  onClose: () => void;
}

function SearchingPicker({
  attr, allValues, anchorRecord, pageRecord, activity, targetTypeId, displayField, onSelect, onClose,
}: SearchingPickerProps) {
  const { evaluate, query, timeZone } = useCaptureHost();
  const datasource = attr.type_config?.datasource ?? '';
  const keyField = attr.type_config?.key_field ?? 'id';
  const columns = attr.type_config?.columns;
  // The picker opens by asking with an empty term — what that returns is the
  // GET's decision, not this component's.
  const [term, setTerm] = useState('');
  const [{ rows, error, loading }, setState] = useState<{
    rows: RecordPickerCandidate[] | null;
    error: string | null;
    loading: boolean;
  }>({ rows: null, error: null, loading: true });

  useEffect(() => {
    let cancelled = false;
    setState(s => ({ ...s, loading: true }));
    void (async () => {
      try {
        const result = await evaluateWithGets(
          invoke => evaluate(datasource, {
            attributes: coerceCaptured(activity.attributes, allValues, timeZone),
            anchorRecord,
            pageRecord,
            activity: { id: activity.id, name: activity.name },
            extras: { term },
            invoke,
          }),
          { query, anchorId: anchorRecord?.id, timeZone, label: `Datasource for '${attr.key}'` },
        );
        if (cancelled) return;
        // A result that is not a list is an error in place of the dialog body,
        // which is what the dropdown does with the same answer.
        if (!Array.isArray(result)) {
          setState({ rows: null, error: 'datasource did not return a list', loading: false });
          return;
        }
        setState({ rows: result, error: null, loading: false });
      } catch (err) {
        if (cancelled) return;
        setState({ rows: null, error: err instanceof Error ? err.message : String(err), loading: false });
      }
    })();
    return () => { cancelled = true; };
    // The form's other values are read once, when the picker opens: they are
    // what the datasource filters by (`attributes.project_id`), and the form is
    // behind a modal while this is open, so they cannot change under it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasource, term, anchorRecord?.id]);

  return (
    <SearchRecordPicker
      targetTypeId={targetTypeId}
      displayField={displayField}
      keyField={keyField}
      columns={columns}
      rows={rows}
      loading={loading}
      error={error}
      onSearch={setTerm}
      onSelect={onSelect}
      onClose={onClose}
    />
  );
}

// ── Composite attribute (one question's row of sub-fields, rendered stacked) ──
// Deliberately NOT the paper form's sideways layout: the attribute label reads
// as the question and its sub-attribute inputs stack beneath — the layout that
// works on small screens (design ruled 2026-07-18). Sub-attributes are real
// pool attributes resolved through usage wrappers; cell state lives in the
// parent's flat `values` bag under dotted `attr.sub` keys.

interface CompositeFieldProps {
  attr: AttributeDef;
  values: Record<string, unknown>;
  waived: Record<string, string>;
  anchorRecord: RecordInstance | null;
  pageRecord?: RecordInstance | null;
  activity: ActivityDef;
  uploads: UploadService;
  isSubVisible: (sub: AttributeDef) => boolean;
  refusals: number;
  onValue: (key: string, value: unknown) => void;
  onToggleWaive: (key: string, on: boolean) => void;
  onWaiveReason: (key: string, reason: string) => void;
}

function CompositeField({ attr, values, waived, anchorRecord, pageRecord, activity, uploads, isSubVisible, refusals, onValue, onToggleWaive, onWaiveReason }: CompositeFieldProps) {
  const subs = compositeSubs(attr);
  if (!subs) return null;

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '6px 10px',
    border: '1px solid #d1d5db',
    borderRadius: 4,
    fontSize: 14,
    outline: 'none',
    boxSizing: 'border-box',
  };

  return (
    <div style={{ margin: '10px 0 14px', paddingLeft: 10, borderLeft: '2px solid #e2e8f0' }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: '#1f2937', marginBottom: 6 }}>{attr.label}</div>
      {attr.description && (
        <div className="afm-note" style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>{attr.description}</div>
      )}
      {subs.filter(isSubVisible).map(sub => {
        const key = `${attr.key}.${sub.key}`;
        return (
          <div key={sub.key} style={{ marginBottom: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 3 }}>
              <label style={{ fontSize: 12, color: '#374151' }}>
                {sub.label}
                {sub.required && <span style={{ color: '#b91c1c' }}> *</span>}
              </label>
              {sub.can_waive && (
                <label className="afm-waive" style={{ fontSize: 12, color: '#64748b', cursor: 'pointer', userSelect: 'none' }}>
                  <input
                    type="checkbox"
                    checked={key in waived}
                    onChange={e => onToggleWaive(key, e.target.checked)}
                    style={{ verticalAlign: 'middle', marginRight: 4 }}
                  />
                  Can't provide
                </label>
              )}
            </div>
            {sub.type === 'list' && sub.type_config?.multi && sub.description && (
              <div className="afm-note" style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>{sub.description}</div>
            )}
            {key in waived ? (
              <input
                type="text"
                value={waived[key]}
                onChange={e => onWaiveReason(key, e.target.value)}
                placeholder="Why can't this be provided?"
                style={{ ...inputStyle, border: '1px solid #fde68a', background: '#fffbeb' }}
              />
            ) : sub.type === 'list' ? (
              <ListField
                attr={{ ...sub, key }}
                value={values[key]}
                allValues={values}
                anchorRecord={anchorRecord}
                pageRecord={pageRecord}
                activity={activity}
                refusals={refusals}
                onChange={val => onValue(key, val)}
              />
            ) : (
              <ScalarInput
                attr={sub}
                value={values[key]}
                uploads={uploads}
                onChange={val => onValue(key, val)}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
