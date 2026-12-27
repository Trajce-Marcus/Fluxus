// A form names a referenced record from the labels sent with the activity's
// values (PAGE_RECORD_DATA §4), then as its host would.

import { describe, expect, it, vi } from 'vitest';
import { withLabels } from '../src/capture/withLabels';
import type { CaptureHost } from '../src/capture/host';

const host = { resolveDisplayLabel: vi.fn(() => 'from host') } as unknown as CaptureHost;
const labels = [{ id: 'C1', typeRef: 'rt_customers', field: 'name', label: 'Ada' }];

describe('withLabels', () => {
  it('answers from the labels for the same id, field and type', () => {
    expect(withLabels(host, labels).resolveDisplayLabel('rt_customers', 'name', 'C1')).toBe('Ada');
  });

  it('falls back to the host for another id, field or type', () => {
    const h = withLabels(host, labels);
    expect(h.resolveDisplayLabel('rt_customers', 'name', 'C2')).toBe('from host');
    expect(h.resolveDisplayLabel('rt_customers', 'email', 'C1')).toBe('from host');
    expect(h.resolveDisplayLabel('rt_suppliers', 'name', 'C1')).toBe('from host');
  });
});
