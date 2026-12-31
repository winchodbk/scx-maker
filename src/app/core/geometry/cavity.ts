import type { CylinderTool, HollowSettings } from '../models/csg.model';
import { Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { geometryFromPositions } from './mesh.utils';
import {
  type Grid,
  type IndexedMesh,
  distanceToMask,
  floodFill,
  forEachSurfaceCell,
  smooth,
  spread,
  surfaceNets,
} from './voxel-grid';

const MAX_CELLS = 8_000_000;
/** Capas de celdas bajo el plano de corte, para que la cavidad lo atraviese. */
export const ROWS_BELOW_BASE = 3;
/** Las aberturas más estrechas que esto (mm) no dejan pasar el aire al interior. */
const OPENING = 8;
/** En un fórmula hay mucho hueco estrecho que sí es exterior: deflectores, suspensión… */
const OPENING_OPEN = 3;
/** Ancho (mm) del reborde de suelo que se conserva para no comerse los bajos que se meten hacia dentro. */
const FLOOR_RIM = 3;
/** El suelo solo se busca en esta fracción inferior: más arriba hay retrovisores y alerones. */
const FLOOR_ZONE = 0.4;
/** Junto a las ruedas el techo está más alto: se busca hasta este múltiplo del radio. */
const ARCH_ZONE = 1.5;
/** Lo que haya hasta este múltiplo del radio es rueda o forro interior, no suelo. */
const WHEEL_ZONE = 1.25;

/**
 * Calcula el volumen interior que hay que restar para dejar una pared de grosor
 * uniforme. Devuelve una malla cerrada, o vacía si la pared no deja hueco.
 *
 * 1. Se marcan las celdas que toca la superficie y se inunda el aire desde fuera.
 * 2. La cavidad son las celdas a más de `thickness` del aire exterior.
 * 3. Cada vértice se ajusta con la distancia exacta a la piel: la rejilla sola
 *    se equivoca hasta en media celda.
 *
 * El aire de los pasos de rueda y el de debajo del suelo no cuenta como exterior:
 * así desaparecen sus paredes interiores y la carrocería queda abierta por abajo.
 */
export function buildCavity(
  body: Float32Array,
  { thickness, baseHeight }: HollowSettings,
  arches: readonly CylinderTool[],
): Float32Array<ArrayBuffer> {
  const grid = createGrid(body, thickness / 2, baseHeight);
  const [nx, ny, nz] = grid.size;
  const outside = findOutside(grid, body, thickness, arches);

  // Positivo dentro de la cavidad. El aire detectado empieza, de media, a tres
  // cuartos de celda de la superficie real (medido con modelos reales).
  const field = smooth(grid, distanceToMask(grid, outside));
  const wall = thickness + grid.cell * 0.75;
  for (let i = 0; i < field.length; i++) {
    field[i] -= wall;
  }

  // Los huecos sin salida por abajo quedarían atrapados: se dejan macizos.
  const reachable = floodFill(
    grid,
    (_x, y, _z, i) => y === ROWS_BELOW_BASE && field[i] > 0,
    (i, y) => y >= ROWS_BELOW_BASE && field[i] > 0,
  );
  for (let z = 0; z < nz; z++) {
    for (let y = ny - 1; y >= 0; y--) {
      for (let x = 0; x < nx; x++) {
        const i = x + nx * (y + ny * z);
        const border = x === 0 || z === 0 || x === nx - 1 || z === nz - 1 || y === ny - 1;
        if (y === 0 || border) {
          field[i] = -wall; // La malla debe cerrarse dentro de la rejilla.
        } else if (y < ROWS_BELOW_BASE) {
          field[i] = field[i + nx];
        } else if (field[i] > 0 && reachable[i] === 0) {
          field[i] = -grid.cell / 2;
        }
      }
    }
  }
  const cavity = surfaceNets(grid, field);
  refineWall(cavity, outerSkin(grid, body, outside), grid.cell, thickness, baseHeight);
  return expand(cavity);
}

/**
 * Aire exterior. No entra por las aberturas pequeñas (tomas de aire, bocas de radiador):
 * muchos modelos son huecos o simples láminas y todo su interior parecería la calle.
 */
export function findOutside(
  grid: Grid,
  body: Float32Array,
  thickness: number,
  arches: readonly CylinderTool[],
): Uint8Array {
  const [nx, ny, nz] = grid.size;
  const surface = new Uint8Array(nx * ny * nz);
  forEachSurfaceCell(grid, body, (cell) => (surface[cell] = 1));

  const closed = surface.slice();
  // Las ruedas descubiertas no están dentro de ningún hueco.
  const wells = arches.filter(({ mount }) => mount !== 'open');
  // Un fórmula no se abre por abajo: solo cede el sitio de la mecánica.
  const isOpen = arches.length > 0 && wells.length === 0;
  const opening = isOpen ? OPENING_OPEN : OPENING;
  if (!isOpen) closeFloor(grid, surface, wells, closed);
  const highest = wells.some(({ mount, inner = 0 }) => mount === 'covered' || inner > 1)
    ? tops(grid, surface)
    : null;
  wells.forEach((arch) => closeArch(grid, arch, thickness, highest, closed));

  const toWall = distanceToMask(grid, closed);
  const isAir = (i: number, y: number) => y >= ROWS_BELOW_BASE && closed[i] === 0;
  // Un valle estrecho entre la cabina y una aleta está al aire aunque no llegue a `opening`.
  const sky = new Uint8Array(closed.length);
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      for (let y = ny - 1; y >= 0; y--) {
        const i = x + nx * (y + ny * z);
        if (!isAir(i, y)) break;
        sky[i] = 1;
      }
    }
  }
  const outside = floodFill(
    grid,
    (x, y, z, i) => {
      const border = x === 0 || z === 0 || x === nx - 1 || z === nz - 1 || y === ny - 1;
      return border && isAir(i, y);
    },
    (i, y) =>
      isAir(i, y) && (toWall[i] > opening / 2 || (sky[i] === 1 && toWall[i] > OPENING_OPEN / 2)),
  );
  // Se recupera el aire pegado a la piel, que queda más cerca que ese límite.
  spread(grid, outside, Math.ceil((0.75 * opening) / grid.cell), isAir);
  return outside;
}

