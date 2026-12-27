import { BufferAttribute, BufferGeometry } from 'three';
import type { Axis, Vec3 } from '../models/car.model';

export function geometryFromPositions(positions: Float32Array): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Copia las posiciones como triángulos sueltos, resolviendo el índice si lo hay. */
export function toTriangleSoup(geometry: BufferGeometry): Float32Array<ArrayBuffer> {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const v = index ? index.getX(i) : i;
    out[i * 3] = position.getX(v);
    out[i * 3 + 1] = position.getY(v);
    out[i * 3 + 2] = position.getZ(v);
  }
  return out;
}

/**
 * Quita triángulos con coordenadas no finitas o con dos vértices idénticos.
 * Ambos rompen el CSG, y eliminarlos no abre huecos en la malla.
 */
export function dropInvalidTriangles(
  positions: Float32Array<ArrayBuffer>,
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(positions.length);
  let length = 0;
  const same = (a: number, b: number) =>
    positions[a] === positions[b] &&
    positions[a + 1] === positions[b + 1] &&
    positions[a + 2] === positions[b + 2];

  for (let i = 0; i + 9 <= positions.length; i += 9) {
    let valid = !same(i, i + 3) && !same(i + 3, i + 6) && !same(i, i + 6);
    for (let k = 0; valid && k < 9; k++) {
      valid = Number.isFinite(positions[i + k]);
    }
    if (valid) {
      out.set(positions.subarray(i, i + 9), length);
      length += 9;
    }
  }
  return out.slice(0, length);
}

/** Gira +90° sobre un eje intercambiando coordenadas: exacto, sin error acumulado. */
export function rotate90(
  positions: Float32Array<ArrayBuffer>,
  axis: Axis,
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    out[i] = axis === 'x' ? x : axis === 'y' ? z : -y;
    out[i + 1] = axis === 'x' ? -z : axis === 'y' ? y : x;
    out[i + 2] = axis === 'x' ? y : axis === 'y' ? -x : z;
  }
  return out;
}

/** Centra la geometría en X/Z, la apoya en Y = 0 y devuelve sus dimensiones (`Box3`). */
export function restOnFloor(geometry: BufferGeometry): Vec3 {
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const size = { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z };
  geometry.translate(-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2);
  return size;
}

/** Aplica escala uniforme y traslación a una copia de las posiciones. */
export function bakePlacement(
  geometry: BufferGeometry,
  factor: number,
  offset: Vec3,
): Float32Array<ArrayBuffer> {
  const out = toTriangleSoup(geometry);
  for (let i = 0; i < out.length; i += 3) {
    out[i] = out[i] * factor + offset.x;
    out[i + 1] = out[i + 1] * factor + offset.y;
    out[i + 2] = out[i + 2] * factor + offset.z;
  }
  return out;
}

/**
 * Triángulos de una primitiva de Three.js listos para operar con ellos. Las de
 * revolución traen triángulos nulos en los polos y vértices casi iguales en la costura.
 */
export function cleanSoup(geometry: BufferGeometry): Float32Array<ArrayBuffer> {
  const positions = toTriangleSoup(geometry);
  for (let i = 0; i < positions.length; i++) positions[i] = Math.round(positions[i] * 1e5) / 1e5;
  return dropInvalidTriangles(positions);
}

/** Aristas sin pareja en sentido contrario: 0 significa malla estanca. */
export function openEdges(p: Float32Array): number {
  const balance = new Map<string, number>();
  // Dos vértices a menos de 2 milésimas son el mismo, caigan donde caigan al redondear.
  const cells = new Map<string, number[]>();
  const key = (i: number): number => {
    const cell = [p[i], p[i + 1], p[i + 2]].map((v) => Math.floor(v / 0.01));
    for (let n = 0; n < 27; n++) {
      const near = [
        cell[0] + (n % 3) - 1,
        cell[1] + (Math.floor(n / 3) % 3) - 1,
        cell[2] + Math.floor(n / 9) - 1,
      ];
      for (const j of cells.get(near.join()) ?? []) {
        if (Math.hypot(p[i] - p[j], p[i + 1] - p[j + 1], p[i + 2] - p[j + 2]) < 0.002) return j;
      }
    }
    cells.set(cell.join(), [...(cells.get(cell.join()) ?? []), i]);
    return i;
  };
  for (let i = 0; i < p.length; i += 9) {
    const v = [key(i), key(i + 3), key(i + 6)];
    if (new Set(v).size < 3) continue;
    for (let k = 0; k < 3; k++) {
      const [a, b] = [v[k], v[(k + 1) % 3]];
      const edge = a < b ? `${a}|${b}` : `${b}|${a}`;
      balance.set(edge, (balance.get(edge) ?? 0) + (a < b ? 1 : -1));
    }
  }
  return [...balance.values()].filter((n) => n !== 0).length;
}
