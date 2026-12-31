import { type BufferGeometry, CatmullRomCurve3, DoubleSide, Matrix4, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { LengthAxis, Vec3 } from '../models/car.model';
import type { Frame, Point2, SkinRegion } from '../models/piece.model';
import { containsPoint, traceShape } from './outline';

export interface SkinHit {
  readonly point: Vec3;
  readonly triangle: number;
}

/** Parte de la superficie rodeada de aristas marcadas. */
export interface SkinZone {
  readonly triangles: readonly number[];
  readonly area: number;
  /** Dirección media hacia fuera. */
  readonly normal: Vector3;
  readonly min: Vector3;
  readonly max: Vector3;
  /** Triángulo de mayor área. */
  readonly largest: number;
}

/** Consultas sobre la superficie del coche: qué hay bajo el ratón y qué zona lo rodea. */
export class Skin {
  private readonly positions: ArrayLike<number>;
  private readonly bvh: MeshBVH;
  private readonly normals: Float32Array;
  private readonly areas: Float32Array;
  private neighbours: Int32Array[] | null = null;

  constructor(geometry: BufferGeometry) {
    this.positions = geometry.getAttribute('position').array;
    // `indirect` evita que el BVH reordene los triángulos de la geometría.
    this.bvh = new MeshBVH(geometry, { indirect: true });
    const count = this.positions.length / 9;
    this.normals = new Float32Array(count * 3);
    this.areas = new Float32Array(count);
    const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
    for (let t = 0; t < count; t++) {
      a.fromArray(this.positions, t * 9);
      b.fromArray(this.positions, t * 9 + 3).sub(a);
      c.fromArray(this.positions, t * 9 + 6).sub(a);
      b.cross(c);
      this.areas[t] = b.length() / 2;
      b.normalize().toArray(this.normals, t * 3);
    }
  }

  raycast(origin: Vector3, direction: Vector3): SkinHit | null {
    const hit = this.bvh.raycastFirst(new Ray(origin, direction), DoubleSide);
    return hit ? { point: hit.point, triangle: hit.faceIndex! } : null;
  }

  /** Triángulos unidos a `seed` sin cruzar ninguna arista más quebrada que `maxAngle` grados. */
  grow(seed: number, maxAngle: number): number[] {
    const neighbours = (this.neighbours ??= this.findNeighbours());
    const limit = Math.cos((maxAngle * Math.PI) / 180);
    const n = this.normals;
    const seen = new Set([seed]);
    // Un Set se recorre en orden de inserción, también lo añadido durante el recorrido.
    for (const t of seen) {
      for (const other of neighbours[t]) {
        const cos =
          n[t * 3] * n[other * 3] +
          n[t * 3 + 1] * n[other * 3 + 1] +
          n[t * 3 + 2] * n[other * 3 + 2];
        if (cos >= limit) seen.add(other);
      }
    }
    return [...seen];
  }

  /** Todas las zonas en que las aristas de más de `maxAngle` grados dividen la superficie. */
  zones(maxAngle: number): SkinZone[] {
    const done = new Uint8Array(this.areas.length);
    const zones: SkinZone[] = [];
    for (let seed = 0; seed < done.length; seed++) {
      if (done[seed] === 1) continue;
      const triangles = this.grow(seed, maxAngle);
      const normal = new Vector3();
      const min = new Vector3(Infinity, Infinity, Infinity);
      const max = new Vector3(-Infinity, -Infinity, -Infinity);
      const point = new Vector3();
      let area = 0;
      let largest = seed;
      for (const t of triangles) {
        done[t] = 1;
        area += this.areas[t];
        if (this.areas[t] > this.areas[largest]) largest = t;
        normal.addScaledVector(point.fromArray(this.normals, t * 3), this.areas[t]);
        for (const k of [0, 3, 6]) {
          point.fromArray(this.positions, t * 9 + k);
          min.min(point);
          max.max(point);
        }
      }
      zones.push({ triangles, area, normal: normal.normalize(), min, max, largest });
    }
    return zones;
  }

  /** Si desde el centro del triángulo se ve el exterior mirando en la dirección dada. */
  seesOutside(triangle: number, direction: Vector3): boolean {
    const center = new Vector3();
    const corner = new Vector3();
    for (const k of [0, 3, 6]) center.add(corner.fromArray(this.positions, triangle * 9 + k));
    center.divideScalar(3).addScaledVector(direction, 1e-4 * Math.sqrt(this.areas[triangle]));
    return this.raycast(center, direction) === null;
  }

  /** Si bajo el triángulo hay menos de `thickness` y detrás se sale al aire por alguna dirección. */
  isPlate(
    triangle: number,
    normal: Vector3,
    thickness: number,
    directions: readonly Vector3[],
  ): boolean {
    const center = new Vector3();
    const corner = new Vector3();
    for (const k of [0, 3, 6]) center.add(corner.fromArray(this.positions, triangle * 9 + k));
    center.divideScalar(3);
    const inward = normal.clone().negate();
    const start = center.clone().addScaledVector(inward, 1e-3 * thickness);
    const back = this.raycast(start, inward);
    if (!back) {
      return true;
    }
    const exit = new Vector3(back.point.x, back.point.y, back.point.z);
    if (exit.distanceTo(center) > thickness) {
      return false;
    }
    exit.addScaledVector(inward, 0.1 * thickness);
    return directions.some((direction) => this.raycast(exit, direction) === null);
  }

  /** Cuánto sobresale (en `n`) lo que rodea a la zona respecto a su borde; mediana del contorno. */
  recess({ frame, outline, low, high }: SkinRegion, margin: number): number {
    const [cu, cv] = [0, 1].map((k) => outline.reduce((sum, p) => sum + p[k], 0) / outline.length);
    const top = high + (high - low) + 20 * margin;
    const steps = outline.flatMap(([u, v]) => {
      const reach = Math.hypot(u - cu, v - cv) || 1;
      const at = (distance: number): Point2 => [
        u + ((u - cu) / reach) * distance,
        v + ((v - cv) / reach) * distance,
      ];
      const inside = this.dropOnto(frame, at(-margin), top);
      const outside = this.dropOnto(frame, at(margin), top);
      return inside !== null && outside !== null ? [outside - inside] : [];
    });
    return steps.sort((a, b) => a - b)[Math.floor(steps.length / 2)] ?? 0;
  }

  /** Zona formada por un conjunto de triángulos. */
  regionFromTriangles(triangles: readonly number[]): SkinRegion | null {
    const normal = this.meanNormal(triangles);
    if (!normal) {
      return null;
    }
    const frame = createFrame(new Vector3().fromArray(this.positions, triangles[0] * 9), normal);
    let [low, high] = [Infinity, -Infinity];
    const polygons = triangles.map((t) =>
      [0, 3, 6].map((k): Point2 => {
        const [u, v, h] = toFrame(frame, new Vector3().fromArray(this.positions, t * 9 + k));
        low = Math.min(low, h);
        high = Math.max(high, h);
        return [u, v];
      }),
    );
    const outline = traceShape(polygons);
    return outline.length < 3 ? null : { frame, outline, low, high };
  }

  /** Zona rodeada por puntos marcados sobre la superficie, unidos con una curva o con rectas. */
  regionFromPoints(hits: readonly SkinHit[], curved: boolean): SkinRegion | null {
    const normal = this.meanNormal(hits.map((hit) => hit.triangle));
    if (hits.length < 3 || !normal) {
      return null;
    }
    // Normal del polígono (Newell), orientada hacia fuera con la de la superficie.
    const plane = new Vector3();
    hits.forEach(({ point }, i) => {
      const other = hits[(i + 1) % hits.length].point;
      plane.add(new Vector3().crossVectors(point as Vector3, other as Vector3));
    });
    if (plane.dot(normal) < 0) plane.negate();
    if (plane.normalize().dot(normal) < 0.3) plane.copy(normal);

    const frame = createFrame(new Vector3().copy(hits[0].point), plane);
    const corners = hits.map(({ point }) => toFrame(frame, point));
    const curve = new CatmullRomCurve3(
      corners.map(([u, v]) => new Vector3(u, v, 0)),
      true,
      'centripetal',
    );
    const polygon = curved
      ? curve
          .getPoints(hits.length * 12)
          .slice(0, -1)
          .map((p): Point2 => [p.x, p.y])
      : corners.map(([u, v]): Point2 => [u, v]);
    const outline = traceShape([polygon]);
    if (outline.length < 3) {
      return null;
    }

    // La superficie puede abombarse entre los puntos: se sondea por dentro del contorno.
    const heights = corners.map((corner) => corner[2]);
    const size = Math.sqrt(Math.max(...outline.map(([x, y]) => x * x + y * y)));
    const top = Math.max(...heights) + size / 4;
    const center = outline.reduce((sum, [x, y]) => [sum[0] + x, sum[1] + y], [0, 0]);
    const [cx, cy] = center.map((value) => value / outline.length);
    for (const [x, y] of outline) {
      for (const k of [0, 0.25, 0.5, 0.75]) {
        const hit = this.dropOnto(frame, [cx + (x - cx) * k, cy + (y - cy) * k], top);
        if (hit !== null && hit > Math.min(...corners.map((c) => c[2])) - size / 4) {
          heights.push(hit);
        }
      }
    }
    return { frame, outline, low: Math.min(...heights), high: Math.max(...heights) };
  }

  /** Contorno de la zona, pegado a la superficie. */
  pathOf({ frame, outline, low, high }: SkinRegion): Vec3[] {
    const margin = Math.max((high - low) * 0.05, 1e-6);
    return outline.map(([u, v]) => {
      const height = this.dropOnto(frame, [u, v], high + margin);
      return fromFrame(frame, u, v, Math.max(height ?? low, low));
    });
  }

  /** Altura del primer punto de la piel al bajar en -n desde `top`. */
  private dropOnto(frame: Frame, [u, v]: Point2, top: number): number | null {
    const origin = new Vector3().copy(fromFrame(frame, u, v, top));
    const hit = this.raycast(origin, new Vector3().copy(frame.n).negate());
    return hit ? toFrame(frame, hit.point)[2] : null;
  }

  private meanNormal(triangles: readonly number[]): Vector3 | null {
    const sum = new Vector3();
    const normal = new Vector3();
    for (const t of triangles) {
      sum.addScaledVector(normal.fromArray(this.normals, t * 3), this.areas[t]);
    }
    return sum.length() > 0 ? sum.normalize() : null;
  }

  private findNeighbours(): Int32Array[] {
    const p = this.positions;
    this.bvh.geometry.computeBoundingBox();
    const box = this.bvh.geometry.boundingBox!;
    const weld = box.min.distanceTo(box.max) * 1e-6;
    const ids = new Map<string, number>();
    const vertex = new Int32Array(p.length / 3);
    for (let i = 0; i < vertex.length; i++) {
      const key = `${Math.round(p[i * 3] / weld)},${Math.round(p[i * 3 + 1] / weld)},${Math.round(p[i * 3 + 2] / weld)}`;
      let id = ids.get(key);
      if (id === undefined) ids.set(key, (id = ids.size));
      vertex[i] = id;
    }

    const lists = Array.from({ length: vertex.length / 3 }, (): number[] => []);
    const edges = new Map<number, number>();
    for (let i = 0; i < vertex.length; i++) {
      const t = Math.floor(i / 3);
      const a = vertex[i];
      const b = vertex[t * 3 + ((i + 1) % 3)];
      const key = Math.min(a, b) * ids.size + Math.max(a, b);
      const other = edges.get(key);
      if (other === undefined) {
        edges.set(key, t);
      } else {
        lists[t].push(other);
        lists[other].push(t);
      }
    }
    return lists.map((list) => Int32Array.from(list));
  }
}

function createFrame(origin: Vector3, normal: Vector3): Frame {
  // `u` horizontal siempre que se pueda: las piezas salen derechas.
  const up = Math.abs(normal.y) > 0.99 ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0);
  const u = up.cross(normal).normalize();
  const v = new Vector3().crossVectors(normal, u);
  return { origin: plain(origin), u: plain(u), v: plain(v), n: plain(normal) };
}

