import type { Vec3 } from '../models/car.model';

/**
 * Elevación de un extremo del chasis. Los bajos de casi todos los coches suben detrás
 * del eje trasero, y a menudo también en el morro: una placa plana asomaría.
 */
export interface EndBend {
  /** Empieza a subir aquí… */
  readonly start: number;
  /** …y desde aquí sigue la pendiente de los bajos. */
  readonly end: number;
  /** Cero fuera del extremo. */
  readonly rise: (z: number) => number;
}

const STEP = 0.5;
/** Tramo final (fracción del largo) que se ignora: es la curva del paragolpes. */
const BUMPER = { tail: 0.04, nose: 0.015 };
/** Por debajo de esto (mm) no merece la pena doblar la placa. */
const MIN_RISE = 0.4;

/**
 * Calcula cuánto hay que subir un extremo para dejarlo a ras de los bajos de `body`.
 * Ejes locales del chasis: Y arriba, Z hacia el morro. `start` es el primer punto
 * libre tras las piezas mecánicas y `wheelEnd`, donde acaba el hueco de la rueda.
 * `direction`: -1 la cola, 1 el morro.
 */
export function findEndBend(
  body: Float32Array,
  bottom: number,
  start: number,
  wheelEnd: number,
  direction: 1 | -1,
): EndBend | null {
  if (direction === 1) {
    // El morro es la cola del coche visto en un espejo.
    const mirrored = body.map((value, i) => (i % 3 === 2 ? -value : value));
    const found = findRise(mirrored, bottom, -start, -wheelEnd, BUMPER.nose);
    return found && { start, end: -found.end, rise: (z) => found.rise(-z) };
  }
  return findRise(body, bottom, start, wheelEnd, BUMPER.tail);
}

function findRise(
  body: Float32Array,
  bottom: number,
  start: number,
  wheelEnd: number,
  bumper: number,
): EndBend | null {
  let [min, max] = [Infinity, -Infinity];
  for (let i = 2; i < body.length; i += 3) {
    min = Math.min(min, body[i]);
    max = Math.max(max, body[i]);
  }
  const from = min + (max - min) * bumper;
  const count = Math.floor((wheelEnd - from) / STEP);
  if (count < 6) {
    return null;
  }

  // Punto más bajo de cada sección: siempre está en una arista.
  const lowest = new Float64Array(count).fill(Infinity);
  for (let t = 0; t < body.length; t += 9) {
    for (let k = 0; k < 3; k++) {
      let [a, b] = [t + k * 3, t + ((k + 1) % 3) * 3];
      if (body[a + 2] > body[b + 2]) [a, b] = [b, a];
      const [az, bz] = [body[a + 2], body[b + 2]];
      const last = Math.min(count - 1, Math.floor((bz - from) / STEP));
      for (let i = Math.max(0, Math.ceil((az - from) / STEP)); i <= last; i++) {
        const s = bz > az ? (from + i * STEP - az) / (bz - az) : 0;
        lowest[i] = Math.min(lowest[i], body[a + 1] + s * (body[b + 1] - body[a + 1]));
      }
    }
  }
  const points = Array.from(lowest, (y, i) => [from + i * STEP, y]).filter(([, y]) =>
    Number.isFinite(y),
  );
  if (points.length < 6) {
    return null;
  }

  const mz = points.reduce((sum, [z]) => sum + z, 0) / points.length;
  const my = points.reduce((sum, [, y]) => sum + y, 0) / points.length;
  const spread = points.reduce((sum, [z]) => sum + (z - mz) ** 2, 0);
  // Pendiente limitada: hacia atrás sube o se mantiene, sin pasar de unos 20°.
  const slope = clamp(
    points.reduce((sum, [z, y]) => sum + (z - mz) * (y - my), 0) / spread,
    -0.35,
    0,
  );
  const line = (z: number) => Math.max(0, my + slope * (z - mz) - bottom);
  if (Math.max(line(wheelEnd), line(from)) < MIN_RISE) {
    return null;
  }
  // La rampa no pasa de 45°.
  const end = Math.min(wheelEnd, start - line(wheelEnd));
  const height = line(end);
  return {
    start,
    end,
    rise: (z) => (z >= start ? 0 : z >= end ? (height * (start - z)) / (start - end) : line(z)),
  };
}

/** Sube los extremos de una malla (`amount` = 1) o los baja (`amount` = -1). */
export function bend(
  positions: Float32Array<ArrayBuffer>,
  ends: readonly EndBend[],
  amount: number,
): Float32Array<ArrayBuffer> {
  // Los triángulos se parten por los dobleces para que las caras sigan siendo planas.
  const folds = ends.flatMap(({ start, end }) => [start, end]);
  const out = folds.reduce(splitAt, positions.slice());
  for (let i = 0; i < out.length; i += 3) out[i + 1] += amount * riseAt(ends, out[i + 2]);
  return out;
}

export function bendPoint(point: Vec3, ends: readonly EndBend[]): Vec3 {
  return { ...point, y: point.y + riseAt(ends, point.z) };
}

const riseAt = (ends: readonly EndBend[], z: number) =>
  ends.reduce((sum, { rise }) => sum + rise(z), 0);

/** Divide los triángulos que cruzan el plano Z = `at`. Siempre devuelve una copia. */
function splitAt(positions: Float32Array<ArrayBuffer>, at: number): Float32Array<ArrayBuffer> {
  const plane = Math.fround(at);
  const source = positions.slice();
  // Un vértice casi en el plano se lleva a él: evita triángulos como agujas.
  for (let i = 2; i < source.length; i += 3) {
    if (Math.abs(source[i] - plane) < 1e-4) source[i] = plane;
  }
  const extra: number[] = [];
  let length = 0;
  const vertex = (t: number, k: number) => {
    const i = t + (k % 3) * 3;
    return [source[i], source[i + 1], source[i + 2]];
  };
  const out = new Float32Array(source.length);
  for (let t = 0; t < source.length; t += 9) {
    const side = [0, 1, 2].map((k) => Math.sign(source[t + k * 3 + 2] - plane));
    if (!side.includes(1) || !side.includes(-1)) {
      out.set(source.subarray(t, t + 9), length);
      length += 9;
      continue;
    }
    const onPlane = side.indexOf(0);
    if (onPlane >= 0) {
      const [a, b, c] = [0, 1, 2].map((k) => vertex(t, onPlane + k));
      const m = cross(b, c, plane);
      extra.push(...a, ...b, ...m, ...a, ...m, ...c);
    } else {
      // El vértice que queda solo a su lado del plano.
      const lone = side.findIndex((value) => value !== side[0] && value !== side[1]);
      const k = lone >= 0 ? lone : side[0] === side[2] ? 1 : 0;
      const [a, b, c] = [0, 1, 2].map((n) => vertex(t, k + n));
      const [ab, ac] = [cross(a, b, plane), cross(a, c, plane)];
      extra.push(...a, ...ab, ...ac, ...ab, ...b, ...c, ...ab, ...c, ...ac);
    }
  }
  const result = new Float32Array(length + extra.length);
  result.set(out.subarray(0, length));
  result.set(extra, length);
  return result;
}

/** Corte de una arista con el plano. No depende del sentido: los vecinos dan el mismo punto. */
function cross(a: readonly number[], b: readonly number[], plane: number): number[] {
  const [p, q] = a[2] < b[2] ? [a, b] : [b, a];
  const s = (plane - p[2]) / (q[2] - p[2]);
  return [p[0] + s * (q[0] - p[0]), p[1] + s * (q[1] - p[1]), plane];
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
