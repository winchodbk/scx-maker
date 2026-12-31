import {
  BoxGeometry,
  type BufferGeometry,
  CapsuleGeometry,
  CylinderGeometry,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import type { FigureKind } from '../models/extras.model';
import { type Brush, brush, intersect, subtract, union } from './brushes';

/** Lo que se hunde la cintura en el asiento, como en un deportivo. La figura se corta ahí. */
const SUNK = 2.4;
/** Alto de la figura, del corte a lo alto del casco, en mm a 1:32. */
export const FIGURE_HEIGHT = 13.9 - SUNK;
/** Volante de los coches con bandeja, respecto al asiento. */
export const STEERING = { y: 1, z: 9, radius: 4.6, tilt: -0.45 };

type Point = readonly [number, number, number];

const HEAD: Point = [0, 9.5, 0];

/** Un pelo de desorden por pieza: si coinciden vértices o caras, el corte deja aristas abiertas. */
let count = 0;
const at = (geometry: BufferGeometry, [x, y, z]: Point): Brush => {
  count++;
  const nudge = (k: number) => 0.012 * Math.sin(count * k);
  return brush(
    geometry
      .rotateY(0.021 * Math.sin(count * 1.7))
      .translate(x + nudge(2.3), y + nudge(3.1), z + nudge(4.7)),
  );
};
const ellipsoid = (center: Point, [x, y, z]: Point): Brush =>
  at(new SphereGeometry(1, 36, 24).scale(x, y, z), center);
const box = (center: Point, size: Point, tilt = 0): Brush =>
  at(new BoxGeometry(...size).rotateX(tilt), center);

function limb(from: Point, to: Point, radius: number): Brush {
  const [a, b] = [new Vector3(...from), new Vector3(...to)];
  const axis = b.clone().sub(a);
  const turn = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), axis.clone().normalize());
  const { x, y, z } = a.add(b).divideScalar(2);
  return at(new CapsuleGeometry(radius, axis.length(), 6, 16).applyQuaternion(turn), [x, y, z]);
}

/**
 * Envuelve unos puntos y rellena por debajo hasta la base, metiéndose hacia `foot` a 45°.
 * Lo que quedaría en el aire se imprime así sin soportes.
 */
function grounded(points: readonly Vector3[], foot: readonly [number, number]): Brush {
  const below = points.map(({ x, y, z }) => {
    const [dx, dz] = [foot[0] - x, foot[1] - z];
    const distance = Math.hypot(dx, dz) || 1;
    const step = Math.min(1, (y - SUNK + 1) / distance);
    return new Vector3(x + dx * step, SUNK - 1, z + dz * step);
  });
  return at(new ConvexGeometry([...points, ...below]), [0, 0, 0]);
}

const ballPoints = ([x, y, z]: Point, radius: number): Vector3[] => {
  const { position } = new SphereGeometry(radius, 14, 10).attributes;
  return Array.from({ length: position.count }, (_, i) =>
    new Vector3().fromBufferAttribute(position, i).add(new Vector3(x, y, z)),
  );
};
const boxPoints = ([x, y, z]: Point, size: Point, tilt: number): Vector3[] => {
  const { position } = new BoxGeometry(...size).rotateX(tilt).attributes;
  return Array.from({ length: position.count }, (_, i) =>
    new Vector3().fromBufferAttribute(position, i).add(new Vector3(x, y, z)),
  );
};

/** Saliente en cuña del casco, hacia delante (1) o hacia atrás (-1), con la cara inferior a 45°. */
function ledge(side: number, y: number, z: number, width: number, out: number): Brush {
  const arc = (height: number, depth: number, half: number) =>
    Array.from({ length: 13 }, (_, i) => {
      const angle = (i / 12) * Math.PI;
      return new Vector3(
        Math.cos(angle) * half,
        height,
        side * (z - 2.2 + Math.sin(angle) * (depth + 2.2)),
      );
    });
  return at(
    new ConvexGeometry([
      ...arc(y + 0.5, out - 0.3, width),
      ...arc(y, out, width),
      ...arc(y - out - 0.2, -0.2, width - 0.3),
    ]),
    [0, 0, 0],
  );
}

