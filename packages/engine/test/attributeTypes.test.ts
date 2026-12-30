// Slice 1 (ATTRIBUTE_TYPES_FILES_SCALARS): the type registry, the new scalar
// coercions, structured (descriptor/multi) threading, and the config-key rules
// validateModel now enforces.

import { describe, expect, it } from 'vitest';
import { coerceValue, coerceCapturedValue, isBlank } from '../src/bridge';
import { ATTRIBUTE_TYPES, descriptorShapeIssues, geoPoint, geoPointText, isDescriptorType, isUploadType } from '../src/attributeTypes';
import { validateModel } from '../src/validateModel';
import type { SolutionModel } from '../src/types';

describe('coerceValue — new scalar types', () => {
  it('datetime parses to a Date (offset-bearing ISO)', () => {
    const v = coerceValue('datetime', '2026-07-18T14:30:00+10:00', 'UTC');
    expect(v).toBeInstanceOf(Date);
    expect((v as Date).toISOString()).toBe('2026-07-18T04:30:00.000Z');
  });
  it('decimal parses to a number', () => {
    expect(coerceValue('decimal', '3.14', 'UTC')).toBe(3.14);
  });
  it('time stays a string (zone-less HH:MM)', () => {
    expect(coerceValue('time', '09:30', 'UTC')).toBe('09:30');
  });
  it('empty is null', () => {
    expect(coerceValue('decimal', '', 'UTC')).toBeNull();
  });
});

describe('coerceCapturedValue — structured values', () => {
  it('maps a multi array element-wise', () => {
    expect(coerceCapturedValue('int', ['1', '2', '3'], 'UTC')).toEqual([1, 2, 3]);
  });
  it('passes a descriptor bag through by-value', () => {
    const bag = { storage_key: 'k', name: 'a.jpg', mime: 'image/jpeg', size: 10, hash: 'h' };
    expect(coerceCapturedValue('photo', bag, 'UTC')).toBe(bag);
  });
});

describe('isBlank', () => {
  it('treats empty string / empty array / null as blank', () => {
    expect(isBlank('')).toBe(true);
    expect(isBlank('  ')).toBe(true);
    expect(isBlank([])).toBe(true);
    expect(isBlank(null)).toBe(true);
  });
  it('treats a descriptor bag and a non-empty array as present', () => {
    expect(isBlank({ storage_key: 'k' })).toBe(false);
    expect(isBlank(['x'])).toBe(false);
  });
});

describe('descriptorShapeIssues', () => {
  const photo = {
    storage_key: '2026/07/uuid/a.jpg', name: 'a.jpg', mime: 'image/jpeg', size: 12345, hash: 'abc',
    width: 800, height: 600, thumb_key: '2026/07/uuid/thumb.jpg',
  };
  it('accepts a valid photo with no EXIF (optional fields absent)', () => {
    expect(descriptorShapeIssues('photo', photo, 'Photo')).toEqual([]);
  });
  it('accepts a valid file descriptor', () => {
    expect(descriptorShapeIssues('file', { storage_key: 'k', name: 'd.pdf', mime: 'application/pdf', size: 9, hash: 'h' }, 'File')).toEqual([]);
  });
  it('flags a missing required field', () => {
    const { hash, ...noHash } = photo;
    expect(descriptorShapeIssues('photo', noHash, 'Photo')).toContain("Photo is missing 'hash'");
  });
  it('flags a wrong scalar kind', () => {
    expect(descriptorShapeIssues('file', { storage_key: 'k', name: 'd', mime: 'm', size: 'big', hash: 'h' }, 'File'))
      .toContain("File field 'size' must be a number");
  });
  it('flags a non-object', () => {
    expect(descriptorShapeIssues('photo', 'not-a-bag', 'Photo')).toEqual(['Photo is not a valid photo']);
  });
  it('is a no-op for non-descriptor types', () => {
    expect(descriptorShapeIssues('text', 'anything', 'X')).toEqual([]);
  });
});

