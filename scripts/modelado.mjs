// Piezas básicas para modelar los coches de ejemplo. Medidas en mm reales: X hacia el
// morro, Y hacia arriba y Z a lo ancho.
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Matrix4,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three';
import { ADDITION, Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';

const evaluator = new Evaluator();
evaluator.useCDTClipping = true;
evaluator.useGroups = false;
evaluator.attributes = ['position', 'normal'];

export function toBrush(geometry) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  for (const name of Object.keys(flat.attributes))
    if (name !== 'position') flat.deleteAttribute(name);
  flat.computeVertexNormals();
  const brush = new Brush(flat);
  brush.updateMatrixWorld();
  return brush;
}

const combine =
  (operation) =>
  (first, ...rest) =>
    rest.flat().reduce((merged, next) => {
      const result = evaluator.evaluate(merged, next, operation);
      result.updateMatrixWorld();
      return result;
    }, first);
export const union = combine(ADDITION);
export const subtract = combine(SUBTRACTION);

/** Sólido a partir de anillos con el mismo número de puntos; las tapas son planas. */
function rings(list) {
  const out = [];
  const count = list[0].length;
  const triangle = (a, b, c) => out.push(...a, ...b, ...c);
  for (let i = 0; i + 1 < list.length; i++) {
    for (let j = 0; j < count; j++) {
      const k = (j + 1) % count;
      triangle(list[i][j], list[i + 1][j], list[i + 1][k]);
      triangle(list[i][j], list[i + 1][k], list[i][k]);
    }
  }
  const center = (ring) => [0, 1, 2].map((a) => ring.reduce((sum, p) => sum + p[a], 0) / count);
  const [first, last] = [list[0], list.at(-1)];
  for (let j = 0; j < count; j++) {
    const k = (j + 1) % count;
    triangle(center(first), first[j], first[k]);
    triangle(center(last), last[k], last[j]);
  }
  let volume = 0;
  for (let i = 0; i < out.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = out.slice(i, i + 9);
    volume += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  if (volume < 0) {
    for (let i = 0; i < out.length; i += 9) {
      for (let a = 0; a < 3; a++)
        [out[i + 3 + a], out[i + 6 + a]] = [out[i + 6 + a], out[i + 3 + a]];
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(out), 3));
  return toBrush(geometry);
}

/** Interpolación suave entre puntos [x, valor] ordenados por x. */
export function curve(...points) {
  return (x) => {
    if (x <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) {
      const [x1, y1] = points[i];
      if (x > x1) continue;
      const [x0, y0] = points[i - 1];
      const slope = (k) => {
        if (k <= 0 || k >= points.length - 1) return 0;
        const [a, b, c] = [points[k - 1], points[k], points[k + 1]];
        const [l, r] = [(b[1] - a[1]) / (b[0] - a[0]), (c[1] - b[1]) / (c[0] - b[0])];
        return l * r <= 0 ? 0 : (2 * l * r) / (l + r);
      };
      const d = x1 - x0;
      const t = (x - x0) / d;
      const [t2, t3] = [t * t, t * t * t];
      return (
        (2 * t3 - 3 * t2 + 1) * y0 +
        (t3 - 2 * t2 + t) * d * slope(i - 1) +
        (3 * t2 - 2 * t3) * y1 +
        (t3 - t2) * d * slope(i)
      );
    }
    return points.at(-1)[1];
  };
}

/** Recta entre dos puntos [x, valor]. */
export const line =
  ([x0, y0], [x1, y1]) =>
  (x) =>
    y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);

/**
 * Cuerpo a lo largo de X. En cada x: medio ancho `w(x)`, fondo `bottom(x)`, techo
 * `top(x, z)` y `n`, lo cuadrada que es la sección. `inset` lo encoge por todos los lados.
 */