/** Pecho y hombros. `grow` los engorda para sacar de ahí cinturones y costuras. */
const chest = (grow: number): Brush =>
  union(
    ellipsoid([0, 1.3, -0.5], [4.5 + grow, 5.1 + grow, 2.75 + grow]),
    limb([-3.3, 3.7, -0.5], [3.31, 3.71, -0.49], 1.75 + grow),
  );

/** Tira pegada al pecho, entre dos puntos vistos de frente. */
function strap([x0, y0]: readonly [number, number], [x1, y1]: readonly [number, number]): Brush {
  const length = Math.hypot(x1 - x0, y1 - y0);
  const band = new BoxGeometry(1.15, length, 8).rotateZ(Math.atan2(x0 - x1, y1 - y0));
  return intersect(chest(0.45), at(band, [(x0 + x1) / 2, (y0 + y1) / 2, 3.2]));
}

/** Brazo con el codo doblado; `hand` es la posición de la mano, en el lado +X. */
function arm(side: number, elbow: Point, hand: Point): Brush[] {
  const mirror = ([x, y, z]: Point): Point => [side * x, y + 0.01 * side, z];
  const [from, to] = [mirror(elbow), mirror([hand[0], hand[1] + 0.1, hand[2] + 0.3])];
  return [
    limb(mirror([4.5, 3.4, -0.4]), from, 1.35),
    grounded([...ballPoints(from, 1.1), ...ballPoints(to, 1.2)], [from[0], from[2]]),
  ];
}

/** Casco integral con la visera hundida; con `peak`, la visera parasol de los rallies. */
function helmet(peak: boolean): Brush {
  const [x, y, z] = HEAD;
  const shell = (grow: number) =>
    union(
      ellipsoid([x, y + 0.2, z - 0.1], [3.65 + grow, 4 + grow, 4.15 + grow]),
      // Mentonera.
      ellipsoid([x + 0.01, y - 1.75, z + 0.95], [2.95 + grow, 2 + grow, 3.45 + grow]),
    );
  const window = box([x, y + 0.35, z + 4.1], [6.6, 2.5, 5]);
  const vents = [-1, 1].map((side) => box([x + side * 1.1, y - 2, z + 4.3], [1.1, 0.5, 1.2]));
  const body = subtract(shell(0), subtract(window, shell(-0.5)), ...vents);
  const rim = limb([x - 2, y - 3.1, z + 0.2], [x + 2.01, y - 3.09, z + 0.21], 0.9);
  const extras = peak
    ? [
        ledge(1, y + 2.7, z + 3.2, 2.9, 1.7),
        // Intercomunicador.
        ellipsoid([x + 3.5, y - 0.9, z - 0.2], [0.75, 1.2, 1.2]),
        ellipsoid([x - 3.5, y - 0.9, z - 0.2], [0.75, 1.2, 1.2]),
      ]
    : [
        // Alerón trasero del casco y botones de la pantalla.
        ledge(-1, y + 2.4, z + 3.5, 1.8, 0.9),
        ellipsoid([x + 3.45, y + 0.35, z + 0.9], [0.55, 0.75, 0.75]),
        ellipsoid([x - 3.45, y + 0.35, z + 0.9], [0.55, 0.75, 0.75]),
      ];
  return union(body, rim, ...extras);
}