describe('geopoint', () => {
  it('shape-checks a point like any other bag', () => {
    expect(descriptorShapeIssues('geopoint', { lat: -37.9003, lng: 144.662 }, 'Location')).toEqual([]);
    expect(descriptorShapeIssues('geopoint', { lat: -37.9 }, 'Location')).toContain("Location is missing 'lng'");
    expect(descriptorShapeIssues('geopoint', { lat: 'south', lng: 144.662 }, 'Location'))
      .toContain("Location field 'lat' must be a number");
    expect(descriptorShapeIssues('geopoint', 'somewhere', 'Location')).toEqual(['Location is not a valid geopoint']);
  });

  it('is a bag, but not an upload — the presign gate refuses it', () => {
    expect(isDescriptorType('geopoint')).toBe(true);
    expect(isUploadType('geopoint')).toBe(false);
    expect(isUploadType('photo')).toBe(true);
    expect(isUploadType('file')).toBe(true);
  });

  it('reads degrees back, and refuses half a point', () => {
    expect(geoPoint({ lat: -37.9003, lng: 144.662 })).toEqual({ lat: -37.9003, lng: 144.662 });
    expect(geoPoint({ lat: -37.9003 })).toBeNull();
    expect(geoPoint('')).toBeNull();
    expect(geoPointText({ lat: -37.9003, lng: 144.662 })).toBe('-37.9003, 144.6620');
    expect(geoPointText(null)).toBe('');
  });

  it('takes no multi — one point until the map takes a list', () => {
    expect(ATTRIBUTE_TYPES.geopoint.multi).toBe(false);
  });
});

describe('validateModel — type_config key rules (§3/§11)', () => {
  const base = (attributes: SolutionModel['attributes']): SolutionModel => ({
    attributes,
    recordTypes: [],
    workflows: [],
  });
  const errorsOf = (cfg: SolutionModel) => validateModel(cfg).map((f) => f.diagnostic.message);

  it('accepts a well-formed photo/file config', () => {
    const cfg = base([
      { key: 'site_photos', label: 'Site photos', description: '', type: 'photo', type_config: { multi: true, max_count: 8, max_size_mb: 10 } },
      { key: 'permit', label: 'Permit', description: '', type: 'file', type_config: { accept: ['.pdf'], max_size_mb: 20 } },
    ]);
    expect(errorsOf(cfg)).toEqual([]);
  });

  it('rejects an unknown type_config key for a type', () => {
    const cfg = base([
      { key: 'when', label: 'When', description: '', type: 'datetime', type_config: { max_size_mb: 5 } },
    ]);
    expect(errorsOf(cfg)).toContain("unknown type_config key 'max_size_mb' for type 'datetime'");
  });

  it('rejects a reference field that declares no display field', () => {
    const cfg: SolutionModel = {
      attributes: [],
      workflows: [],
      recordTypes: [{
        id: 'rt_shift_wbs', name: 'Shift WBS', workflow_ref: 'wf_x',
        custom_fields: [{ key: 'wbs_id', label: 'WBS', type: 'fk_ref', fk_record_type: 'rt_wbs_nodes' }],
      }] as unknown as SolutionModel['recordTypes'],
    };
    expect(errorsOf(cfg)).toContain(
      "reference field 'wbs_id' declares no fk_display_field — a picker has nothing readable to show",
    );
  });

  it('accepts a reference field that declares one', () => {
    const cfg: SolutionModel = {
      attributes: [],
      workflows: [],
      recordTypes: [{
        id: 'rt_shift_wbs', name: 'Shift WBS', workflow_ref: 'wf_x',
        custom_fields: [{ key: 'wbs_id', label: 'WBS', type: 'fk_ref', fk_record_type: 'rt_wbs_nodes', fk_display_field: 'name' }],
      }] as unknown as SolutionModel['recordTypes'],
    };
    expect(errorsOf(cfg).filter((m) => m.includes('fk_display_field'))).toEqual([]);
  });

  it('leaves a non-reference field alone', () => {
    const cfg: SolutionModel = {
      attributes: [],
      workflows: [],
      recordTypes: [{
        id: 'rt_shift_wbs', name: 'Shift WBS', workflow_ref: 'wf_x',
        custom_fields: [{ key: 'note', label: 'Note', type: 'text' }],
      }] as unknown as SolutionModel['recordTypes'],
    };
    expect(errorsOf(cfg).filter((m) => m.includes('fk_display_field'))).toEqual([]);
  });

  it('rejects multi on a composite (§11)', () => {
    const cfg = base([
      { key: 'ok', label: 'OK', description: '', type: 'text' },
      { key: 'row', label: 'Row', description: '', type: 'composite', type_config: { multi: true, attributes: [{ attribute_ref: 'ok' }] } },
    ]);
    expect(errorsOf(cfg)).toContain("'composite' attributes cannot be multi");
  });
});
