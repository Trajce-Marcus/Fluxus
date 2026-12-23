// services.files — the server saves a file it made (FILES_AND_AUTOMATION_ENTRIES
// Part 5). Server hosts only.
//
// `services.files.save(file, attribute, name)`: `file` is a file a script holds
// — today only the PDF value `services.pdf.render` hands back; a later service
// making another kind hands it back the same way. The checks run in the
// spec's order, each failing the hook with a message naming what was wrong;
// then the attachment is written `pending` on a connection of its own, the
// bytes go to storage, and the file comes back as handed out (3.1) — ready to
// pass to `addActivity`, whose entry commits the row.
//
// **Its own connection**, so a failed activity run cannot take the row with it
// and leave a stored file nothing records; on Postgres the run's transaction
// still sees the row (read committed). PGlite has one connection, and a second
// call would wait on the run's transaction for ever — there every call goes
// through the run's connection, and a failed run takes the row with it
// (accepted: neither holds real files).

import { createHash } from 'node:crypto';
import { PdfValue, type ServiceModuleDef } from '@fluxus/dsl';
import { AUTOMATION_AUTHOR, type SolutionModel } from '@fluxus/engine';
import type { DbOrTx } from '../db/client';
import { attachments } from '../db/schema';
import { handedOutFile, matchesAccept } from '../files';
import { usedStorageBytes } from '../host';
import { ENV_FUSE_BYTES, PLATFORM_MAX_BYTES, makeStorageKey, type BlobStore } from './blob';

export interface FilesServiceDeps {
  /** The operation the run is in — the file belongs to it. */
  operationId: string;
  /** The solution's model, for the attribute pool. */
  model: SolutionModel;
  /** The file store. */
  blob?: BlobStore;
  /**
   * Where the save's database calls go: a connection of its own, outside the
   * run's transaction — or, where there is only one (PGlite), the run's.
   */
  connection: () => DbOrTx;
}

/** What a file value is, by kind: today only a PDF. */
function fileKind(file: unknown): { bytes: Uint8Array; mime: string; extension: string } | null {
  if (file instanceof PdfValue) return { bytes: file.bytes, mime: 'application/pdf', extension: '.pdf' };
  return null;
}

export function buildFilesModule(deps: FilesServiceDeps): ServiceModuleDef {
  return {
    name: 'files',
    description: 'Files: save a file the server made (today a PDF) as a stored file.',
    functions: {
      save: {
        params: ['file', 'attribute', 'name'],
        description:
          "Save a file the script holds (a PDF from services.pdf.render) for a file attribute, under the name people see. Answers the file — pass it to an activity (addActivity) so its entry records it.",
        kind: 'effect',
        neverQueued: true,
        takesPdf: true,
        fn: (file, attribute, name) => save(deps, file, attribute, name),
      },
    },
  };
}

async function save(deps: FilesServiceDeps, file: unknown, attribute: unknown, name: unknown): Promise<Record<string, unknown>> {
  // A file value.
  const kind = fileKind(file);
  if (!kind) throw new Error('files.save needs a file to save — today, a PDF from services.pdf.render');

  // A non-blank name; the type's extension added when it lacks it.
  if (typeof name !== 'string' || name.trim() === '') throw new Error('files.save needs a name for the file');
  let fileName = name.trim();
  if (!fileName.toLowerCase().endsWith(kind.extension)) fileName += kind.extension;

  // A file attribute in the pool. A photo is refused until a solution needs
  // the server to save one (the server would then make the thumbnail too).
  if (typeof attribute !== 'string' || attribute === '') {
    throw new Error("files.save needs the key of the file attribute it is for, as text — e.g. 'report'");
  }
  const attr = deps.model.attributes.find((a) => a.key === attribute);
  if (!attr) throw new Error(`files.save: no attribute '${attribute}' in the pool`);
  if (attr.type === 'photo') throw new Error(`files.save: '${attribute}' is a photo attribute — the server does not save photos yet`);
  if (attr.type !== 'file') throw new Error(`files.save: '${attribute}' is not a file attribute`);
  const cfg = (attr.type_config ?? {}) as { accept?: string[]; max_size_mb?: number };

  // Its accept list, if set, allows the file.
  if (cfg.accept && cfg.accept.length > 0 && !matchesAccept(cfg.accept, kind.mime, fileName)) {
    throw new Error(`files.save: '${fileName}' is not an accepted type for '${attr.label}'`);
  }

  // The platform's per-file limit, then the attribute's.
  const size = kind.bytes.byteLength;
  if (size > PLATFORM_MAX_BYTES) {
    throw new Error(`files.save: the file exceeds the ${PLATFORM_MAX_BYTES / (1024 * 1024)} MB platform limit`);
  }
  if (typeof cfg.max_size_mb === 'number' && size > cfg.max_size_mb * 1024 * 1024) {
    throw new Error(`files.save: the file exceeds the ${cfg.max_size_mb} MB limit for '${attr.label}'`);
  }

  // The storage limit.
  const connection = deps.connection();
  if ((await usedStorageBytes(connection)) + size > ENV_FUSE_BYTES) throw new Error('Storage limit reached');

  // Storage configured.
  if (!deps.blob?.configured) throw new Error('Blob storage is not configured (set FLUXUS_R2_* env vars)');

  const { storageKey } = makeStorageKey(fileName);
  const hash = createHash('sha256').update(kind.bytes).digest('hex');
  const [row] = await connection
    .insert(attachments)
    .values({
      storageKey,
      name: fileName,
      thumbKey: null,
      addedBy: AUTOMATION_AUTHOR,
      operationId: deps.operationId,
      size,
      mime: kind.mime,
      hash,
    })
    .returning();
  await deps.blob.write(storageKey, kind.bytes, kind.mime);
  return handedOutFile(row);
}