export function hull(
  {
    from,
    to,
    w,
    bottom,
    top,
    n = 6,
    round = 60,
    steps = 60,
    around = 48,
    center = () => 0,
    side = () => 1,
  },
  inset = 0,
) {
  const [a, b] = [from + inset, to - inset];
  const stations = [];
  for (let i = 0; i <= 5; i++) stations.push(round * (1 - Math.cos((i / 5) * (Math.PI / 2))));
  const xs = [
    ...stations.map((d) => a + d),
    ...Array.from(
      { length: steps - 1 },
      (_, i) => a + round + ((b - a - 2 * round) * (i + 1)) / steps,
    ),
    ...stations.map((d) => b - d).reverse(),
  ];
  return rings(
    xs.map((x) => {
      const end = Math.min(x - a, b - x);
      const shrink =
        inset +
        (end < round ? round - Math.sqrt(Math.max(0, round ** 2 - (round - end) ** 2)) : 0) * 0.95;
      const width = Math.max(4, w(x) - shrink);
      const floor = bottom(x) + shrink;
      return Array.from({ length: around }, (_, j) => {
        const t = ((j + 0.5) / around) * 2 * Math.PI;
        const [c, s] = [Math.cos(t), Math.sin(t)];
        const z = width * Math.sign(c) * Math.abs(c) ** (2 / n);
        const v = Math.sign(s) * Math.abs(s) ** (2 / n);
        const ceiling = Math.max(floor + 4, top(x, z) - shrink);
        const middle = (floor + ceiling) / 2;
        const y = middle + ((ceiling - floor) / 2) * v;
        return [x, y, center(x) + z * side((y - floor) / (ceiling - floor))];
      });
    }),
  );
}

/** Cabina: plantas rectangulares redondeadas, de `y0` a `y1`, con techo abombado. */
export function cabin({ y0, y1, back, front, w, corner = 70, round = 60, crown = 18 }, inset = 0) {
  const plan = (y, shrink) => {
    const d = shrink + inset;
    const [x0, x1, half] = [back(y) + d, front(y) - d, w(y) - d];
    const r = Math.max(5, Math.min(corner, half * 0.9));
    const ring = [];
    const arc = (cx, cz, start) => {
      for (let i = 0; i <= 8; i++) {
        const t = start + (i / 8) * (Math.PI / 2);
        ring.push([cx + r * Math.cos(t), y, cz + r * Math.sin(t)]);
      }
    };
    arc(x1 - r, half - r, 0);
    arc(x0 + r, half - r, Math.PI / 2);
    arc(x0 + r, -half + r, Math.PI);
    arc(x1 - r, -half + r, 1.5 * Math.PI);
    return ring;
  };
  const list = [];
  const wall = y1 - round;
  for (let i = 0; i <= 8; i++) list.push(plan(y0 + ((wall - y0) * i) / 8, 0));
  for (let i = 1; i <= 8; i++) {
    const t = (i / 8) * (Math.PI / 2);
    list.push(plan(wall + round * Math.sin(t) - inset * (i / 8), round * (1 - Math.cos(t))));
  }
  const edge = list.at(-1);
  const middle = [0, 1, 2].map((a) => edge.reduce((sum, p) => sum + p[a], 0) / edge.length);
  for (const k of [0.75, 0.45, 0.15]) {
    list.push(
      edge.map(([x, y, z]) => [middle[0] + (x - middle[0]) * k, y + crown * (1 - k * k), z * k]),
    );
  }
  return rings(list);
}

/** Prisma de contorno `points` (en el plano perpendicular a `axis`) entre dos cotas. */
export function prism(axis, points, from, to) {
  const place = {
    x: ([z, y], d) => [d, y, z],
    z: ([x, y], d) => [x, y, d],
    y: ([x, z], d) => [x, d, z],
  }[axis];
  // Con más cortes, las caras no salen tan alargadas.
  const fine = points.flatMap((p, i) => {
    const q = points[(i + 1) % points.length];
    const pieces = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 150));
    return Array.from({ length: pieces }, (_, k) =>
      [0, 1].map((a) => p[a] + ((q[a] - p[a]) * k) / pieces),
    );
  });
  return rings([0, 0.5, 1].map((t) => fine.map((p) => place(p, from + (to - from) * t))));
}

/** Contorno con las esquinas redondeadas. */
export function rounded(points, radius) {
  return points.flatMap((p, i) => {
    const [a, b] = [points.at(i - 1), points[(i + 1) % points.length]];
    const toward = (q) => {
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const k = Math.min(radius, d * 0.45) / d;
      return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
    };
    const [s, e] = [toward(a), toward(b)];
    return [0, 0.25, 0.5, 0.75, 1].map((t) =>
      [0, 1].map((k) => (1 - t) ** 2 * s[k] + 2 * t * (1 - t) * p[k] + t * t * e[k]),
    );
  });
}

export const circle = (cx, cy, r, count = 32) =>
  Array.from({ length: count }, (_, i) => {
    const t = ((i + 0.5) / count) * 2 * Math.PI;
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)];
  });
export const rect = (x0, x1, y0, y1, r = 20) =>
  rounded(
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ],
    r,
  );
export const mirror = (points) => points.map(([a, b]) => [-a, b]).reverse();

export const box = (x0, x1, y0, y1, z0, z1) =>
  toBrush(
    new BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate(
      (x0 + x1) / 2,
      (y0 + y1) / 2,
      (z0 + z1) / 2,
    ),
  );