/** Triángulos del modelo en contacto con el aire exterior. */
export function outerSkin(
  grid: Grid,
  body: Float32Array,
  outside: Uint8Array,
): Float32Array<ArrayBuffer> {
  const [nx, ny] = grid.size;
  const steps = [1, -1, nx, -nx, nx * ny, -nx * ny];
  const exposed = new Uint8Array(body.length / 9);
  forEachSurfaceCell(grid, body, (cell, triangle) => {
    if (steps.some((step) => outside[cell + step] === 1)) {
      exposed[triangle / 9] = 1;
    }
  });
  return Float32Array.from(body.filter((_, i) => exposed[Math.floor(i / 9)] === 1));
}

/** Desplaza los vértices de la cavidad para que la pared mida justo `thickness`. */
function refineWall(
  { vertices }: IndexedMesh,
  skin: Float32Array<ArrayBuffer>,
  cell: number,
  thickness: number,
  baseHeight: number,
): void {
  if (skin.length === 0) {
    return;
  }
  const bvh = new MeshBVH(geometryFromPositions(skin));
  const point = new Vector3();
  const hit = { point: new Vector3(), distance: 0, faceIndex: 0 };
  for (let i = 0; i < vertices.length; i += 3) {
    // Bajo el plano de corte no hay piel: se prolonga la pared en vertical.
    const below = vertices[i + 1] < baseHeight;
    point.set(vertices[i], below ? baseHeight : vertices[i + 1], vertices[i + 2]);
    // Los vértices que limitan con un paso de rueda no tienen piel a esa distancia.
    if (!bvh.closestPointToPoint(point, hit, 0, thickness + 2 * cell)) {
      continue;
    }
    const error = hit.distance - thickness;
    if (hit.distance > 0 && Math.abs(error) < 0.8 * cell) {
      const step = error / hit.distance;
      vertices[i] += (hit.point.x - point.x) * step;
      vertices[i + 1] += below ? 0 : (hit.point.y - point.y) * step;
      vertices[i + 2] += (hit.point.z - point.z) * step;
    }
  }
}

export function expand({ vertices, faces }: IndexedMesh): Float32Array<ArrayBuffer> {
  const out = new Float32Array(faces.length * 3);
  for (let i = 0; i < faces.length; i++) {
    out.set(vertices.subarray(faces[i] * 3, faces[i] * 3 + 3), i * 3);
  }
  return out;
}

/** Rejilla que abarca el modelo por encima de `baseHeight`, con aire de sobra alrededor. */
export function createGrid(body: Float32Array, finest: number, baseHeight: number): Grid {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < body.length; i++) {
    min[i % 3] = Math.min(min[i % 3], body[i]);
    max[i % 3] = Math.max(max[i % 3], body[i]);
  }
  min[1] = baseHeight;
  const extent = max.map(
    (value, axis) => Math.max(value - min[axis], 0) + (axis === 1 ? 1 : 2) * (OPENING / 2),
  );
  const cell = Math.max(finest, Math.cbrt((extent[0] * extent[1] * extent[2]) / MAX_CELLS));
  const count = (axis: number, padding: number) => Math.ceil(extent[axis] / cell) + padding;
  const side = OPENING / 2 + 2 * cell;
  return {
    cell,
    // El pico evita que, en un coche simétrico, queden vértices justo en el plano medio.
    origin: [
      min[0] - side - 0.137 * cell,
      baseHeight - ROWS_BELOW_BASE * cell,
      min[2] - side - 0.137 * cell,
    ],
    size: [count(0, 4), count(1, ROWS_BELOW_BASE + 2), count(2, 4)],
  };
}

