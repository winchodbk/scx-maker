import type { CylinderTool } from '../models/csg.model';

/** Los vértices más próximos que esto (mm) se consideran el mismo. */
const WELD = 1e-3;
/** Múltiplo del radio hasta el que una pieza suelta se considera resto de la rueda. */
const WHEEL_ZONE = 1.5;

/**
 * Elimina las piezas sueltas que caen por completo en la zona de una rueda: trozos
 * de neumático o de forro que el corte deja flotando. El resto de piezas sueltas
 * (limpiaparabrisas, faros…) son del modelo y se conservan.
 */
export function dropWheelDebris(
  positions: Float32Array<ArrayBuffer>,
  arches: readonly CylinderTool[],
): Float32Array<ArrayBuffer> {
  const part = connectedParts(positions);
  const reach = arches.map(() => new Float64Array(positions.length / 9));
  /** Distancia mínima al plano central. */
  const nearest = arches.map(() => new Float64Array(positions.length / 9).fill(Infinity));
  arches.forEach((arch, a) => {
    const axis = arch.carAxis === 'x' ? 0 : 2;
    const center = arch.center[arch.carAxis];
    for (let i = 0; i < positions.length; i += 3) {
      const id = part[Math.floor(i / 9)];
      const distance = Math.hypot(positions[i + axis] - center, positions[i + 1] - arch.center.y);
      reach[a][id] = Math.max(reach[a][id], distance);
      const across = Math.abs(
        positions[i + 2 - axis] - (axis === 0 ? arch.center.z : arch.center.x),
      );
      nearest[a][id] = Math.min(nearest[a][id], across);
    }
  });

  const isDebris = (id: number) =>
    arches.some(
      (arch, a) =>
        reach[a][id] < (arch.diameter / 2) * WHEEL_ZONE &&
        // Entre las ruedas descubiertas hay alerones y suspensión que no son restos.
        (arch.mount !== 'open' || nearest[a][id] > arch.length / 2 - arch.wheelWidth - 1),
    );
  const out = new Float32Array(positions.length);
  let length = 0;
  for (let t = 0; t < part.length; t++) {
    if (!isDebris(part[t])) {
      out.set(positions.subarray(t * 9, t * 9 + 9), length);
      length += 9;
    }
  }
  return out.slice(0, length);
}

/**
 * Quita la peana o el suelo de exposición que traen algunos modelos: piezas largas y bajas
 * que bajan claramente de los bajos (`sill`) y no son ruedas.
 */
export function dropStand(
  positions: Float32Array<ArrayBuffer>,
  sill: number,
): Float32Array<ArrayBuffer> {
  const part = connectedParts(positions);
  const boxes = new Map<number, { min: number[]; max: number[] }>();
  const whole = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (let i = 0; i < positions.length; i++) {
    const id = part[Math.floor(i / 9)];
    let box = boxes.get(id);
    if (!box) {
      boxes.set(
        id,
        (box = { min: [...whole.min].fill(Infinity), max: [-Infinity, -Infinity, -Infinity] }),
      );
    }
    for (const { min, max } of [box, whole]) {
      min[i % 3] = Math.min(min[i % 3], positions[i]);
      max[i % 3] = Math.max(max[i % 3], positions[i]);
    }
  }
  const size = ({ min, max }: { min: number[]; max: number[] }) => max.map((v, k) => v - min[k]);
  const [w, h, d] = size(whole);
  const stands = new Set(
    [...boxes].flatMap(([id, box]) => {
      const [bw, , bd] = size(box);
      const long = Math.max(bw, bd) > 0.35 * Math.max(w, d);
      const low = box.min[1] < sill * 0.4 && box.max[1] < 0.6 * h;
      return long && low ? [id] : [];
    }),
  );
  return stands.size === 0
    ? positions
    : positions.filter((_, i) => !stands.has(part[Math.floor(i / 9)]));
}

/** Se queda solo con la pieza conexa de más triángulos. */
export function keepLargestPart(positions: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> {
  const part = connectedParts(positions);
  const count = new Int32Array(part.length);
  let largest = 0;
  for (const id of part) {
    count[id]++;
    if (count[id] > count[largest]) largest = id;
  }
  return positions.filter((_, i) => part[Math.floor(i / 9)] === largest);
}

/** Para cada triángulo, un identificador (menor que el nº de triángulos) de su pieza. */
export function connectedParts(positions: Float32Array): Int32Array {
  const parent = Int32Array.from({ length: positions.length / 9 }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };

  const firstTriangle = new Map<string, number>();
  for (let i = 0; i < positions.length; i += 3) {
    const triangle = Math.floor(i / 9);
    const key = `${Math.round(positions[i] / WELD)},${Math.round(positions[i + 1] / WELD)},${Math.round(positions[i + 2] / WELD)}`;
    const other = firstTriangle.get(key);
    if (other === undefined) {
      firstTriangle.set(key, triangle);
    } else {
      parent[find(triangle)] = find(other);
    }
  }
  return parent.map((_, i) => find(i));
}
