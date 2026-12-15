// Document templates in the model (PDF_SERVICE §1): stored one per row,
// checked on save, left out of the model loaded for a request, carried by
// publish and import.

import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../src/db/client';
import {
  appointSolAdmin,
  ensureOrg,
  ensureSolution,
  getModelVersion,
  getSolutionModel,
  getTemplate,
  inviteUser,
  publishModel,
  putModel,
  rollbackModel,
} from '../src/host';
import { appRouter } from '../src/router';
import { createDbRolesResolver } from '../src/auth';
import { checkTemplate } from '../src/services/templates';
import type { ContextUser, SolutionModel, TemplateDef } from '@fluxus/engine';

const SOL = 'test/templates';
const config: SolutionModel = {
  attributes: [{ key: 'name', label: 'Name', description: '', type: 'text' }],
  recordTypes: [],
  activities: [],
  workflows: [],
};
const report: TemplateDef = {
  id: 'tpl_report',
  name: 'Report',
  body: '<html><body><h1>{{title}}</h1>{{#each photos}}<img src="{{photo this 800}}">{{/each}}<p>{{format date "d MMMM yyyy"}}</p></body></html>',
};

let db: Db;
const admin: ContextUser = { id: 'admin', name: 'A', email: 'admin@example.com', roles: [] };
const outsider: ContextUser = { id: 'outsider', name: 'O', email: 'outsider@example.com', roles: [] };
const as = (user: ContextUser) => appRouter.createCaller({ db, user, roles: createDbRolesResolver(db), authConfigured: true });

beforeEach(async () => {
  db = await createDb();
  await ensureOrg(db, 'default', 'Templates Org');
  await inviteUser(db, { email: 'admin@example.com' });
  await inviteUser(db, { email: 'outsider@example.com' });
  await ensureSolution(db, SOL, 'Templates');
  await appointSolAdmin(db, { email: 'admin@example.com', solutionId: SOL });
  await putModel(db, SOL, config);
});

describe('saving a template', () => {
  it('stores it, lists it, and leaves it out of the model a request loads', async () => {
    await as(admin).model.putTemplate({ solutionId: SOL, def: report });
    expect(await as(admin).model.listTemplates({ solutionId: SOL })).toEqual([report]);
    expect(await getTemplate(db, SOL, 'tpl_report')).toEqual(report);
    expect((await getSolutionModel(db, SOL)).templates).toBeUndefined();
    expect((await as(admin).model.get({ solutionId: SOL })).templates).toBeUndefined();
    expect((await getSolutionModel(db, SOL, { templates: true })).templates).toEqual([report]);
  });

  it('is for sol admins only', async () => {
    await expect(as(outsider).model.putTemplate({ solutionId: SOL, def: report })).rejects.toThrow();
    await expect(as(outsider).model.listTemplates({ solutionId: SOL })).rejects.toThrow();
  });

  it('deletes', async () => {
    await as(admin).model.putTemplate({ solutionId: SOL, def: report });
    await as(admin).model.deleteTemplate({ solutionId: SOL, id: 'tpl_report' });
    expect(await getTemplate(db, SOL, 'tpl_report')).toBeNull();
  });

  it('refuses a body that does not compile, and keeps the old one', async () => {
    await as(admin).model.putTemplate({ solutionId: SOL, def: report });
    await expect(as(admin).model.putTemplate({ solutionId: SOL, def: { ...report, body: '{{#each x}}' } })).rejects.toThrow(/tpl_report/);
    expect(await getTemplate(db, SOL, 'tpl_report')).toEqual(report);
  });

  it('refuses an unknown helper', async () => {
    await expect(as(admin).model.putTemplate({ solutionId: SOL, def: { ...report, body: '{{shout name}}' } })).rejects.toThrow(/no helper named shout/);
  });
});

describe('checkTemplate', () => {
  it('accepts the helpers and Handlebars\' own blocks', () => {
    expect(checkTemplate(report)).toEqual([]);
    expect(checkTemplate({ ...report, body: '{{#if a}}{{#unless b}}{{#with c}}{{d}}{{/with}}{{/unless}}{{else}}x{{/if}}' })).toEqual([]);
    expect(checkTemplate({ ...report, body: '{{format amount "C2" "AUD"}}' })).toEqual([]);
  });

  it('wants the id prefix and a name', () => {
    expect(checkTemplate({ ...report, id: 'report' }).join()).toMatch(/must start with 'tpl_'/);
    expect(checkTemplate({ ...report, id: 'tpl_' }).join()).toMatch(/must start with 'tpl_'/);
    expect(checkTemplate({ ...report, name: ' ' }).join()).toMatch(/needs a name/);
  });

  it('wants a photo width written as a number from the list', () => {
    expect(checkTemplate({ ...report, body: '{{photo p 640}}' }).join()).toMatch(/one of 320, 800, 1200, 2000 \(line 1\)/);
    expect(checkTemplate({ ...report, body: '{{photo p w}}' }).join()).toMatch(/written as a number/);
    expect(checkTemplate({ ...report, body: '{{photo p}}' }).join()).toMatch(/written as a number/);
    expect(checkTemplate({ ...report, body: '{{photo p "800"}}' }).join()).toMatch(/written as a number/);
    expect(checkTemplate({ ...report, body: '<img src="{{photo p 320}}">' })).toEqual([]);
  });

  it('refuses partials', () => {
    expect(checkTemplate({ ...report, body: '{{> header}}' }).join()).toMatch(/partials are not supported/);
  });
});

describe('publish, rollback and import carry templates', () => {
  it('a published version holds the templates, and rollback restores them', async () => {
    await as(admin).model.putTemplate({ solutionId: SOL, def: report });
    const { version } = await publishModel(db, SOL, 'with a template', 'admin@example.com');
    expect((await getModelVersion(db, SOL, version) as SolutionModel).templates).toEqual([report]);
    await as(admin).model.putTemplate({ solutionId: SOL, def: { ...report, name: 'Changed' } });
    await rollbackModel(db, SOL, version, 'back', 'admin@example.com');
    expect(await getTemplate(db, SOL, 'tpl_report')).toEqual(report);
  });

  it('rolling back to a version saved before templates deletes them (PDF_SERVICE §1.1)', async () => {
    const { version } = await publishModel(db, SOL, 'no templates', 'admin@example.com');
    await as(admin).model.putTemplate({ solutionId: SOL, def: report });
    await rollbackModel(db, SOL, version, 'back', 'admin@example.com');
    expect(await getTemplate(db, SOL, 'tpl_report')).toBeNull();
  });

  it('a model with only templates can be published', async () => {
    await putModel(db, SOL, { attributes: [], activities: [], recordTypes: [], workflows: [], templates: [report] });
    await expect(publishModel(db, SOL, 'only a template', 'admin@example.com')).resolves.toEqual({ version: 1 });
  });

  it('an imported model with a bad template is refused whole', async () => {
    await expect(putModel(db, SOL, { ...config, templates: [{ ...report, body: '{{photo p 9}}' }] })).rejects.toThrow(/tpl_report/);
  });
});