/** Distancia de una celda al eje de la rueda, en el plano perpendicular a él. */
function alongFrom({ cell, origin }: Grid, arch: CylinderTool, x: number, z: number): number {
  return arch.carAxis === 'x'
    ? origin[0] + (x + 0.5) * cell - arch.center.x
    : origin[2] + (z + 0.5) * cell - arch.center.z;
}

/**
 * Cierra el aire que hay bajo el suelo y bajo el techo de los pasos de rueda,
 * salvo cerca del contorno del coche en planta. Las ruedas del modelo se ignoran.
 */
function closeFloor(
  grid: Grid,
  surface: Uint8Array,
  arches: readonly CylinderTool[],
  closed: Uint8Array,
): void {
  const { cell, origin, size } = grid;
  const [nx, ny, nz] = size;
  const row = (height: number) => Math.min(ny, Math.ceil((height - origin[1]) / cell));
  const floorTop = ROWS_BELOW_BASE + (ny - ROWS_BELOW_BASE) * FLOOR_ZONE;
  const lowest = new Int32Array(nx * nz);
  const empty = new Uint8Array(nx * nz);
  const top = new Float32Array(nx * nz);

  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      const column = x + nx * z;
      top[column] = floorTop;
      // Tramo que ocupa la rueda en esta columna.
      let wheelFrom = 0;
      let wheelTo = 0;
      for (const arch of arches) {
        const along = Math.abs(alongFrom(grid, arch, x, z));
        const radius = arch.diameter / 2;
        if (along < radius * ARCH_ZONE) {
          top[column] = Math.max(floorTop, row(arch.center.y + radius * ARCH_ZONE));
        }
        const wheel = radius * WHEEL_ZONE;
        if (along < wheel) {
          const half = Math.sqrt(wheel * wheel - along * along);
          wheelFrom = row(arch.center.y - half);
          wheelTo = row(arch.center.y + half);
        }
      }
      let y = ROWS_BELOW_BASE;
      while (y < ny && ((y >= wheelFrom && y < wheelTo) || surface[x + nx * (y + ny * z)] === 0)) {
        y++;
      }
      lowest[column] = y;
      empty[column] = y === ny ? 1 : 0;
    }
  }

  const toContour = distanceToMask({ cell, origin: [0, 0, 0], size: [nx, 1, nz] }, empty);
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      const column = x + nx * z;
      if (toContour[column] > FLOOR_RIM) {
        for (let y = ROWS_BELOW_BASE; y < Math.min(lowest[column], top[column]); y++) {
          closed[x + nx * (y + ny * z)] = 1;
        }
      }
    }
  }
}

/** Fila más alta con superficie en cada columna; -1 si no hay ninguna. */
function tops({ size: [nx, ny, nz] }: Grid, surface: Uint8Array): Int32Array {
  const highest = new Int32Array(nx * nz).fill(-1);
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        if (surface[x + nx * (y + ny * z)] === 1) highest[x + nx * z] = y;
      }
    }
  }
  return highest;
}

/** Tapa el paso de rueda para que el aire no entre por él hacia el interior. */
function closeArch(
  grid: Grid,
  arch: CylinderTool,
  thickness: number,
  highest: Int32Array | null,
  closed: Uint8Array,
): void {
  const { cell, origin, size } = grid;
  const across = arch.carAxis === 'x' ? 2 : 0;
  // Carenada: solo hasta la cara de la rueda y solo bajo la aleta, que se conserva. En un
  // paso de rueda pasa lo mismo con el capó que hay entre las dos ruedas.
  const isCovered = arch.mount === 'covered';
  const inner = arch.inner ?? 0;
  const [nx, ny, nz] = size;
  // Con margen, por si el cilindro no cubre del todo el hueco original.
  const radius = arch.diameter / 2 + thickness / 2;
  for (let z = 0; z < nz; z++) {
    for (let y = ROWS_BELOW_BASE; y < ny; y++) {
      const dy = origin[1] + (y + 0.5) * cell - arch.center.y;
      for (let x = 0; x < nx; x++) {
        const along = alongFrom(grid, arch, x, z);
        if (along * along + dy * dy < radius * radius) {
          if (highest && (isCovered || inner > 1)) {
            const at = origin[across] + ((across === 0 ? x : z) + 0.5) * cell;
            const off = Math.abs(at - (across === 0 ? arch.center.x : arch.center.z));
            const isUnderSkin = y <= highest[x + nx * z];
            if (isCovered ? off > arch.length / 2 || !isUnderSkin : off < inner && !isUnderSkin) {
              continue;
            }
          }
          closed[x + nx * (y + ny * z)] = 1;
        }
      }
    }
  }
}
