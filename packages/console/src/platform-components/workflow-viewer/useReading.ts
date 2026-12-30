// The model and the chosen operation's apps, read by the engine.

import { useEffect, useMemo, useState } from 'react';
import { createWorkflowReading } from '@fluxus/engine';
import type { PageList, ReadingApp, SolutionModel, WorkflowReading } from '@fluxus/engine';
import { consoleClient, sdmClient } from '../../sdm-runtime/engine';

/** Each page's list, from the drafts, as on the Workflows screen. */
export function pageLists(): PageList[] {
  return [...sdmClient.pages].flatMap(([pageId, def]) => {
    const workflowId = (def as { workflowId?: unknown } | null)?.workflowId;
    return typeof workflowId === 'string' && workflowId ? [{ pageId, workflowId }] : [];
  });
}

type Apps = { operationId: string; apps: ReadingApp[] | null; error: string | null };

export function useReading(operationId: string | null, model: SolutionModel): { reading: WorkflowReading; appsKnown: boolean; loading: boolean; error: string | null } {
  const [held, setHeld] = useState<Apps | null>(null);
  useEffect(() => {
    if (!operationId) return;
    let live = true;
    consoleClient.listApps(operationId).then(
      ({ apps }) => live && setHeld({ operationId, apps: apps.filter((a) => a.status === 'active'), error: null }),
      (err: unknown) => live && setHeld({ operationId, apps: null, error: err instanceof Error ? err.message : String(err) }),
    );
    return () => { live = false; };
  }, [operationId]);

  const current = held && held.operationId === operationId ? held : null;
  const apps = current?.apps ?? null;
  const reading = useMemo(() => createWorkflowReading({ model, pageLists: pageLists(), apps }), [model, apps]);
  return { reading, appsKnown: apps !== null, loading: operationId !== null && current === null, error: current?.error ?? null };
}
