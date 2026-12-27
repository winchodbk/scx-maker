import { DoubleSide, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { Axis, LengthAxis, WheelMount } from '../models/car.model';
import { geometryFromPositions, restOnFloor, rotate90, toTriangleSoup } from './mesh.utils';

/** Rueda o paso de rueda vistos de lado, en unidades del modelo. */
export interface DetectedAxle {
  /** Posición del centro en el eje largo. */
  readonly position: number;
  readonly height: number;
  /** Diámetro del paso de rueda. */
  readonly archDiameter: number;
  readonly mount: WheelMount;
  /** Distancia del plano central a las caras de la rueda, o `null` si el modelo no trae ruedas. */
  readonly faces: { readonly inner: number; readonly outer: number } | null;
}

export interface DetectedCar {
  /** Si las medidas salen de las ruedas del modelo o de los huecos que dejan. */
  readonly from: 'wheels' | 'arches';
  /** Por orden de posición en el eje largo. */
  readonly axles: readonly [DetectedAxle, DetectedAxle];
  /** Altura de los bajos entre los dos ejes. */
  readonly sill: number;
  /** Sentido probable del morro en el eje largo. */
  readonly forward: 1 | -1;
}

interface Circle {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  /** Error medio del ajuste, como fracción del radio. */
  readonly error: number;
}
type Sample = readonly [number, number];

const SAMPLES = 1200;
/** Límites razonables, como fracción del largo del coche. */
const WHEEL_RADIUS = [0.04, 0.12] as const;
const ARCH_RADIUS = [0.05, 0.14] as const;
const WHEELBASE = [0.4, 0.8] as const;
/** Paso de rueda respecto al neumático cuando no se puede medir. */
const DEFAULT_ARCH = 1.2;
/** Una aleta que baja por delante de la rueda hasta esta fracción del radio la carena. */
const COVERED = 0.9;

/** Giros de 90° que ponen vertical (+Y) cada una de las seis direcciones. */
const TO_UPRIGHT: Record<Axis, readonly [positive: readonly Axis[], negative: readonly Axis[]]> = {
  x: [['z'], ['z', 'z', 'z']],
  y: [[], ['x', 'x']],
  z: [['x', 'x', 'x'], ['x']],
};

const turnAll = (positions: Float32Array<ArrayBuffer>, turns: readonly Axis[]) =>
  turns.reduce((turned, axis) => rotate90(turned, axis), positions);

/**
 * Apoya el coche sobre sus ruedas con el largo en X. Prueba las cuatro posturas
 * posibles y se queda con la que muestra dos ruedas; si ninguna lo hace, con la
 * medida más pequeña en vertical.
 */
export function standUp(positions: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> {
  const { size } = bounds(positions);
  const order = ([0, 1, 2] as const).slice().sort((a, b) => size[a] - size[b]);
  const [low, middle] = order.map((k) => (['x', 'y', 'z'] as const)[k]);

  const postures = [low, middle].flatMap((axis) =>
    TO_UPRIGHT[axis].map((turns) => {
      const turned = turnAll(positions, turns);
      const { size: after } = bounds(turned);
      return after[2] > after[0] ? rotate90(turned, 'y') : turned;
    }),
  );
  // Las ruedas son una prueba más fiable que los arcos. Con igualdad, gana la más baja.
  const views = postures.map((posture) => sideView(rest(posture)));
  for (const find of [findWheels, findArches]) {
    const found = views.findIndex((view) => find(view) !== null);
    if (found >= 0) return postures[found];
  }
  // Sin pistas para saber dónde está el techo, se respeta el sentido del archivo.
  return postures[0];
}

/** Busca los ejes de un coche ya apoyado en Y = 0 y centrado en X/Z. */
export function detectCar(
  positions: Float32Array<ArrayBuffer>,
  lengthAxis: LengthAxis,
): DetectedCar | null {
  const view = sideView(lengthAxis === 'x' ? positions : rotate90(positions, 'y'));
  const wheels = findWheels(view);
  const circles = wheels ?? findArches(view);
  if (!circles) {
    return null;
  }
  const skin = wheels && new MeshBVH(geometryFromPositions(view.positions.slice()));
  const axles = circles.map((circle): DetectedAxle => {
    const place = { position: circle.x, height: circle.y };
    if (!skin) {
      return { ...place, archDiameter: 2 * circle.r, mount: 'arch', faces: null };
    }
    const faces = wheelFaces(skin, circle, view.halfWidth);
    const mount = faces ? wheelMount(skin, circle, faces, view.halfWidth) : 'arch';
    const arch =
      mount === 'arch' ? measureArch(skin, circle, view.halfWidth) : circle.r * DEFAULT_ARCH;
    return { ...place, archDiameter: 2 * arch, mount, faces };
  });
  // Al girar en Y, +Z pasa a +X: las posiciones valen igual para los dos ejes.
  return {
    from: wheels ? 'wheels' : 'arches',
    axles: [axles[0], axles[1]],
    sill: sillHeight(view, circles),
    forward: view.cabin > 0 ? -1 : 1,
  };
}

interface SideView {
  readonly positions: Float32Array<ArrayBuffer>;
  readonly length: number;
  readonly halfWidth: number;
  /** Altura más baja del coche en cada punto del largo. */
  readonly bottom: readonly Sample[];
  /** Lo mismo, solo con los costados: ahí se ven los pasos de rueda. */
  readonly flank: readonly Sample[];
  /** Silueta inferior sin la parte central, que puede tapar las ruedas con el suelo o un pie. */
  readonly sides: readonly Sample[];
  /** Centro de la parte alta (techo y alerón) respecto al centro del coche. */
  readonly cabin: number;
}

/** Silueta lateral de un coche con el largo en X. */
function sideView(positions: Float32Array<ArrayBuffer>): SideView {
  const { size } = bounds(positions);
  const [length, height, width] = size;
  const halfWidth = width / 2;
  const at = (i: number) => ((i + 0.5) / SAMPLES - 0.5) * length;
  const bottom = new Float64Array(SAMPLES).fill(Infinity);
  const flank = new Float64Array(SAMPLES).fill(Infinity);
  const sides = new Float64Array(SAMPLES).fill(Infinity);
  const top = new Float64Array(SAMPLES).fill(-Infinity);

  // El punto más bajo de un triángulo en cada X está siempre en una de sus aristas.
  for (let t = 0; t < positions.length; t += 9) {
    for (let k = 0; k < 3; k++) {
      let a = t + k * 3;
      let b = t + ((k + 1) % 3) * 3;
      if (positions[a] > positions[b]) [a, b] = [b, a];
      const [ax, ay, az] = [positions[a], positions[a + 1], positions[a + 2]];
      const [dx, dy, dz] = [positions[b] - ax, positions[b + 1] - ay, positions[b + 2] - az];
      const first = Math.max(0, Math.ceil((ax / length + 0.5) * SAMPLES - 0.5));
      const last = Math.min(SAMPLES - 1, Math.floor(((ax + dx) / length + 0.5) * SAMPLES - 0.5));
      for (let i = first; i <= last; i++) {
        const s = dx > 0 ? (at(i) - ax) / dx : 0;
        const y = ay + dy * s;
        if (y < bottom[i]) bottom[i] = y;
        if (y > top[i]) top[i] = y;
        const across = Math.abs(az + dz * s) / halfWidth;
        if (y < flank[i] && across > 0.8) flank[i] = y;
        if (y < sides[i] && across > 0.72) sides[i] = y;
      }
    }
  }

  const high = Array.from(top, (y, i) => (y > height * 0.85 ? at(i) : NaN)).filter(
    (x) => !Number.isNaN(x),
  );
  const samples = (line: Float64Array) =>
    Array.from(line, (y, i): Sample => [at(i), y]).filter(([, y]) => Number.isFinite(y));
  return {
    positions,
    length,
    halfWidth,
    bottom: samples(bottom),
    flank: samples(flank),
    sides: samples(sides),
    cabin: high.reduce((sum, x) => sum + x, 0) / Math.max(high.length, 1),
  };
}

/** Los dos apoyos en el suelo que tienen forma de rueda. */
function findWheels({ bottom, sides, length }: SideView): [Circle, Circle] | null {
  return wheelsIn(bottom, length) ?? wheelsIn(sides, length);
}

function wheelsIn(bottom: readonly Sample[], length: number): [Circle, Circle] | null {
  for (const level of [0.008, 0.015, 0.025]) {
    const circles = groups(bottom, ([, y]) => y < level * length).flatMap((group) => {
      const circle = fitWheel(bottom, group);
      return circle && isWithin(circle.r / length, WHEEL_RADIUS) && circle.error < 0.03
        ? [circle]
        : [];
    });
    const pair = pickPair(circles, length);
    // Una rueda llega al suelo; un arco de la carrocería, no.
    if (pair?.every(({ y, r }) => Math.abs(y - r) < 0.02 * length)) return pair;
  }
  return null;
}

function fitWheel(bottom: readonly Sample[], contact: readonly Sample[]): Circle | null {
  let circle = fitCircle(contact);
  // El primer ajuste solo ve la parte de abajo: se amplía al arco que sigue el mismo círculo.
  for (let pass = 0; circle && pass < 4; pass++) {
    const { x, y, r }: Circle = circle;
    const arc = bottom.filter(
      ([px, py]) => py < y - r * 0.35 && Math.abs(Math.hypot(px - x, py - y) - r) < r * 0.05,
    );
    circle = arc.length >= contact.length / 2 ? fitCircle(arc) : null;
  }
  return circle;
}

/** Los dos arcos que se abren en los costados cuando el modelo no trae ruedas. */
function findArches(view: SideView): [Circle, Circle] | null {
  const { flank, length } = view;
  const middle = flank.filter(([x]) => Math.abs(x) < length * 0.12).map(([, y]) => y);
  if (middle.length === 0) {
    return null;
  }
  const sill = median(middle);
  // Los voladizos también suben: con el umbral bajo pueden quedar unidos a un arco.
  for (const level of [0.015, 0.03, 0.045, 0.06]) {
    const circles = groups(flank, ([, y]) => y > sill + level * length).flatMap((group) => {
      const circle = fitCircle(group);
      return circle &&
        isWithin(circle.r / length, ARCH_RADIUS) &&
        circle.error < 0.06 &&
        group[0][0] < circle.x &&
        group[group.length - 1][0] > circle.x &&
        // El arco se abre hacia abajo: su punto más alto está en el centro.
        group[Math.floor(group.length / 2)][1] > circle.y
        ? [circle]
        : [];
    });
    const pair = pickPair(circles, length);
    if (pair) return pair;
  }
  return null;
}

/** La pareja más separada de entre las que tienen una batalla razonable. */
function pickPair(circles: readonly Circle[], length: number): [Circle, Circle] | null {
  let best: [Circle, Circle] | null = null;
  for (const a of circles) {
    for (const b of circles) {
      const similar = Math.max(a.r, b.r) < 1.4 * Math.min(a.r, b.r);
      if (
        similar &&
        isWithin((b.x - a.x) / length, WHEELBASE) &&
        (!best || b.x - a.x > best[1].x - best[0].x)
      ) {
        best = [a, b];
      }
    }
  }
  return best;
}

/** Caras interior y exterior de la rueda, mirando desde el suelo dónde hay banda de rodadura. */
function wheelFaces(skin: MeshBVH, { x, y, r }: Circle, halfWidth: number) {
  const step = 0.03 * r;
  const isTyre = (z: number) => {
    const hits = [-1, 1].map((side) => {
      const from = new Vector3(x, y - 2 * r, side * z);
      return skin.raycastFirst(new Ray(from, new Vector3(0, 1, 0)), DoubleSide);
    });
    return hits.some((hit) => hit && Math.abs(hit.point.y - (y - r)) < 0.12 * r);
  };
  let outer = halfWidth * 1.02;
  while (outer > 0 && !isTyre(outer)) outer -= step;
  let inner = outer;
  while (inner > 0 && isTyre(inner - step)) inner -= step;
  // El hombro redondeado queda fuera del margen por los dos lados.
  return outer - inner > 0.1 * r ? { inner: inner - 2 * step, outer: outer + step } : null;
}

function wheelMount(
  skin: MeshBVH,
  { x, y, r }: Circle,
  { inner, outer }: { readonly inner: number; readonly outer: number },
  halfWidth: number,
): WheelMount {
  // Junto a la cara exterior: más adentro puede no haber nada encima aunque haya aleta.
  const across = outer - (outer - inner) * 0.15;
  let roofed = 0;
  let rays = 0;
  const covers: number[] = [];
  for (const side of [-1, 1]) {
    for (let degrees = 70; degrees <= 110; degrees += 5) {
      const angle = (degrees * Math.PI) / 180;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      rays++;
      const top = new Vector3(x + r * 1.04 * cos, y + r * 1.04 * sin, side * across);
      const roof = skin.raycastFirst(new Ray(top, new Vector3(0, 1, 0)), DoubleSide);
      if (roof && roof.distance < r * 1.2) roofed++;
      // Hasta dónde baja la carrocería por delante de la rueda, como fracción del radio.
      let cover = 1;
      for (let part = 0.98; part > 0; part -= 0.04) {
        const from = new Vector3(x + r * part * cos, y + r * part * sin, side * halfWidth * 1.1);
        const first = skin.raycastFirst(new Ray(from, new Vector3(0, 0, -side)), DoubleSide);
        if (!first || Math.abs(first.point.z) < outer + 0.02 * r) break;
        cover = part;
      }
      covers.push(cover);
    }
  }
  if (roofed < rays / 2) {
    return 'open';
  }
  return median(covers) < COVERED ? 'covered' : 'arch';
}

/** Radio del hueco: desde el neumático hacia arriba hasta tocar la aleta. */
function measureArch(skin: MeshBVH, wheel: Circle, halfWidth: number): number {
  const radii: number[] = [];
  for (let degrees = 30; degrees <= 150; degrees += 5) {
    const angle = (degrees * Math.PI) / 180;
    const direction = new Vector3(Math.cos(angle), Math.sin(angle), 0);
    let nearest = Infinity;
    for (const side of [-1, 1]) {
      for (let depth = 0.8; depth < 1; depth += 0.02) {
        const start = new Vector3(wheel.x, wheel.y, side * depth * halfWidth);
        start.addScaledVector(direction, wheel.r * 1.03);
        const hit = skin.raycastFirst(new Ray(start, direction), DoubleSide);
        if (hit) nearest = Math.min(nearest, hit.distance + wheel.r * 1.03);
      }
    }
    if (nearest < wheel.r * 1.6) radii.push(nearest);
  }
  const radius = radii.length > 8 ? median(radii) : 0;
  // Por debajo es que el neumático y la aleta se tocan, o que se ha medido el propio dibujo.
  return radius > wheel.r * 1.06 ? radius : wheel.r * DEFAULT_ARCH;
}

function sillHeight({ flank, bottom }: SideView, [a, b]: readonly Circle[]): number {
  const between = ([x]: Sample) => x > a.x + a.r * 1.5 && x < b.x - b.r * 1.5;
  const heights = flank.filter(between).map(([, y]) => y);
  return median(heights.length > 0 ? heights : bottom.filter(between).map(([, y]) => y));
}

/** Tramos seguidos de la silueta que cumplen la condición. */
function groups(line: readonly Sample[], test: (sample: Sample) => boolean): Sample[][] {
  const found: Sample[][] = [];
  let open = false;
  for (const sample of line) {
    if (test(sample)) {
      if (!open) found.push([]);
      found[found.length - 1].push(sample);
    }
    open = test(sample);
  }
  return found.filter((group) => group.length >= 8);
}

/** Círculo por mínimos cuadrados (Kåsa). */
function fitCircle(points: readonly Sample[]): Circle | null {
  const n = points.length;
  if (n < 8) {
    return null;
  }
  const mx = points.reduce((sum, [x]) => sum + x, 0) / n;
  const my = points.reduce((sum, [, y]) => sum + y, 0) / n;
  let [uu, uv, vv, uw, vw] = [0, 0, 0, 0, 0];
  for (const [x, y] of points) {
    const [u, v] = [x - mx, y - my];
    const w = u * u + v * v;
    uu += u * u;
    uv += u * v;
    vv += v * v;
    uw += (u * w) / 2;
    vw += (v * w) / 2;
  }
  const determinant = uu * vv - uv * uv;
  if (Math.abs(determinant) < 1e-9 * uu * uu) {
    return null;
  }
  const u = (uw * vv - vw * uv) / determinant;
  const v = (vw * uu - uw * uv) / determinant;
  const r = Math.sqrt(u * u + v * v + (uu + vv) / n);
  const [x, y] = [mx + u, my + v];
  const error = points.reduce((sum, p) => sum + Math.abs(Math.hypot(p[0] - x, p[1] - y) - r), 0);
  return { x, y, r, error: error / n / r };
}

function rest(positions: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> {
  const geometry = geometryFromPositions(positions.slice());
  restOnFloor(geometry);
  return toTriangleSoup(geometry);
}

function bounds(positions: Float32Array) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    min[i % 3] = Math.min(min[i % 3], positions[i]);
    max[i % 3] = Math.max(max[i % 3], positions[i]);
  }
  return { size: max.map((value, k) => value - min[k]) };
}

const isWithin = (value: number, [min, max]: readonly [number, number]) =>
  value >= min && value <= max;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}
