// services.pdf.render (PDF_SERVICE §2): the template filled with the data,
// photos as links to sizes, the HTML handed to the converter, a PDF value
// back. The converter and the file store are stubs — DocRaptor is checked
// separately (§5) and costs nothing only in test mode.

import { beforeEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { PdfValue, type ServiceModuleDef } from '@fluxus/dsl';
import type { SolutionModel, TemplateDef } from '@fluxus/engine';
import { createDb, type Db } from '../src/db/client';
import { ensureOperation, ensureSolution, putModel } from '../src/host';
import { appRouter } from '../src/router';
import type { BlobStore } from '../src/services/blob';
import { docRaptorConverter, type PdfConverter } from '../src/services/docraptor';
import { buildPdfModule } from '../src/services/pdf';

function memoryStore() {
  const objects = new Map<string, Uint8Array>();
  const writes: string[] = [];
  const blob: BlobStore = {
    configured: true,
    presignUpload: async (key) => `https://put.example/${key}`,
    presignGet: async (key) => `https://get.example/${key}?sig=a&b`,
    exists: async (key) => objects.has(key),
    read: async (key) => {
      const bytes = objects.get(key);
      return bytes ? { size: bytes.length, bytes } : null;
    },
    write: async (key, bytes) => {
      writes.push(key);
      objects.set(key, bytes);
    },
  };
  return { blob, objects, writes };
}

const jpeg = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: '#336699' } }).jpeg().toBuffer();
const photo = (key: string) => ({ storage_key: key, thumb_key: `${key}/thumb.jpg`, name: `${key}.jpg` });

function converter() {
  const sent: { html: string; name: string }[] = [];
  const convert: PdfConverter = async (html, { name }) => {
    sent.push({ html, name });
    return { bytes: new Uint8Array([37, 80, 68, 70]), pages: 3 };
  };
  return { convert, sent };
}

const template = (body: string): TemplateDef => ({ id: 'tpl_report', name: 'Report', body });
const renderFn = (mod: ServiceModuleDef) => mod.functions.render.fn as (t: unknown, d: unknown) => Promise<PdfValue>;

describe('render', () => {
  it('fills the template, formats in UTC, and hands back a PDF value', async () => {
    const { convert, sent } = converter();
    const mod = buildPdfModule({
      getTemplate: async (id) => (id === 'tpl_report' ? template('<h1>{{title}}</h1><p>{{format when "d MMMM yyyy h:mm a"}}</p><p>{{format fee "C2" "aud"}}</p><p>[{{format missing "dd/MM/yyyy"}}]</p>') : null),
      convert,
    });
    const pdf = await renderFn(mod)('tpl_report', { title: 'A & B', when: '2026-12-15T22:30:00Z', fee: 1500 });
    expect(pdf).toBeInstanceOf(PdfValue);
    expect(pdf.pages).toBe(3);
    expect(sent[0].name).toBe('tpl_report');
    expect(sent[0].html).toBe('<h1>A &amp; B</h1><p>15 December 2026 10:30 pm</p><p>$1,500.00</p><p>[]</p>');
  });

  it('makes only the sizes the template prints, and links each', async () => {
    const store = memoryStore();
    store.objects.set('p1', await jpeg(2400, 1600));
    store.objects.set('p2', await jpeg(2400, 1600));
    const { convert, sent } = converter();
    const mod = buildPdfModule({
      getTemplate: async () => template('{{#each photos}}<img src="{{photo this 800}}">{{/each}}{{#if never}}{{photo cover 1200}}{{/if}}<img src="{{photo cover 320}}">[{{photo gone 800}}]'),
      blob: store.blob,
      convert,
    });
    await renderFn(mod)('tpl_report', { photos: [photo('p1'), photo('p2')], cover: photo('p1'), gone: null, never: false });
    expect(store.writes.sort()).toEqual(['sizes/p1/w800.jpg', 'sizes/p2/w800.jpg']);
    expect(sent[0].html).toBe(
      '<img src="https://get.example/sizes/p1/w800.jpg?sig&#x3D;a&amp;b"><img src="https://get.example/sizes/p2/w800.jpg?sig&#x3D;a&amp;b">'
      + '<img src="https://get.example/p1/thumb.jpg?sig&#x3D;a&amp;b">[]',
    );
  });

  it('fails on a file that is not a photo', async () => {
    const mod = buildPdfModule({ getTemplate: async () => template('{{photo doc 800}}'), blob: memoryStore().blob, convert: converter().convert });
    await expect(renderFn(mod)('tpl_report', { doc: { storage_key: 'r.pdf', name: 'r.pdf' } })).rejects.toThrow(/'r.pdf' is not a photo/);
  });

  it('refuses a whole record and a reference in the data', async () => {
    const { FkPointer } = await import('@fluxus/dsl');
    const mod = buildPdfModule({ getTemplate: async () => template('x'), convert: converter().convert });
    await expect(renderFn(mod)('tpl_report', { job: { id: 'j1', type: 'rt_jobs', fields: {} } })).rejects.toThrow(/'data.job' is a whole record/);
    await expect(renderFn(mod)('tpl_report', { rows: [{ client: new FkPointer('rt_clients', 'c1') }] })).rejects.toThrow(/'data.rows\[0\].client' is a reference/);
  });

  it('fails plainly on an unknown template, or with no converter', async () => {
    const none = buildPdfModule({ getTemplate: async () => null, convert: converter().convert });
    await expect(renderFn(none)('tpl_nope', {})).rejects.toThrow("No template 'tpl_nope'");
    const off = buildPdfModule({ getTemplate: async () => template('x'), convert: null });
    await expect(renderFn(off)('tpl_report', {})).rejects.toThrow(/not configured/);
  });
});

