import { CylinderGeometry, Quaternion, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { Vec3 } from '../models/car.model';
import { type Brush, brush } from './brushes';
import { connectedParts } from './loose-parts';
import { geometryFromPositions } from './mesh.utils';

/** Un trozo suelto más pequeño que esto (mm) no merece un puente: se quita. */
const SMALLEST = 14;
const LONGEST_BRIDGE = 14;
const RADIUS = 0.9;
/** Lo que entra el puente en cada pieza. */
const BITE = 0.8;
const TRIES = 600;

export interface JoinedBody {
  /** La carrocería sin los trozos que no se pueden unir ni merecen la pena. */
  readonly body: Float32Array<ArrayBuffer>;
  readonly bridges: readonly Brush[];
  /** Trozos grandes que siguen sueltos. */
  readonly loose: number;
}

/**
 * Puentes que unen al cuerpo principal los trozos que han quedado sueltos, como el
 * alerón de un fórmula al hacer sitio a la mecánica. `isBlocked` indica dónde no pueden ir.
 */
export function bridgeParts(
  positions: Float32Array<ArrayBuffer>,
  isBlocked: (point: Vec3) => boolean,
): JoinedBody {
  const part = connectedParts(positions);
  const members = new Map<number, number[]>();
  for (let t = 0; t < part.length; t++) {
    const list = members.get(part[t]);
    if (list) list.push(t);
    else members.set(part[t], [t]);
  }
  const parts = [...members.values()]
    .sort((a, b) => b.length - a.length)
    .map((triangles) => {
      const out = new Float32Array(triangles.length * 9);
      triangles.forEach((t, i) => out.set(positions.subarray(t * 9, t * 9 + 9), i * 9));
      return out;
    });
  if (parts.length === 0) {
    return { body: positions, bridges: [], loose: 0 };
  }
  let main = parts[0];
  const pending = parts.slice(1).filter((part) => diagonal(part) > 1);
  const bridges: Brush[] = [];
  // Una pieza puede unirse a otra que aún está suelta: se repasa mientras haya avances.
  for (let progress = true; progress && pending.length > 0;) {
    progress = false;
    const bvh = new MeshBVH(geometryFromPositions(main.slice()));
    for (const candidate of [...pending]) {
      const links = findLinks(bvh, candidate, isBlocked);
      if (!links || (links.length > 0 && diagonal(candidate) < SMALLEST)) continue;
      bridges.push(...links);
      main = concat([main, candidate]);
      pending.splice(pending.indexOf(candidate), 1);
      progress = true;
    }
  }
  const large = pending.filter((part) => diagonal(part) >= SMALLEST);
  return { body: concat([main, ...large]), bridges, loose: large.length };
}

function concat(parts: readonly Float32Array[]): Float32Array<ArrayBuffer> {
  const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Un puente por cada lado del coche, vacío si ya se tocan, o `null` si no hay manera. */
function findLinks(
  bvh: MeshBVH,
  part: Float32Array<ArrayBuffer>,
  isBlocked: (point: Vec3) => boolean,
): Brush[] | null {
  const step = Math.max(1, Math.floor(part.length / 3 / TRIES)) * 3;
  const found: { from: Vector3; to: Vector3; distance: number }[] = [];
  const hit = { point: new Vector3(), distance: 0, faceIndex: 0 };
  for (let i = 0; i < part.length; i += step) {
    const from = new Vector3(part[i], part[i + 1], part[i + 2]);
    if (bvh.closestPointToPoint(from, hit, 0, LONGEST_BRIDGE)) {
      found.push({ from, to: hit.point.clone(), distance: hit.distance });
    }
  }
  found.sort((a, b) => a.distance - b.distance);
  if (found.length > 0 && found[0].distance < 0.05) {
    return [];
  }
  const isFree = ({ from, to }: { from: Vector3; to: Vector3 }) =>
    [0.1, 0.3, 0.5, 0.7, 0.9].every((s) => !isBlocked(from.clone().lerp(to, s)));
  const first = found.find(isFree);
  if (!first) {
    return null;
  }
  // El segundo, lejos del primero: con uno solo la pieza bailaría.
  const apart = diagonal(part) * 0.4;
  const second = found.find((link) => link.from.distanceTo(first.from) > apart && isFree(link));
  return [first, ...(second ? [second] : [])].map(({ from, to }) => bridge(from, to));
}

function bridge(from: Vector3, to: Vector3): Brush {
  const axis = to.clone().sub(from);
  const length = axis.length() + 2 * BITE;
  const turn = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), axis.normalize());
  const { x, y, z } = from.clone().add(to).divideScalar(2);
  return brush(
    new CylinderGeometry(RADIUS, RADIUS, length, 16).applyQuaternion(turn).translate(x, y, z),
  );
}

function diagonal(positions: Float32Array): number {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    min[i % 3] = Math.min(min[i % 3], positions[i]);
    max[i % 3] = Math.max(max[i % 3], positions[i]);
  }
  return Math.hypot(...max.map((value, k) => value - min[k]));
}