/** Cabeza sin casco, con pelo, orejas y nariz. */
function head(): Brush {
  const [x, y, z] = [HEAD[0], HEAD[1] - 0.6, HEAD[2]];
  const hair = subtract(
    ellipsoid([x, y + 0.45, z - 0.35], [3.05, 3.75, 3.5]),
    // Cara y nuca despejadas.
    box([x, y - 1.6, z + 3.2], [9, 6.4, 4.4], -0.12),
    box([x, y - 3.4, z], [9, 3, 12]),
  );
  // Gafas de sol pegadas a la cara.
  const glasses = intersect(
    ellipsoid([x, y, z], [2.98, 3.85, 3.4]),
    box([x, y + 0.5, z + 2.6], [4.8, 1.05, 4]),
  );
  return union(
    ellipsoid([x, y, z], [2.7, 3.55, 3.05]),
    ellipsoid([x + 0.01, y - 1.7, z + 0.7], [1.9, 1.8, 2.2]),
    hair,
    ellipsoid([x, y - 0.45, z + 3.05], [0.5, 0.85, 0.75]),
    ellipsoid([x + 2.75, y - 0.1, z - 0.1], [0.5, 0.95, 0.65]),
    ellipsoid([x - 2.75, y - 0.1, z - 0.1], [0.5, 0.95, 0.65]),
    glasses,
  );
}

/**
 * Persona sentada, mirando a +Z y cortada cerca de la cintura (Y = 0). Se imprime de pie sobre
 * ese corte, sin soportes.
 */
export function buildFigure(kind: FigureKind | 'codriver'): Brush {
  count = 0;
  const { z, radius } = STEERING;
  const y = STEERING.y + SUNK;
  // El cuello se abre en cono hasta la barbilla para que nada empiece en el aire.
  const hasHelmet = kind !== 'street';
  const neck = hasHelmet
    ? at(new CylinderGeometry(3.3, 1.7, 3.4, 32).scale(0.95, 1, 1.15), [0, 5.7, 0.25])
    : at(new CylinderGeometry(2.2, 1.9, 4.4, 28), [0, 5.7, 0.1]);
  const parts: Brush[] = [neck];
  const wheelHand: Point = [radius - 0.9, y + 1.5, z - 1.3];
  switch (kind) {
    case 'street':
      parts.push(
        head(),
        // Cuello de la camisa y cinturón cruzado.
        at(new TorusGeometry(2.1, 0.6, 10, 28).rotateX(Math.PI / 2 - 0.2), [0, 5, -0.1]),
        strap([3.4, 5], [-3.2, -1.5]),
        ...arm(1, [5.3, 2.9, 3], wheelHand),
        ...arm(-1, [5.5, 2.7, 2.6], [radius - 0.4, y - 0.3, z - 1.1]),
      );
      break;
    case 'codriver':
      parts.push(
        helmet(true),
        ...harness(),
        ...arm(1, [5.4, 2.7, 2], [2.6, 3.4, 5.6]),
        ...arm(-1, [5.4, 2.7, 2], [2.6, 3.4, 5.6]),
        // Libreta de notas.
        grounded(boxPoints([0, 4, 6.4], [5.2, 0.8, 4], 0.6), [0, 3]),
      );
      break;
    case 'formula':
      parts.push(
        helmet(false),
        ...harness(),
        // Protector de cuello.
        ellipsoid([0, 5.3, -0.7], [3.3, 1.1, 2.7]),
        ...arm(1, [4.7, 2.9, 2.8], [2.5, 3.9, 6.6]),
        ...arm(-1, [4.7, 2.9, 2.8], [2.5, 3.9, 6.6]),
        // Volante pequeño y casi rectangular.
        grounded(boxPoints([0, 4.1, 7.5], [5.8, 2.7, 0.9], -0.35), [0, 4]),
      );
      break;
    default:
      parts.push(
        helmet(true),
        ...harness(),
        ...arm(1, [5.3, 2.9, 3], wheelHand),
        ...arm(-1, [5.3, 2.9, 3], wheelHand),
      );
  }
  // Un pelo por encima del asiento, para que no queden dos caras a ras.
  const waist = brush(new BoxGeometry(40, 20, 60).translate(0, SUNK - 9.98, 0));
  const figure = subtract(union(chest(0), ...parts), waist);
  return brush(figure.geometry.translate(0, -SUNK, 0));
}

const harness = (): Brush[] => [
  strap([2.2, 5.6], [1.3, -1]),
  strap([-2.2, 5.6], [-1.3, -1]),
  strap([-3.6, 0.9], [3.6, 0.93]),
];
