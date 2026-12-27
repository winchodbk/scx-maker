import type { Point2 } from '../models/piece.model';
import { type Grid, distanceToMask, smooth } from './voxel-grid';

const RESOLUTION = 400;

/** Desplaza un contorno cerrado: hacia fuera si `offset` es positivo. */
export function offsetOutline(outline: readonly Point2[], offset: number): Point2[] {
  return traceShape([outline], offset);
}

/**
 * Contorno exterior de la unión de varios polígonos, desplazado `offset`. Si hay
 * varias islas devuelve la mayor; los agujeros interiores se rellenan.
 */
export function traceShape(polygons: readonly (readonly Point2[])[], offset = 0): Point2[] {
  return trace(polygons.flat(), offset, (mask, raster) =>
    polygons.forEach((polygon) => fill(mask, raster, edgesOf(polygon), 1)),
  );
}

export type Segment = readonly [Point2, Point2];

/**
 * Contorno de la zona común a varias secciones (cada una, los segmentos sueltos de
 * sus bucles cerrados), sin los `cutouts` y desplazado `offset`.
 */
export function traceSections(
  sections: readonly (readonly Segment[])[],
  cutouts: readonly (readonly Point2[])[],
  offset: number,
): Point2[] {
  return trace(sections.flat(2), offset, (mask, raster) => {
    mask.fill(1);
    for (const section of sections) {
      const layer = new Uint8Array(mask.length);
      fill(layer, raster, section, 1);
      layer.forEach((value, i) => (mask[i] &= value));
    }
    cutouts.forEach((cutout) => fill(mask, raster, edgesOf(cutout), 0));
  });
}

export function containsPoint(outline: readonly Point2[], [x, y]: Point2): boolean {
  let inside = false;
  for (const [[ax, ay], [bx, by]] of edgesOf(outline)) {
    if (ay <= y !== by <= y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
  }
  return inside;
}

function edgesOf(polygon: readonly Point2[]): Segment[] {
  return polygon.map((point, i): Segment => [point, polygon[(i + 1) % polygon.length]]);
}

interface Raster {
  readonly nx: number;
  readonly ny: number;
  readonly origin: Point2;
  readonly cell: number;
}

/** Pinta una máscara que abarca `points` y devuelve el contorno de su isla mayor. */
function trace(
  points: readonly Point2[],
  offset: number,
  paint: (mask: Uint8Array, raster: Raster) => void,
): Point2[] {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const cell = Math.max(maxX - minX, maxY - minY) / RESOLUTION;
  if (!(cell > 0)) {
    return [];
  }
  const margin = Math.max(offset, 0) + 4 * cell;
  const origin: Point2 = [minX - margin, minY - margin];
  const nx = Math.ceil((maxX - minX + 2 * margin) / cell);
  const ny = Math.ceil((maxY - minY + 2 * margin) / cell);

  const mask = new Uint8Array(nx * ny);
  paint(mask, { nx, ny, origin, cell });
  const inverse = mask.map((value) => 1 - value);

  // Distancia con signo al borde: negativa dentro.
  const grid: Grid = { cell, origin: [0, 0, 0], size: [nx, ny, 1] };
  const field = distanceToMask(grid, mask);
  const inner = distanceToMask(grid, inverse);
  for (let i = 0; i < field.length; i++) {
    field[i] += mask[i] === 1 ? cell / 2 - inner[i] : -cell / 2;
    field[i] -= offset;
  }

  const loops = contours(smooth(grid, field), nx, ny).map((loop) =>
    loop.map(([x, y]): Point2 => [origin[0] + (x + 0.5) * cell, origin[1] + (y + 0.5) * cell]),
  );
  const largest = loops.reduce<Point2[]>(
    (best, loop) => (signedArea(loop) > signedArea(best) ? loop : best),
    [],
  );
  return simplify(largest, cell / 4);
}

export function signedArea(loop: readonly Point2[]): number {
  let area = 0;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    area += loop[j][0] * loop[i][1] - loop[i][0] * loop[j][1];
  }
  return area / 2;
}

