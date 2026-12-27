import type { LengthAxis, Vec3 } from '../models/car.model';
import type { Point2 } from '../models/piece.model';
import { rotate90 } from './mesh.utils';
import type { Segment } from './outline';

// Ejes locales del coche: X a lo ancho, Y arriba, Z hacia el morro.

/** Cuartos de vuelta sobre Y que llevan el morro a +Z. */
export function quarterTurns({
  carAxis,
  forward,
}: {
  readonly carAxis: LengthAxis;
  readonly forward: 1 | -1;
}): number {
  if (carAxis === 'z') return forward === 1 ? 0 : 2;
  return forward === 1 ? 3 : 1;
}

export function turn(
  positions: Float32Array<ArrayBuffer>,
  times: number,
): Float32Array<ArrayBuffer> {
  let result = positions;
  for (let i = 0; i < times % 4; i++) result = rotate90(result, 'y');
  return result;
}

export function turnPoint({ x, y, z }: Vec3, times: number): Vec3 {
  const [px, py, pz] = turn(new Float32Array([x, y, z]), times);
  return { x: px, y: py, z: pz };
}

/** Segmentos (x, z) en los que la malla cruza el plano horizontal `y`. */
export function slice(positions: Float32Array, y: number): Segment[] {
  const segments: Segment[] = [];
  for (let t = 0; t < positions.length; t += 9) {
    const cut: Point2[] = [];
    for (let k = 0; k < 3; k++) {
      const a = t + k * 3;
      const b = t + ((k + 1) % 3) * 3;
      const da = positions[a + 1] - y;
      const db = positions[b + 1] - y;
      if (da < 0 !== db < 0) {
        const s = da / (da - db);
        cut.push([
          positions[a] + s * (positions[b] - positions[a]),
          positions[a + 2] + s * (positions[b + 2] - positions[a + 2]),
        ]);
      }
    }
    if (cut.length === 2) segments.push([cut[0], cut[1]]);
  }
  return segments;
}
