import { Injectable } from '@angular/core';
import type {
  CsgRequest,
  CsgResponse,
  CsgResult,
  CsgStepResults,
  CsgTask,
} from '../models/csg.model';

/** Más workers apenas ganan tiempo, y cada uno carga su copia del modelo. */
const MAX_PIECE_WORKERS = 4;

/** Ejecuta las operaciones booleanas en Web Workers para no bloquear la interfaz. */
@Injectable({ providedIn: 'root' })
export class GeometryCsgService {
  /** Equivale a `buildModel` de `geometry/csg`, con la carrocería y las piezas a la vez. */
  async buildModel(request: CsgRequest): Promise<CsgResult> {
    // Al terminar o fallar se cierran todos: así se libera la memoria del CSG.
    const workers: Worker[] = [];
    try {
      const prepared = await this.run({ step: 'prepare', request }, workers);
      const shell = this.run({ step: 'shell', request, prepared }, workers);
      const pieces = prepared ? this.buildPieces(request, prepared, workers) : [];
      const cabin =
        prepared && request.interior
          ? this.run({ step: 'interior', request, prepared }, workers)
          : null;
      const [{ body, warnings }, built, interior] = await Promise.all([shell, pieces, cabin]);
      return {
        body,
        pieces: built,
        chassis: prepared?.chassis ?? null,
        interior,
        warnings: [...(prepared?.warnings ?? []), ...warnings, ...(interior?.warnings ?? [])],
      };
    } finally {
      workers.forEach((worker) => worker.terminate());
    }
  }

  private async buildPieces(
    request: CsgRequest,
    prepared: NonNullable<CsgStepResults['prepare']>,
    workers: Worker[],
  ): Promise<Float32Array<ArrayBuffer>[]> {
    const count = request.pieces.length;
    // Se dejan libres un núcleo para la interfaz y otro para la carrocería.
    const free = Math.max(1, (navigator.hardwareConcurrency || 4) - 2);
    const total = Math.min(count, free, MAX_PIECE_WORKERS);
    const groups = Array.from({ length: total }, (_, group) =>
      [...request.pieces.keys()].filter((index) => index % total === group),
    );
    const results: Float32Array<ArrayBuffer>[] = new Array(count);
    await Promise.all(
      groups.map(async (indices) => {
        const built = await this.run({ step: 'pieces', request, prepared, indices }, workers);
        built.forEach((positions, i) => (results[indices[i]] = positions));
      }),
    );
    return results;
  }

  private run<T extends CsgTask>(task: T, workers: Worker[]): Promise<CsgStepResults[T['step']]> {
    const worker = new Worker(new URL('../workers/csg.worker', import.meta.url), {
      type: 'module',
    });
    workers.push(worker);
    return new Promise((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<CsgResponse>) => {
        worker.terminate();
        if (data.ok) {
          resolve(data.result as CsgStepResults[T['step']]);
        } else {
          reject(new Error(data.message));
        }
      };
      worker.onerror = (event) =>
        reject(new Error(event.message || 'El proceso de corte se ha interrumpido.'));
      worker.postMessage(task);
    });
  }
}
