import {
  BoxGeometry,
  type BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Shape,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three';
import type { InteriorResult } from '../models/csg.model';
import type { InteriorSettings } from '../models/extras.model';
import type { Point2 } from '../models/piece.model';
import { type Brush, brush, intersect, soupBrush, subtract, union } from './brushes';
import { quarterTurns, slice, turn } from './car-axes';
import { FIGURE_HEIGHT, STEERING, buildFigure } from './driver';
import { cleanSoup, geometryFromPositions, toTriangleSoup } from './mesh.utils';
import { keepLargestPart } from './loose-parts';
import { containsPoint, offsetOutline, traceSections } from './outline';
import { Skin } from './skin';

const TRAY = 1.2;
/** Holgura con la carrocería; la cavidad no es perfectamente lisa. */
const GAP = 0.5;
/** Del centro del piloto a la cara del salpicadero, a 1:32. */
const DASH = 12.3;
/** Puntos altos de la figura (x, y, z) que tienen que caber bajo el techo. */
const HEADROOM = [
  [0, 11.5, 0],
  [2.4, 10.4, 0.5],
  [-2.4, 10.4, 0.5],
  [0, 10.5, 4.9],
  [0, 9.6, -3.4],
] as const;

/**
 * Bandeja con salpicadero, volante y asientos, y un busto de piloto aparte. Se mete
 * desde abajo hasta que topa con los costados y tapa el motor. `posts` son los
 * volúmenes que tienen que poder atravesarla: torretas de los tornillos y luces.
 */
export function buildInterior(
  cavity: Float32Array<ArrayBuffer>,
  settings: InteriorSettings,
  posts: readonly Float32Array<ArrayBuffer>[],
): InteriorResult {
  const turns = quarterTurns(settings);
  const local = turn(cavity, turns);
  const back = (part: Brush) => turn(toTriangleSoup(part.geometry), 4 - turns);
  const top = settings.trayTop;
  const none = (reason: string) => ({ tray: new Float32Array(), driver: null, warnings: [reason] });
  if (top - TRAY < settings.motorTop + 0.3) {
    return none('El interior no cabe: las lunas quedan demasiado cerca del motor.');
  }

  // La sección de arriba deja fuera el capó y el maletero.
  const outline = traceSections(
    [0.1, TRAY, TRAY + 1.5].map((height) => slice(local, top - TRAY + height)),
    [],
    -GAP,
  );
  const zs = outline.map(([, z]) => z);
  const [rear, front] = [Math.min(...zs), Math.max(...zs)];
  if (outline.length < 3 || front - rear < 20) {
    return none('El interior no cabe en este coche.');
  }

  const inside = new Skin(geometryFromPositions(local));
  const roofAt = (x: number, z: number): number => {
    const hit = inside.raycast(new Vector3(x, top + 0.05, z), new Vector3(0, 1, 0));
    return hit ? hit.point.y - top : 0;
  };
  // El piloto mira a +Z: su izquierda es +X.
  const side = settings.driverSide === 'left' ? 1 : -1;
  const middle = outline.reduce((widest, [x]) => Math.max(widest, Math.abs(x)), 0);
  const seatX = middle * 0.45;
  const spots = Array.from({ length: Math.floor((front - rear) * 2) }, (_, i) => front - i / 2);
  const highest = Math.max(0, ...spots.map((z) => roofAt(side * seatX, z)));
  const u = Math.min(settings.scale, (highest * 0.93 - 0.8) / FIGURE_HEIGHT);
  const isPair = settings.figure === 'rallyPair';
  const seats = isPair ? [side * seatX, -side * seatX] : [side * seatX];
  const blocks = posts.map((post) => bounds(turn(post, turns)));
  const fits = (z: number) =>
    seats.every(
      (x) =>
        HEADROOM.every(([dx, y, dz]) => roofAt(x + dx * u, z + dz * u) > y * u + 0.5) &&
        blocks.every(
          ({ min, max }) =>
            min[0] > x + 6.7 * u ||
            max[0] < x - 6.7 * u ||
            min[2] > z + 9 * u ||
            max[2] < z - 4.5 * u,
        ),
    );
  // Lo más cerca del parabrisas que deja el techo; si no, bajo su parte más alta.
  const reachable = spots.filter((z) => z < front - (DASH + 4.5) * u && z > rear + 6 * u);
  const driverZ =
    reachable.find(fits) ??
    spots.find((z) => roofAt(side * seatX, z) > highest * 0.93) ??
    (front + rear) / 2;

  const plate = prism(outline, top - TRAY, top);
  const holes = posts.map((post, i) => around(turn(post, turns), 0.4 + 0.013 * i));
  if (u < settings.scale * 0.45) {
    return {
      tray: back(subtract(plate, ...holes)),
      driver: null,
      warnings: ['El techo es muy bajo para el piloto: el interior sale solo con la bandeja.'],
    };
  }

  const place = (geometry: BufferGeometry, x: number, y: number, z: number) =>
    brushOf(geometry.scale(u, u, u).translate(x, top + y * u, driverZ + z * u));
  const seat = (x: number) => [
    place(new BoxGeometry(9, 9, 2).rotateX(-0.12), x, 1.1, -5.2),
    place(new BoxGeometry(5, 3.4, 1.6).rotateX(-0.12), x, 6.4, -5.9),
  ];
  const [cushion, ...others] = [...seat(seatX), ...seat(-seatX)];
  const details = union(
    cushion,
    ...others,
    place(
      new TorusGeometry(STEERING.radius, 0.75, 12, 40).rotateX(STEERING.tilt),
      side * seatX,
      STEERING.y,
      STEERING.z,
    ),
    place(
      new CylinderGeometry(0.9, 0.9, 5, 20).rotateX(Math.PI / 2),
      side * seatX,
      STEERING.y - 0.1,
      11,
    ),
    ...dashboard(outline, roofAt, driverZ + DASH * u, front, 3 * u).map(({ geometry }) =>
      brushOf(geometry.translate(0, top, 0)),
    ),
  );
  // Nada puede tocar las pestañas de las lunas ni asomar por debajo.
  const limits = prism(offsetOutline(outline, -1.4), top - TRAY / 2, top + 40);
  const tray = subtract(union(plate, intersect(details, limits)), ...holes);

  const x = side * seatX;
  const seated = (kind: Parameters<typeof buildFigure>[0], at: number) =>
    toTriangleSoup(
      place(geometryFromPositions(toTriangleSoup(buildFigure(kind).geometry)), at, 0, 0).geometry,
    );
  // El piloto se imprime aparte del volante: donde coinciden, manda el volante.
  const rim = place(
    new TorusGeometry(STEERING.radius, 1, 12, 40).rotateX(STEERING.tilt),
    x,
    STEERING.y,
    STEERING.z,
  );
  const pilot = toTriangleSoup(
    subtract(soupBrush(seated(isPair ? 'rally' : settings.figure, x)), rim).geometry,
  );
  const figures = [keepLargestPart(pilot), ...(isPair ? [seated('codriver', -x)] : [])];
  const driver = figures.flatMap((positions) => Array.from(turn(positions, 4 - turns)));
  return {
    tray: back(tray),
    driver: Float32Array.from(driver),
    warnings: containsPoint(outline, [x, driverZ]) ? [] : ['El piloto queda fuera de la bandeja.'],
  };
}

/**
 * Piloto de un fórmula, colocado en el habitáculo del modelo: el hueco a cielo abierto que hay
 * entre los dos ejes. `obstacles` es la mecánica, que manda sobre la figura.
 */
export function buildFormulaDriver(
  body: Float32Array<ArrayBuffer>,
  settings: InteriorSettings,
  axles: readonly [rear: number, front: number],
  obstacles: readonly Float32Array<ArrayBuffer>[],
): InteriorResult {
  const turns = quarterTurns(settings);
  const local = turn(body, turns);
  const skin = new Skin(geometryFromPositions(local));
  const topAt = (x: number, z: number) =>
    skin.raycast(new Vector3(x, 500, z), new Vector3(0, -1, 0))?.point.y ?? 0;
  const none = (reason: string) => ({ tray: new Float32Array(), driver: null, warnings: [reason] });
  const u = settings.scale;

  // Donde el centro queda claramente más bajo que los dos bordes.
  let best = { from: 0, to: 0, edge: 0 };
  let from: number | null = null;
  let edge = 0;
  for (let z = axles[0]; z <= axles[1]; z += 0.5) {
    const sides = [-1, 1].map((side) =>
      Math.max(...[4, 5, 6, 7, 8, 9].map((x) => topAt(side * x * u, z))),
    );
    const isOpen = topAt(0.013, z) < Math.min(...sides) - 2.5 * u;
    if (isOpen) {
      from ??= z;
      edge = Math.max(edge, Math.min(...sides));
      if (z - from > best.to - best.from) best = { from, to: z, edge };
    } else {
      from = null;
      edge = 0;
    }
  }
  if (best.to - best.from < 10 * u) {
    return none('No he encontrado un habitáculo libre para el piloto: puede que ya traiga uno.');
  }
  // Los hombros, a ras del borde; la espalda, contra el fondo del habitáculo.
  const z = best.from + 4.6 * u;
  const y = best.edge - 4.6 * u;
  const figure = buildFigure('formula').geometry.clone().scale(u, u, u).translate(0.011, y, z);
  const cutters = obstacles.map((part, i) => soupBrush(grown(turn(part, turns), i)));
  const fitted = subtract(brushOf(figure), soupBrush(local), ...cutters);
  const driver = keepLargestPart(toTriangleSoup(fitted.geometry));
  return driver.length === 0
    ? none('El piloto no cabe en el habitáculo.')
    : { tray: new Float32Array(), driver: turn(driver, 4 - turns), warnings: [] };
}

/** Desplaza un pelo cada pieza, para que no queden caras a ras. */
const grown = (positions: Float32Array<ArrayBuffer>, i: number) =>
  positions.map((value) => value + 0.007 * (i + 1));

const brushOf = (geometry: BufferGeometry) => soupBrush(cleanSoup(geometry));

/**
 * Salpicadero de lado a lado: baja hacia el morro siguiendo la inclinación del parabrisas,
 * hasta su base. Alturas medidas desde la bandeja.
 */
function dashboard(
  outline: readonly Point2[],
  roofAt: (x: number, z: number) => number,
  from: number,
  to: number,
  height: number,
): Brush[] {
  const middle = Math.max(...outline.map(([x]) => Math.abs(x)));
  const inner = offsetOutline(outline, -1.4);
  const steps = Math.max(2, Math.ceil(to - from));
  const profile: Point2[] = [];
  for (let i = 0; i <= steps; i++) {
    const z = from + ((to - from) * i) / steps;
    const roofs = [-0.9, -0.6, -0.3, 0.01, 0.3, 0.6, 0.9]
      .map((k) => k * middle)
      .filter((x) => containsPoint(inner, [x, z]))
      .map((x) => roofAt(x, z));
    if (roofs.length === 0) break;
    const y = Math.min(height, ...roofs.map((roof) => roof - 0.8));
    if (y < 0.4) break;
    profile.push([z, y]);
  }
  if (profile.length < 2) {
    return [];
  }
  const [first, last] = [profile[0][0], profile[profile.length - 1][0]];
  const shape = new Shape(
    [...profile, [last, -TRAY / 3] as const, [first, -TRAY / 3] as const].map(
      ([z, y]) => new Vector2(-z, y),
    ),
  );
  const width = 2.2 * middle;
  // Extruido en Z y girado: X del dibujo pasa a -Z.
  return [
    brush(
      new ExtrudeGeometry(shape, { depth: width, bevelEnabled: false })
        .translate(0, 0, -width / 2)
        .rotateY(Math.PI / 2),
    ),
  ];
}

/** Prisma vertical a partir de su planta (x, z). */
function prism(outline: readonly Point2[], from: number, to: number): Brush {
  const shape = new Shape(outline.map(([x, z]) => new Vector2(x, -z)));
  const geometry = new ExtrudeGeometry(shape, { depth: to - from, bevelEnabled: false });
  return brush(geometry.rotateX(-Math.PI / 2).translate(0, from, 0));
}

function bounds(post: Float32Array) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < post.length; i++) {
    min[i % 3] = Math.min(min[i % 3], post[i]);
    max[i % 3] = Math.max(max[i % 3], post[i]);
  }
  return { min, max };
}

/** Caja que envuelve un obstáculo con holgura; cada una distinta, para que no queden a ras. */
function around(post: Float32Array, gap: number): Brush {
  const { min, max } = bounds(post);
  const size = min.map((low, k) => max[k] - low + 2 * gap);
  const [x, y, z] = min.map((low, k) => (low + max[k]) / 2);
  return brush(new BoxGeometry(size[0], size[1], size[2]).translate(x, y, z));
}
