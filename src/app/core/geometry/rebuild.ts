import { Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { CylinderTool, HollowSettings, RebuiltBody } from '../models/csg.model';
import { ROWS_BELOW_BASE, createGrid, expand, findOutside, outerSkin } from './cavity';
import { geometryFromPositions } from './mesh.utils';
import { type Grid, distanceToMask, forEachSurfaceCell, smooth, surfaceNets } from './voxel-grid';

/** Lado de celda (mm): más o menos la línea que deja una boquilla de 0,4. */
const CELL = 0.35;
/** Lo que engorda la piel hacia fuera, para que una lámina sin grosor se pueda imprimir. */
const SWELL = 0.2;
/** Aristas sueltas, sobre el total, a partir de las cuales no se puede cortar bien. */
const MAX_OPEN = 0.01;

/**
 * Si la malla tiene tantas aristas sueltas que no encierra un volumen: láminas sin
 * grosor o piezas sin cerrar. Cuenta con una tabla de dispersión: vale una estimación.
 */
export function isBroken(positions: Float32Array): boolean {
  const SLOTS = 1 << 24;
  const balance = new Int8Array(SLOTS);
  let extent = 0;
  for (const value of positions) extent = Math.max(extent, Math.abs(value));
  const unit = extent / 50_000;
  const hash = (i: number) => {
    let h = 17;
    for (let k = 0; k < 3; k++) {
      h = Math.imul(h ^ Math.round(positions[i + k] / unit), 0x9e3779b1);
      h ^= h >>> 15;
    }
    return h;
  };
  for (let t = 0; t < positions.length; t += 9) {
    const corners = [hash(t), hash(t + 3), hash(t + 6)];
    if (new Set(corners).size < 3) continue;
    for (let k = 0; k < 3; k++) {
      const [a, b] = [corners[k], corners[(k + 1) % 3]];
      const [low, high] = a < b ? [a, b] : [b, a];
      const edge = (Math.imul(low, 31) ^ Math.imul(high, 0x85ebca6b)) >>> 0;
      balance[edge % SLOTS] += a < b ? 1 : -1;
    }
  }
  const open = balance.reduce((count, value) => count + (value !== 0 ? 1 : 0), 0);
  return open > MAX_OPEN * (positions.length / 6);
}

/**
 * Vuelve a crear la carrocería a partir de la piel que se ve desde fuera, sin fiarse
 * de que la malla encierre un volumen. Pierde los detalles menores que una celda.
 */
export function rebuildBody(
  body: Float32Array<ArrayBuffer>,
  { thickness, baseHeight }: HollowSettings,
  arches: readonly CylinderTool[],
): RebuiltBody {
  const model = dropCoveredWheels(body, arches);
  const grid = createGrid(model, CELL, baseHeight);
  const outside = findOutside(grid, model, thickness, arches);
  const skin = outerSkin(grid, model, outside);
  if (skin.length === 0) {
    throw new Error('No se ha podido reconstruir la carrocería: revisa la altura del corte.');
  }
  const touched = new Uint8Array(outside.length);
  forEachSurfaceCell(grid, skin, (cell) => (touched[cell] = 1));

  const depth = distanceToMask(grid, outside);
  const toSkin = distanceToMask(grid, touched);
  const solidField = depth.map((d) => d - grid.cell / 2);
  const shellField = solidField.map((d, i) => Math.min(d, thickness - toSkin[i]));

  const bvh = new MeshBVH(geometryFromPositions(skin));
  const mesh = (field: Float32Array) => {
    const smoothed = smooth(grid, field);
    closeBorder(grid, smoothed);
    const surface = surfaceNets(grid, smoothed);
    fit(grid, surface.vertices, bvh, depth, thickness, baseHeight);
    return expand(surface);
  };
  return { shell: mesh(shellField), solid: mesh(solidField) };
}

/** Lleva cada vértice a su distancia exacta de la piel: la rejilla sola escalona. */
function fit(
  grid: Grid,
  vertices: Float32Array,
  bvh: MeshBVH,
  depth: Float32Array,
  thickness: number,
  baseHeight: number,
): void {
  const { cell, origin, size } = grid;
  const point = new Vector3();
  const hit = { point: new Vector3(), distance: 0, faceIndex: 0 };
  const away = new Vector3();
  const outward = new Vector3();
  for (let i = 0; i < vertices.length; i += 3) {
    const below = vertices[i + 1] < baseHeight;
    point.set(vertices[i], below ? baseHeight : vertices[i + 1], vertices[i + 2]);
    if (!bvh.closestPointToPoint(point, hit, 0, thickness + 2 * cell) || hit.distance < 1e-6) {
      continue;
    }
    const [x, y, z] = [0, 1, 2].map((k) =>
      Math.min(size[k] - 1, Math.max(0, Math.round((vertices[i + k] - origin[k]) / cell - 0.5))),
    );
    const at = x + size[0] * (y + size[1] * z);
    away.subVectors(point, hit.point).divideScalar(hit.distance);
    let distance = hit.distance;
    let target = thickness - SWELL;
    if (depth[at] < 2.5 * cell) {
      // Al suavizar, las esquinas se quedan por dentro de la piel: hay que saber a qué lado.
      const slope = (step: number, k: number, limit: number) =>
        (depth[at - (k > 1 ? 2 * step : 0)] ?? 0) -
        (depth[at + (k < limit - 2 ? 2 * step : 0)] ?? 0);
      outward.set(
        slope(1, x, size[0]),
        slope(size[0], y, size[1]),
        slope(size[0] * size[1], z, size[2]),
      );
      // El canto de la pared mira hacia otro lado que la piel: ahí no se toca.
      if (Math.abs(away.dot(outward)) < 0.6 * outward.length()) {
        continue;
      }
      if (away.dot(outward) < 0) {
        away.negate();
        distance = -distance;
      }
      target = SWELL;
    }
    const move = target - distance;
    if (Math.abs(move) < 2.2 * cell) {
      vertices[i] += away.x * move;
      vertices[i + 1] += below ? 0 : away.y * move;
      vertices[i + 2] += away.z * move;
    }
  }
}

/** Bajo el corte se prolonga la sección, y la malla se cierra dentro de la rejilla. */
function closeBorder({ size: [nx, ny, nz], cell }: Grid, field: Float32Array): void {
  for (let z = 0; z < nz; z++) {
    for (let y = ny - 1; y >= 0; y--) {
      for (let x = 0; x < nx; x++) {
        const i = x + nx * (y + ny * z);
        if (y === 0 || x === 0 || z === 0 || x === nx - 1 || z === nz - 1 || y === ny - 1) {
          field[i] = -cell;
        } else if (y < ROWS_BELOW_BASE) {
          field[i] = field[i + nx];
        }
      }
    }
  }
}

/** Quita las ruedas que van bajo la aleta: con ellas dentro, la piel las rodearía. */
function dropCoveredWheels(
  body: Float32Array<ArrayBuffer>,
  arches: readonly CylinderTool[],
): Float32Array<ArrayBuffer> {
  const covered = arches.filter(({ mount }) => mount === 'covered');
  if (covered.length === 0) {
    return body;
  }
  const isWheel = (i: number) =>
    covered.some(({ center, carAxis, diameter, length }) => {
      const [along, across] = carAxis === 'x' ? [0, 2] : [2, 0];
      return [0, 3, 6].every(
        (k) =>
          Math.hypot(body[i + k + along] - center[carAxis], body[i + k + 1] - center.y) <
            diameter * 0.45 &&
          Math.abs(body[i + k + across] - center[carAxis === 'x' ? 'z' : 'x']) < length / 2 + 0.3,
      );
    });
  const keep = Array.from({ length: body.length / 9 }, (_, t) => !isWheel(t * 9));
  return body.filter((_, i) => keep[Math.floor(i / 9)]);
}
