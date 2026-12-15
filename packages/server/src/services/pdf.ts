// services.pdf — fill a document template with data and make a PDF of it
// (PDF_SERVICE §2). Server hosts only.
//
// In order: read the template; fill it once with a `photo` helper that only
// notes each photo and width asked for — so only sizes the report prints are
// made; get a link to each of those sizes (photoSizes — it waits, Handlebars
// does not); fill it for real; send the HTML to the converter and wait; hand
// the PDF back as a PDF value, which a script can only pass on to be saved.

import Handlebars from 'handlebars';
import { FkPointer, PdfValue, type ServiceModuleDef } from '@fluxus/dsl';
import { formatValue, type TemplateDef } from '@fluxus/engine';
import type { BlobStore } from './blob';
import type { PdfConverter } from './docraptor';
import { photoSizeLinks } from './photoSizes';
import { knownHelpers } from './templates';

export interface PdfServiceDeps {
  /** Reads one template of the solution, or null. */
  getTemplate: (id: string) => Promise<TemplateDef | null>;
  /** The file store, for photo links. */
  blob?: BlobStore;
  /** The converter; absent = not configured. */
  convert?: PdfConverter | null;
  /**
   * The zone dates are written in. **UTC until the operation time zone is
   * built** (OPERATION_TIME_ZONE) — no real report goes out before then.
   */
  timeZone?: string;
}

export function buildPdfModule(deps: PdfServiceDeps): ServiceModuleDef {
  return {
    name: 'pdf',
    description: 'Documents: fill a document template with data and make a PDF.',
    functions: {
      render: {
        params: ['template', 'data'],
        description: 'Fill the named document template with the data and make a PDF of it. Pass the PDF on to be saved.',
        kind: 'effect',
        neverQueued: true,
        fn: (template, data) => render(deps, template, data),
      },
    },
  };
}

async function render(deps: PdfServiceDeps, templateId: unknown, data: unknown): Promise<PdfValue> {
  if (typeof templateId !== 'string' || templateId === '') throw new Error('pdf.render needs a template id');
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('pdf.render needs its data as an object — { name: value, … }');
  }
  checkData(data, 'data');
  const template = await deps.getTemplate(templateId);
  if (!template) throw new Error(`No template '${templateId}'`);
  if (!deps.convert) throw new Error('The PDF service is not configured (set FLUXUS_DOCRAPTOR_API_KEY)');

  const timeZone = deps.timeZone ?? 'UTC';
  const compiled = Handlebars.compile(template.body, { knownHelpers: knownHelpers(), knownHelpersOnly: true });
  const format = (value: unknown, ...rest: unknown[]) => {
    // Handlebars passes its options object last.
    const args = rest.slice(0, -1);
    const pattern = typeof args[0] === 'string' ? args[0] : undefined;
    const currency = typeof args[1] === 'string' ? args[1].trim().toUpperCase() : undefined;
    return formatValue(value, pattern, { currency, timeZone });
  };

  // First fill: note each photo and width asked for. Nothing is printed.
  const wanted: { photo: unknown; width: number }[] = [];
  compiled(data, {
    helpers: {
      format,
      photo: (photo: unknown, width: unknown) => {
        if (photo !== null && photo !== undefined && photo !== '') wanted.push({ photo, width: Number(width) });
        return '';
      },
    },
  });

  let links = new Map<string, Map<number, string>>();
  if (wanted.length > 0) {
    if (!deps.blob?.configured) throw new Error('Blob storage is not configured (set FLUXUS_R2_* env vars)');
    links = await photoSizeLinks(deps.blob, wanted);
  }

  // The real fill: each photo is its link. A missing photo prints blank.
  const html = compiled(data, {
    helpers: {
      format,
      photo: (photo: unknown, width: unknown) => {
        const key = (photo as { storage_key?: unknown } | null)?.storage_key;
        return typeof key === 'string' ? links.get(key)?.get(Number(width)) ?? '' : '';
      },
    },
  });

  const { bytes, pages } = await deps.convert(html, { name: template.id });
  return new PdfValue(bytes, pages);
}

/**
 * The data is values the hook selected — text, numbers, true/false, dates,
 * lists and objects of them, photo descriptors. **A whole record is refused**,
 * and so is **a reference** (an object literal does not unwrap one): select
 * the field the template needs (PDF_SERVICE §2.2).
 */
function checkData(value: unknown, path: string): void {
  if (value instanceof FkPointer) {
    throw new Error(`pdf.render: '${path}' is a reference — select the field the template needs (e.g. job.client.name)`);
  }
  if (value instanceof PdfValue) throw new Error(`pdf.render: '${path}' is a PDF — a PDF cannot go into a template`);
  if (Array.isArray(value)) {
    value.forEach((v, i) => checkData(v, `${path}[${i}]`));
    return;
  }
  if (value === null || typeof value !== 'object' || value instanceof Date) return;
  const v = value as Record<string, unknown>;
  if ('id' in v && 'type' in v && 'fields' in v) {
    throw new Error(`pdf.render: '${path}' is a whole record — select what the template needs`);
  }
  for (const [k, inner] of Object.entries(v)) checkData(inner, `${path}.${k}`);
}
