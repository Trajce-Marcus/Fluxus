// The RunActivity button: blank draws none, and its `onDone` script is
// optional — a page wires it only when it has something to say once the
// activity is done.

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RunActivity } from '../src/components/actionComponents';
import { validatePage, type PageValidationHost } from '../src/validatePage';

const drawn = (label?: string) => renderToStaticMarkup(createElement(RunActivity, { label, target: 'act_x' }));

describe('RunActivity', () => {
  it('draws no button for a blank label, and "Run" when none is set', () => {
    expect(drawn('')).toBe('');
    expect(drawn('  ')).toBe('');
    expect(drawn('Send')).toContain('Send');
    expect(drawn()).toContain('Run');
  });

  it('an unwired onDone is not a finding', () => {
    const host = {
      validateExpression: () => [], validateExpressionWithoutRecords: () => [], validateCallback: () => [],
      findActivity: () => ({ activity: {} }), findRecordType: () => ({}),
    } as unknown as PageValidationHost;
    const def = { slotConfigs: { a: { componentName: 'RunActivity', staticConfig: { label: 'Go', target: 'act_x' }, dynamicProps: {}, callbacks: {} } } };
    expect(validatePage(host, def as never)).toEqual([]);
  });
});
