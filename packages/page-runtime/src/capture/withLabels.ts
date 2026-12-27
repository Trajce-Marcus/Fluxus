// Names for referenced records sent with an activity's values
// (PAGE_RECORD_DATA §4): the browser holds no referenced records, so the form
// looks a name up in what the server sent first.

import type { ReferenceLabel } from '@fluxus/engine';
import type { CaptureHost } from './host';

/**
 * A capture host that names referenced records from the labels sent with the
 * activity values first (PAGE_RECORD_DATA §4), then as the host would — the
 * same key the store uses: the record's id and the display field, for the
 * type it was resolved with.
 */
export function withLabels(host: CaptureHost, labels: ReferenceLabel[]): CaptureHost {
  const byKey = new Map(labels.map((l) => [`${l.id}\u0000${l.field}`, l]));
  return {
    ...host,
    resolveDisplayLabel: (fkRecordType, fkDisplayField, rawId) => {
      const held = fkDisplayField ? byKey.get(`${rawId}\u0000${fkDisplayField}`) : undefined;
      return held && held.typeRef === fkRecordType ? held.label : host.resolveDisplayLabel(fkRecordType, fkDisplayField, rawId);
    },
  };
}