/** Escribe `value` en las celdas cuyo centro cae dentro de las aristas (regla par-impar). */
function fill(
  mask: Uint8Array,
  { nx, ny, origin, cell }: Raster,
  edges: readonly Segment[],
  value: number,
): void {
  const rows = Array.from({ length: ny }, (): number[] => []);
  for (const edge of edges) {
    const [[ax, ay], [bx, by]] = edge.map(([x, y]) => [
      (x - origin[0]) / cell - 0.5,
      (y - origin[1]) / cell - 0.5,
    ]);
    const from = Math.max(0, Math.ceil(Math.min(ay, by)));
    const to = Math.min(ny - 1, Math.floor(Math.max(ay, by)));
    for (let y = from; y <= to; y++) {
      if (ay <= y !== by <= y) {
        rows[y].push(ax + ((y - ay) / (by - ay)) * (bx - ax));
      }
    }
  }
  rows.forEach((crossings, y) => {
    crossings.sort((a, b) => a - b);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const start = Math.max(0, Math.ceil(crossings[k]));
      const end = Math.min(nx - 1, Math.floor(crossings[k + 1]));
      for (let x = start; x <= end; x++) mask[x + nx * y] = value;
    }
  });
}

// Aristas de cada cuadro: 0 abajo, 1 derecha, 2 arriba, 3 izquierda. Cada caso lista
// tramos (desde, hasta) que dejan el interior a la izquierda.
const SEGMENTS: readonly (readonly number[])[] = [
  [],
  [0, 3],
  [1, 0],
  [1, 3],
  [2, 1],
  [0, 3, 2, 1],
  [2, 0],
  [2, 3],
  [3, 2],
  [0, 2],
  [1, 0, 3, 2],
  [1, 2],
  [3, 1],
  [0, 1],
  [3, 0],
  [],
];

/** Marching squares: bucles donde `field` vale 0, antihorarios si rodean un interior (< 0). */
function contours(field: Float32Array, nx: number, ny: number): Point2[][] {
  const next = new Map<number, number>();
  const position = new Map<number, Point2>();
  for (let y = 0; y < ny - 1; y++) {
    for (let x = 0; x < nx - 1; x++) {
      const i = x + nx * y;
      const corner = [field[i], field[i + 1], field[i + nx + 1], field[i + nx]];
      const code = corner.reduce((bits, value, k) => bits + (value < 0 ? 1 << k : 0), 0);
      if (code === 0 || code === 15) {
        continue;
      }
      const ids = [2 * i, 2 * (i + 1) + 1, 2 * (i + nx), 2 * i + 1];
      const cut = (a: number, b: number) => a / (a - b);
      const point = (edge: number): Point2 => {
        switch (edge) {
          case 0:
            return [x + cut(corner[0], corner[1]), y];
          case 1:
            return [x + 1, y + cut(corner[1], corner[2])];
          case 2:
            return [x + cut(corner[3], corner[2]), y + 1];
          default:
            return [x, y + cut(corner[0], corner[3])];
        }
      };
      const segments = SEGMENTS[code];
      for (let k = 0; k < segments.length; k += 2) {
        next.set(ids[segments[k]], ids[segments[k + 1]]);
        position.set(ids[segments[k]], point(segments[k]));
      }
    }
  }

  const loops: Point2[][] = [];
  while (next.size > 0) {
    const loop: Point2[] = [];
    let edge: number | undefined = next.keys().next().value;
    while (edge !== undefined && next.has(edge)) {
      loop.push(position.get(edge)!);
      const following: number = next.get(edge)!;
      next.delete(edge);
      edge = following;
    }
    loops.push(loop);
  }
  return loops;
}

/** Douglas-Peucker sobre un bucle cerrado. */
function simplify(loop: readonly Point2[], tolerance: number): Point2[] {
  if (loop.length < 4) {
    return [...loop];
  }
  const keep = new Uint8Array(loop.length);
  const middle = Math.floor(loop.length / 2);
  keep[0] = keep[middle] = 1;
  const stack: [number, number][] = [
    [0, middle],
    [middle, loop.length],
  ];
  while (stack.length > 0) {
    const [from, to] = stack.pop()!;
    const [ax, ay] = loop[from];
    const [bx, by] = loop[to % loop.length];
    const length = Math.hypot(bx - ax, by - ay) || 1;
    let worst = tolerance;
    let index = -1;
    for (let i = from + 1; i < to; i++) {
      const [x, y] = loop[i];
      const distance = Math.abs((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / length;
      if (distance > worst) {
        worst = distance;
        index = i;
      }
    }
    if (index >= 0) {
      keep[index] = 1;
      stack.push([from, index], [index, to]);
    }
  }
  return loop.filter((_, i) => keep[i] === 1);
}
