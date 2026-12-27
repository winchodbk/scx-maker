// Comprobaciones de mallas para los tests; la aplicación no lo usa.

/** Volumen con signo de una malla cerrada. */
export function volume(p: Float32Array): number {
  let total = 0;
  for (let i = 0; i < p.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = p.subarray(i, i + 9);
    total += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  return total / 6;
}

export { openEdges } from './mesh.utils';
