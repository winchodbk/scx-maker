import { Vector3 } from 'three';

/** Los vértices más próximos que esto (mm) se funden. */
const WELD = 0.002;
/** Distancia (mm) a la que un vértice se considera apoyado en una arista ajena. */
const ON_EDGE = 0.006;
/** Contornos con más vértices se cierran con un abanico en vez de buscar el mejor reparto. */
const MAX_EXACT = 90;
/** Arista (mm) demasiado corta para que se note al imprimir. */
const TINY = 0.05;
const PASSES = 4;

/**
 * Deja la malla lista para el laminador: funde vértices, quita triángulos inútiles, parte los
 * que tienen un vértice ajeno en mitad de una arista y tapa los huecos que queden. Con ello
 * cada arista tiene su pareja y no hace falta pasar el archivo por un reparador.
 */
export function sealMesh(positions: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> {
  let sealed = sealOnce(positions);
  // Tapar un hueco puede dejar otro diminuto al lado.
  for (let pass = 1; pass < PASSES && badEdges(sealed) > 0; pass++) sealed = sealOnce(sealed);
  return sealed;
}

function sealOnce(positions: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> {
  const { points, faces } = weld(positions);
  let current = dropUseless(faces);
  for (let pass = 0; pass < PASSES; pass++) {
    const open = openEdgesOf(current);
    if (open.length === 0) break;
    const split = splitAtVertices(points, current, open);
    if (split === null) break;
    current = dropUseless(split);
  }
  const loops = traceLoops(openEdgesOf(current));
  if (loops.length > 0) {
    const patches: number[] = [];
    for (const loop of loops) fillLoop(points, loop, patches);
    current = dropUseless(joined(current, patches));
  }
  for (let pass = 0; pass < PASSES; pass++) {
    const collapsed = collapseSharedEdges(points, current);
    if (collapsed === null) break;
    current = dropUseless(collapsed);
  }
  current = separateSharedEdges(points, current);

  const out = new Float32Array(current.length * 3);
  current.forEach((v, i) => {
    out[i * 3] = points[v * 3];
    out[i * 3 + 1] = points[v * 3 + 1];
    out[i * 3 + 2] = points[v * 3 + 2];
  });
  return out;
}

type Faces = Int32Array;

function joined(faces: Faces, extra: readonly number[]): Faces {
  const all = new Int32Array(faces.length + extra.length);
  all.set(faces);
  all.set(extra, faces.length);
  return all;
}

type Edge = readonly [from: number, to: number];

/** Número único de una arista dirigida. */
const EDGE = 2 ** 26;

function weld(positions: Float32Array): { points: number[]; faces: Faces } {
  const points: number[] = [];
  const faces = new Int32Array(positions.length / 3);
  // Tabla de dispersión con listas encadenadas: con millones de vértices, un Map tarda el triple.
  const size = 2 ** Math.ceil(Math.log2(faces.length + 1));
  const heads = new Int32Array(size).fill(-1);
  const nexts = new Int32Array(faces.length);
  const side = WELD * 2;
  const bucket = (x: number, y: number, z: number) =>
    (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (size - 1);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    const cx = Math.floor(x / side);
    const cy = Math.floor(y / side);
    const cz = Math.floor(z / side);
    // Basta con mirar las celdas del lado más próximo de cada eje.
    const dx = x / side - cx < 0.5 ? -1 : 1;
    const dy = y / side - cy < 0.5 ? -1 : 1;
    const dz = z / side - cz < 0.5 ? -1 : 1;
    let found = -1;
    for (let n = 0; n < 8 && found < 0; n++) {
      let id = heads[bucket(cx + (n & 1) * dx, cy + ((n >> 1) & 1) * dy, cz + (n >> 2) * dz)];
      for (; id >= 0; id = nexts[id]) {
        const [ex, ey, ez] = [points[id * 3] - x, points[id * 3 + 1] - y, points[id * 3 + 2] - z];
        if (ex * ex + ey * ey + ez * ez < WELD * WELD) {
          found = id;
          break;
        }
      }
    }
    if (found < 0) {
      found = points.length / 3;
      points.push(x, y, z);
      const home = bucket(cx, cy, cz);
      nexts[found] = heads[home];
      heads[home] = found;
    }
    faces[i / 3] = found;
  }
  return { points, faces };
}

/** Una lista vacía por vértice. */
const emptyLists = (faces: Faces): Int32Array => {
  let last = 0;
  for (const v of faces) last = Math.max(last, v);
  return new Int32Array(last + 1).fill(-1);
};
const endOf = (faces: Faces, corner: number): number =>
  faces[corner % 3 === 2 ? corner - 2 : corner + 1];

/** Quita los triángulos sin área por repetir vértice y las parejas que se anulan. */
function dropUseless(faces: Faces): Faces {
  // Triángulos ya vistos, encadenados por su vértice menor.
  const heads = emptyLists(faces);
  const count = faces.length / 3;
  const nexts = new Int32Array(count);
  const second = new Int32Array(count);
  const third = new Int32Array(count);
  const keep = new Uint8Array(count);
  let kept = 0;
  for (let t = 0; t < count; t++) {
    const [a, b, c] = [faces[t * 3], faces[t * 3 + 1], faces[t * 3 + 2]];
    if (a === b || b === c || a === c) continue;
    const low = Math.min(a, b, c);
    const p = a === low ? b : b === low ? c : a;
    const q = a === low ? c : b === low ? a : b;
    let isRepeated = false;
    let opposite = -1;
    for (let u = heads[low]; u >= 0; u = nexts[u]) {
      if (keep[u] === 0) continue;
      if (second[u] === q && third[u] === p) opposite = u;
      else if (second[u] === p && third[u] === q) isRepeated = true;
    }
    if (opposite >= 0) {
      keep[opposite] = 0;
      kept--;
    } else if (!isRepeated) {
      second[t] = p;
      third[t] = q;
      nexts[t] = heads[low];
      heads[low] = t;
      keep[t] = 1;
      kept++;
    }
  }
  if (kept === count) {
    return faces;
  }
  const out = new Int32Array(kept * 3);
  for (let t = 0, n = 0; t < count; t++) {
    if (keep[t] === 1) for (let k = 0; k < 3; k++) out[n++] = faces[t * 3 + k];
  }
  return out;
}

/** Aristas dirigidas a las que les falta la de sentido contrario. */
function openEdgesOf(faces: Faces): Edge[] {
  const heads = emptyLists(faces);
  const nexts = new Int32Array(faces.length);
  const isPaired = new Uint8Array(faces.length);
  for (let i = 0; i < faces.length; i++) {
    const [a, b] = [faces[i], endOf(faces, i)];
    let back = heads[b];
    while (back >= 0 && (isPaired[back] === 1 || endOf(faces, back) !== a)) back = nexts[back];
    if (back >= 0) {
      isPaired[i] = isPaired[back] = 1;
    } else {
      nexts[i] = heads[a];
      heads[a] = i;
    }
  }
  const open: Edge[] = [];
  isPaired.forEach((paired, i) => {
    if (paired === 0) open.push([faces[i], endOf(faces, i)]);
  });
  return open;
}

/** Parte los triángulos con vértices de otros sobre una arista abierta, o `null` si no hay. */
function splitAtVertices(
  points: readonly number[],
  faces: Faces,
  open: readonly Edge[],
): Faces | null {
  const at = (v: number) => new Vector3(points[v * 3], points[v * 3 + 1], points[v * 3 + 2]);
  const loose = [...new Set(open.flat())].map((v) => ({ v, p: at(v) }));
  loose.sort((a, b) => a.p.x - b.p.x);
  const inserts = new Map<number, number[]>();
  for (const [a, b] of open) {
    const [pa, pb] = [at(a), at(b)];
    const axis = pb.clone().sub(pa);
    const length = axis.length();
    if (length < 2 * WELD) continue;
    axis.divideScalar(length);
    const [min, max] = [Math.min(pa.x, pb.x) - ON_EDGE, Math.max(pa.x, pb.x) + ON_EDGE];
    let [low, high] = [0, loose.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (loose[middle].p.x < min) low = middle + 1;
      else high = middle;
    }
    const inside: { v: number; along: number }[] = [];
    for (let i = low; i < loose.length && loose[i].p.x <= max; i++) {
      const { v, p } = loose[i];
      if (v === a || v === b) continue;
      const offset = p.clone().sub(pa);
      const along = offset.dot(axis);
      if (along <= 0 || along >= length) continue;
      if (offset.addScaledVector(axis, -along).length() < ON_EDGE) inside.push({ v, along });
    }
    if (inside.length > 0) {
      inside.sort((p, q) => p.along - q.along);
      inserts.set(
        a * EDGE + b,
        inside.map(({ v }) => v),
      );
    }
  }
  if (inserts.size === 0) {
    return null;
  }
  const out: number[] = [];
  for (let i = 0; i < faces.length; i += 3) {
    const corners = [faces[i], faces[i + 1], faces[i + 2]];
    const between = corners.map((a, k) => inserts.get(a * EDGE + corners[(k + 1) % 3]) ?? []);
    if (between.every((list) => list.length === 0)) {
      out.push(...corners);
      continue;
    }
    // Se reparte desde la esquina opuesta a la primera arista partida.
    const first = between.findIndex((list) => list.length > 0);
    const [a, b, c] = [0, 1, 2].map((k) => corners[(first + k) % 3]);
    const ring = [a, ...between[first], b];
    for (let k = 0; k + 1 < ring.length; k++) out.push(ring[k], ring[k + 1], c);
  }
  return Int32Array.from(out);
}

/** Encadena las aristas que faltan (las contrarias a las abiertas) en contornos cerrados. */
function traceLoops(open: readonly Edge[]): number[][] {
  const next = new Map<number, number[]>();
  for (const [a, b] of open) {
    const list = next.get(b);
    if (list) list.push(a);
    else next.set(b, [a]);
  }
  const loops: number[][] = [];
  for (const start of next.keys()) {
    while (next.get(start)?.length) {
      const path = [start];
      const place = new Map([[start, 0]]);
      for (;;) {
        const v = next.get(path[path.length - 1])?.pop();
        if (v === undefined) break;
        const repeated = place.get(v);
        if (repeated === undefined) {
          place.set(v, path.length);
          path.push(v);
          continue;
        }
        // Se cierra un contorno; lo anterior sigue pendiente.
        const loop = path.splice(repeated + 1);
        loops.push([v, ...loop]);
        loop.forEach((u) => place.delete(u));
        if (path.length === 1 && !next.get(path[0])?.length) break;
      }
    }
  }
  return loops.filter((loop) => loop.length >= 3);
}

/** Tapa un contorno con los triángulos de menor área total. */
function fillLoop(points: number[], loop: readonly number[], faces: number[]): void {
  const n = loop.length;
  const p = loop.map((v) => new Vector3(points[v * 3], points[v * 3 + 1], points[v * 3 + 2]));
  if (n > MAX_EXACT) {
    const center = p.reduce((sum, q) => sum.add(q), new Vector3()).divideScalar(n);
    const id = points.length / 3;
    points.push(center.x, center.y, center.z);
    loop.forEach((v, i) => faces.push(v, loop[(i + 1) % n], id));
    return;
  }
  const [u, w] = [new Vector3(), new Vector3()];
  const area = (i: number, k: number, j: number) =>
    u.subVectors(p[k], p[i]).cross(w.subVectors(p[j], p[i])).length();
  const cost = Array.from({ length: n }, () => new Float64Array(n));
  const choice = Array.from({ length: n }, () => new Int32Array(n));
  for (let gap = 2; gap < n; gap++) {
    for (let i = 0; i + gap < n; i++) {
      const j = i + gap;
      let best = Infinity;
      for (let k = i + 1; k < j; k++) {
        const total = cost[i][k] + cost[k][j] + area(i, k, j);
        if (total < best) {
          best = total;
          choice[i][j] = k;
        }
      }
      cost[i][j] = best;
    }
  }
  const pending: Edge[] = [[0, n - 1]];
  for (let edge = pending.pop(); edge; edge = pending.pop()) {
    const [i, j] = edge;
    if (j - i < 2) continue;
    const k = choice[i][j];
    faces.push(loop[i], loop[k], loop[j]);
    pending.push([i, k], [k, j]);
  }
}

/** Grupos de esquinas de las que sale una misma arista, si no son justo dos. */
function unevenEdges(faces: Faces): number[][] {
  const heads = emptyLists(faces);
  // Lista de aristas de cada vértice (por su primera esquina) y de esquinas de cada arista.
  const nexts = new Int32Array(faces.length).fill(-1);
  const same = new Int32Array(faces.length).fill(-1);
  const times = new Int32Array(faces.length);
  for (let i = 0; i < faces.length; i++) {
    const [a, b] = [faces[i], endOf(faces, i)];
    if (a === b) continue;
    const low = Math.min(a, b);
    let first = heads[low];
    while (first >= 0 && faces[first] + endOf(faces, first) !== a + b) first = nexts[first];
    if (first < 0) {
      nexts[i] = heads[low];
      heads[low] = first = i;
    } else {
      same[i] = same[first];
      same[first] = i;
    }
    times[first]++;
  }
  const groups: number[][] = [];
  times.forEach((count, first) => {
    if (count === 0 || count === 2) return;
    const group = [first];
    for (let i = same[first]; i >= 0; i = same[i]) group.push(i);
    groups.push(group);
  });
  return groups;
}

/** Junta los extremos de las aristas diminutas que comparten más de dos caras; `null` si no hay. */
function collapseSharedEdges(points: readonly number[], faces: Faces): Faces | null {
  const target = new Map<number, number>();
  for (const corners of unevenEdges(faces)) {
    if (corners.length < 2) continue;
    const [a, b] = [faces[corners[0]], endOf(faces, corners[0])];
    const length = Math.hypot(...[0, 1, 2].map((k) => points[a * 3 + k] - points[b * 3 + k]));
    if (length < TINY && !target.has(a) && !target.has(b)) {
      target.set(b, a);
      target.set(a, a);
    }
  }
  return target.size === 0 ? null : faces.map((v) => target.get(v) ?? v);
}

/**
 * Donde dos partes se tocan justo en una arista la comparten cuatro caras, y los laminadores lo
 * dan por error. A cada pareja de más se le pone su propio punto medio, apartado unas micras.
 */
function separateSharedEdges(points: number[], faces: Faces): Faces {
  const middles = new Map<number, number>();
  for (const corners of unevenEdges(faces)) {
    if (corners.length < 2) continue;
    const [a, b] = [faces[corners[0]], endOf(faces, corners[0])];
    const forward = corners.filter((i) => faces[i] === a);
    const backward = corners.filter((i) => faces[i] === b);
    for (let n = 1; n < Math.min(forward.length, backward.length); n++) {
      const pair = [forward[n], backward[n]];
      const [pa, pb] = [a, b].map((v) => new Vector3().fromArray(points, v * 3));
      const middle = pa.clone().add(pb).divideScalar(2);
      const away = new Vector3();
      for (const i of pair) {
        const opposite = faces[i - (i % 3) + (((i % 3) + 2) % 3)];
        away.add(
          new Vector3()
            .fromArray(points, opposite * 3)
            .sub(middle)
            .normalize(),
        );
      }
      if (away.length() < 1e-3) away.set(0, 1, 0);
      middle.addScaledVector(away.normalize(), 3 * WELD * n);
      const id = points.length / 3;
      points.push(middle.x, middle.y, middle.z);
      pair.forEach((i) => middles.set(i, id));
    }
  }
  if (middles.size === 0) {
    return faces;
  }
  const out: number[] = [];
  for (let i = 0; i < faces.length; i += 3) {
    const ring = [0, 1, 2].flatMap((k) => {
      const middle = middles.get(i + k);
      return middle === undefined ? [faces[i + k]] : [faces[i + k], middle];
    });
    // Se empieza en un punto medio, si lo hay, para que ningún triángulo quede plano.
    const own = [0, 1, 2].map((k) => middles.get(i + k)).find((v) => v !== undefined);
    const start = own === undefined ? 0 : ring.indexOf(own);
    const turned = [...ring.slice(start), ...ring.slice(0, start)];
    for (let k = 1; k + 1 < turned.length; k++) out.push(turned[0], turned[k], turned[k + 1]);
  }
  return Int32Array.from(out);
}

/** Cuántas aristas no comparten exactamente dos triángulos: las que delata un laminador. */
export function badEdges(positions: Float32Array<ArrayBuffer>): number {
  return unevenEdges(weld(positions).faces).length;
}