function plain({ x, y, z }: Vec3): Vec3 {
  return { x, y, z };
}

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;

function toFrame({ origin, u, v, n }: Frame, point: Vec3): [number, number, number] {
  const d = { x: point.x - origin.x, y: point.y - origin.y, z: point.z - origin.z };
  return [dot(d, u), dot(d, v), dot(d, n)];
}

function fromFrame({ origin, u, v, n }: Frame, a: number, b: number, c: number): Vec3 {
  return {
    x: origin.x + u.x * a + v.x * b + n.x * c,
    y: origin.y + u.y * a + v.y * b + n.y * c,
    z: origin.z + u.z * a + v.z * b + n.z * c,
  };
}

export function frameMatrix({ origin, u, v, n }: Frame): Matrix4 {
  return new Matrix4()
    .makeBasis(new Vector3().copy(u), new Vector3().copy(v), new Vector3().copy(n))
    .setPosition(origin.x, origin.y, origin.z);
}

/** La misma zona en el otro lado del coche, o `null` si cruza el plano central. */
export function mirrorRegion(region: SkinRegion, carAxis: LengthAxis): SkinRegion | null {
  const side = carAxis === 'x' ? 'z' : 'x';
  const { frame } = region;
  const sides = region.outline.map(([u, v]) => fromFrame(frame, u, v, region.low)[side]);
  if (Math.min(...sides) <= 0 && Math.max(...sides) >= 0) {
    return null;
  }
  const flip = (p: Vec3): Vec3 => ({ ...p, [side]: -p[side] });
  const u = flip(frame.u);
  return {
    ...region,
    // Al reflejar, el sistema pasa a ser a izquierdas: se invierte `u` para compensarlo.
    frame: {
      origin: flip(frame.origin),
      u: { x: -u.x, y: -u.y, z: -u.z },
      v: flip(frame.v),
      n: flip(frame.n),
    },
    outline: region.outline.map(([a, b]): Point2 => [-a, b]).reverse(),
  };
}

/** Si un punto queda sobre o bajo la zona, a menos de `depth` de ella. */
export function isUnderRegion(region: SkinRegion, point: Vec3, depth: number): boolean {
  const [u, v, height] = toFrame(region.frame, point);
  return (
    height > region.low - depth &&
    height < region.high + depth &&
    containsPoint(region.outline, [u, v])
  );
}

/** Aplica a una zona una transformación rígida centrada en el origen. */
export function mapRegion(region: SkinRegion, map: (p: Vec3) => Vec3): SkinRegion {
  const { origin, u, v, n } = region.frame;
  return { ...region, frame: { origin: map(origin), u: map(u), v: map(v), n: map(n) } };
}

/** Pasa una zona de unidades del STL a mm en la escena. */
export function placeRegion(region: SkinRegion, factor: number, offset: Vec3): SkinRegion {
  const { origin, u, v, n } = region.frame;
  return {
    frame: {
      origin: {
        x: origin.x * factor + offset.x,
        y: origin.y * factor + offset.y,
        z: origin.z * factor + offset.z,
      },
      u,
      v,
      n,
    },
    outline: region.outline.map(([a, b]): Point2 => [a * factor, b * factor]),
    low: region.low * factor,
    high: region.high * factor,
  };
}