export const ball = (x, y, z, r, sx = 1, sy = 1, sz = 1) =>
  toBrush(new SphereGeometry(r, 28, 18).scale(sx, sy, sz).translate(x, y, z));
/** Barra entre dos puntos; `flat` la aplasta en vertical. */
export function rod(from, to, radius, flat = 1, segments = 14) {
  const [a, b] = [new Vector3(...from), new Vector3(...to)];
  const axis = b.clone().sub(a);
  const geometry = new CylinderGeometry(radius, radius, axis.length(), segments);
  geometry.rotateY(0.1);
  geometry.applyMatrix4(
    new Matrix4().makeRotationFromQuaternion(
      new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), axis.normalize()),
    ),
  );
  const middle = a.add(b).divideScalar(2);
  return toBrush(geometry.scale(1, flat, 1).translate(middle.x, middle.y, middle.z));
}

/** Perfil de ala entre dos z. `lift`: cuánto sube el borde de atrás. */
export function wing({ x0, x1, y, lift, thick, z }) {
  const profile = [];
  const count = 14;
  const at = (t, sign) => {
    const h = thick * (1.6 * Math.sqrt(t) * (1 - t) + 0.12);
    return [x1 + (x0 - x1) * t, y + lift * t * t + sign * h * 0.5];
  };
  for (let i = 0; i <= count; i++) profile.push(at(i / count, 1));
  for (let i = count; i >= 0; i--) profile.push(at(i / count, -1));
  return rings([-1, 0, 1].map((k) => profile.map(([px, py]) => [px, py, k * z])));
}

/** Rueda con el neumático de hombros redondeados y llanta de radios. `side`: hacia dónde mira. */
export function wheel({ x, r, z0, z1, rim, spokes, side }) {
  const [inner, outer] = [z0, z1];
  const circleAt = (radius, z) => circle(x, r, radius, 48).map(([px, py]) => [px, py, side * z]);
  const s = Math.min(28, (outer - inner) * 0.12);
  const tyre = rings([
    circleAt(r - s, inner),
    circleAt(r - s * 0.3, inner + s * 0.35),
    circleAt(r, inner + s),
    circleAt(r, outer - s),
    circleAt(r - s * 0.3, outer - s * 0.35),
    circleAt(r - s, outer),
  ]);
  const range = (a, b) => (side > 0 ? [a, b] : [-b, -a]);
  const dish = 45;
  const well = prism('z', circle(x, r, rim, 48), ...range(outer - dish, outer + 20));
  const windows = Array.from({ length: spokes }, (_, i) => {
    const [t, half] = [(i / spokes) * 2 * Math.PI, (Math.PI / spokes) * 0.62];
    const p = (radius, angle) => [x + radius * Math.cos(angle), r + radius * Math.sin(angle)];
    const shape = [
      p(rim * 0.32, t - half * 0.7),
      p(rim * 0.86, t - half),
      p(rim * 0.9, t),
      p(rim * 0.86, t + half),
      p(rim * 0.32, t + half * 0.7),
    ];
    return prism('z', shape, ...range(outer - dish - 35, outer - dish + 15));
  });
  const hub = prism('z', circle(x, r, rim * 0.2, 20), ...range(outer - dish - 10, outer - 12));
  return union(subtract(tyre, well, ...windows), hub);
}

/** Hunde en `body` lo que caiga dentro de los prismas, hasta la piel de `inner`. */
export const recess = (body, inner, ...tools) =>
  subtract(body, ...tools.flat().map((tool) => subtract(tool, inner)));

export function toStl(brushes) {
  const all = brushes.map(({ geometry }) => {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    return flat.attributes.position.array;
  });
  const good = [];
  for (const p of all) {
    for (let i = 0; i < p.length; i += 9) {
      const t = p.slice(i, i + 9);
      const u = [t[3] - t[0], t[4] - t[1], t[5] - t[2]];
      const v = [t[6] - t[0], t[7] - t[1], t[8] - t[2]];
      const area = Math.hypot(
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      );
      if (area > 1e-3) good.push(t);
    }
  }
  const data = Buffer.alloc(84 + good.length * 50);
  data.writeUInt32LE(good.length, 80);
  good.forEach((t, i) => {
    for (let k = 0; k < 3; k++) {
      // Los STL suelen llevar Z hacia arriba.
      const [x, y, z] = t.slice(k * 3, k * 3 + 3);
      [x, -z, y].forEach((v, a) => data.writeFloatLE(v, 84 + i * 50 + 12 + k * 12 + a * 4));
    }
  });
  return data;
}
