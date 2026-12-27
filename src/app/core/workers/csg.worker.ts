/// <reference lib="webworker" />
import { buildCabin, buildPieces, buildShell, prepareModel } from '../geometry/csg';
import type { CsgResponse, CsgStepResults, CsgTask } from '../models/csg.model';

function run(task: CsgTask): CsgStepResults[keyof CsgStepResults] {
  switch (task.step) {
    case 'prepare':
      return prepareModel(task.request);
    case 'shell':
      return buildShell(task.request, task.prepared);
    case 'interior':
      return buildCabin(task.request, task.prepared);
    case 'pieces':
      return buildPieces(task.request, task.prepared, task.indices);
  }
}

addEventListener('message', ({ data }: MessageEvent<CsgTask>) => {
  try {
    postMessage({ ok: true, result: run(data) } satisfies CsgResponse);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    postMessage({ ok: false, message } satisfies CsgResponse);
  }
});