describe('the DocRaptor converter', () => {
  it('is absent without a key', () => {
    expect(docRaptorConverter({})).toBeNull();
  });

  it('sends test documents except in production, failing on a missing image', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(new Uint8Array([1]), { status: 200, headers: { 'X-DocRaptor-Num-Pages': '2' } });
    }) as unknown as typeof fetch;
    const out = await docRaptorConverter({ FLUXUS_DOCRAPTOR_API_KEY: 'k' }, fakeFetch)!('<p/>', { name: 'tpl_a' });
    expect(out.pages).toBe(2);
    await docRaptorConverter({ FLUXUS_DOCRAPTOR_API_KEY: 'k', VERCEL_ENV: 'production' }, fakeFetch)!('<p/>', { name: 'tpl_a' });
    expect(bodies.map((b) => b.test)).toEqual([true, false]);
    expect(bodies[0]).toMatchObject({ type: 'pdf', ignore_resource_errors: false, document_content: '<p/>' });
  });

  it('passes on DocRaptor\'s reason', async () => {
    const fakeFetch = (async () => new Response('<?xml version="1.0"?><errors><error>Error with resource(s): [[https://x/y.jpg,404]]</error></errors>', { status: 422 })) as unknown as typeof fetch;
    await expect(docRaptorConverter({ FLUXUS_DOCRAPTOR_API_KEY: 'k' }, fakeFetch)!('<p/>', { name: 'a' }))
      .rejects.toThrow('The PDF could not be made: Error with resource(s): [[https://x/y.jpg,404]]');
  });
});

// ── Through an activity run ─────────────────────────────────────────────────

const SOL = 'test/pdf';
const OP = 'test/pdf';
const hookModel = (afterHook: string): SolutionModel => ({
  attributes: [
    { key: 'title', label: 'Title', description: '', type: 'text' },
    { key: 'status', label: 'Status', description: '', type: 'text' },
  ],
  recordTypes: [{ id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs', custom_fields: [{ key: 'title', attribute_ref: 'title' }, { key: 'status', attribute_ref: 'status' }] } as SolutionModel['recordTypes'][number]],
  activities: [
    { id: 'act_create_jobs', name: 'Create job', description: '', record_map: 'CREATE', attributes: [{ attribute_ref: 'title' }], before_hook: null, after_hook: null },
    { id: 'act_finalise_jobs', name: 'Finalise Report', description: '', record_map: 'UPDATE', attributes: [], before_hook: null, after_hook: afterHook },
  ],
  workflows: [{ id: 'wf_jobs', name: 'Jobs', description: '', activities: [{ activity_ref: 'act_create_jobs' }, { activity_ref: 'act_finalise_jobs' }] }],
  templates: [template('<h1>{{title}}</h1>')],
});

describe('render in an after hook', () => {
  let db: Db;
  let sent: { html: string }[];
  const caller = () => appRouter.createCaller({ db, pdfConverter: converter_.convert });
  let converter_: ReturnType<typeof converter>;

  async function setUp(afterHook: string): Promise<string> {
    await putModel(db, SOL, hookModel(afterHook));
    return (await caller().activities.run({ operationId: OP, activityId: 'act_create_jobs', attributes: { title: 'Lot 5' } })).recordId!;
  }

  beforeEach(async () => {
    db = await createDb();
    converter_ = converter();
    sent = converter_.sent;
    await ensureSolution(db, SOL, 'PDF');
    await putModel(db, SOL, hookModel(''));
    await ensureOperation(db, OP, SOL, 'PDF');
  });

  it('renders, and the hook goes on', async () => {
    const id = await setUp(`let pdf = services.pdf.render('tpl_report', { title: context.record.title })
      context.record.update({ status: 'Reported' })`);
    const result = await caller().activities.run({ operationId: OP, activityId: 'act_finalise_jobs', recordId: id, attributes: {} });
    expect(result.status).toBe('done');
    expect(sent[0].html).toBe('<h1>Lot 5</h1>');
    expect((await caller().records.get({ operationId: OP, recordId: id })).customFields.status).toBe('Reported');
  });

  it('a failed render fails the run in the new words, and the entry stays', async () => {
    const id = await setUp(`let pdf = services.pdf.render('tpl_missing', {})
      context.record.update({ status: 'Reported' })`);
    await expect(caller().activities.run({ operationId: OP, activityId: 'act_finalise_jobs', recordId: id, attributes: {} }))
      .rejects.toThrow(/^Finalise Report could not be completed: No template 'tpl_missing'.*\. Nothing was changed\.$/);
    const stored = await caller().records.get({ operationId: OP, recordId: id });
    expect(stored.customFields.status ?? null).toBeNull();
    expect(stored.activityHistory.map((e: { activityId: string }) => e.activityId)).toEqual(['act_create_jobs', 'act_finalise_jobs']);
  });

  it('a PDF cannot be written into a field', async () => {
    const id = await setUp(`let pdf = services.pdf.render('tpl_report', { title: 'x' })
      context.record.update({ status: pdf })`);
    await expect(caller().activities.run({ operationId: OP, activityId: 'act_finalise_jobs', recordId: id, attributes: {} }))
      .rejects.toThrow(/A PDF cannot be stored in 'status'/);
  });

  it('queue render is refused when the hook is saved', async () => {
    await expect(putModel(db, SOL, hookModel(`queue services.pdf.render('tpl_report', {})`))).rejects.toThrow(/cannot be queued/);
  });
});
