import {
  BoxGeometry,
  type BufferGeometry,
  CapsuleGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Quaternion,
  Shape,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three';
import type { InteriorResult } from '../models/csg.model';
import type { InteriorSettings } from '../models/extras.model';
import type { Point2 } from '../models/piece.model';
import { type Brush, brush, intersect, soupBrush, subtract, union } from './brushes';
import { quarterTurns, slice, turn } from './car-axes';
import { cleanSoup, geometryFromPositions, toTriangleSoup } from './mesh.utils';
import { containsPoint, offsetOutline, traceSections } from './outline';
import { Skin } from './skin';

const TRAY = 1.2;
/** Holgura con la carrocería; la cavidad no es perfectamente lisa. */
const GAP = 0.5;
/** Alto del piloto, de los hombros al casco, a escala 1:32. */
const DRIVER_HEIGHT = 13.5;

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
  // Bajo la parte alta del techo, un poco hacia atrás para dejar sitio al volante.
  const spots = Array.from({ length: Math.floor(front - rear) }, (_, i) => rear + i).filter(
    (z) => roofAt(side * seatX, z) > 0,
  );
  const highest = Math.max(0, ...spots.map((z) => roofAt(side * seatX, z)));
  const tall = spots.filter((z) => roofAt(side * seatX, z) > highest * 0.93);
  const driverZ = tall.length > 0 ? tall[0] * 0.55 + tall[tall.length - 1] * 0.45 : 0;
  const u = Math.min(settings.scale, (highest * 0.93 - 0.8) / DRIVER_HEIGHT);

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
    place(new BoxGeometry(9, 9, 2).rotateX(-0.12), x, 3.5, -5.2),
    place(new BoxGeometry(5, 3.4, 1.6).rotateX(-0.12), x, 8.8, -5.9),
  ];
  const wheelTilt = -0.45;
  const details = union(
    place(new BoxGeometry((2.1 * middle) / u, 4, 4), 0, 0.6, 14.5),
    ...seat(seatX),
    ...seat(-seatX),
    place(new TorusGeometry(4.6, 0.75, 12, 40).rotateX(wheelTilt), side * seatX, 1.6, 9),
    place(new CylinderGeometry(0.9, 0.9, 5, 20).rotateX(Math.PI / 2), side * seatX, 1.4, 11),
  );
  // Nada puede tocar las pestañas de las lunas ni asomar por debajo.
  const limits = prism(offsetOutline(outline, -1.4), top - TRAY / 2, top + 40);
  const tray = subtract(union(plate, intersect(details, limits)), ...holes);

  const limb = (from: Vector3, to: Vector3, radius: number) => {
    const axis = new Vector3().subVectors(to, from);
    const turnTo = new Quaternion().setFromUnitVectors(
      new Vector3(0, 1, 0),
      axis.clone().normalize(),
    );
    const center = new Vector3().addVectors(from, to).divideScalar(2);
    return new CapsuleGeometry(radius, axis.length(), 8, 20)
      .applyQuaternion(turnTo)
      .translate(center.x, center.y, center.z);
  };
  const x = side * seatX;
  const bust = union(
    place(new SphereGeometry(1, 40, 24).scale(5.4, 5.6, 2.9), x, 0.4, -0.6),
    place(new CylinderGeometry(1.7, 1.9, 4, 24), x, 5.8, -0.4),
    place(new SphereGeometry(4, 40, 28).scale(0.92, 1, 1.05), x, 9.4, -0.2),
    ...[-1, 1].map((arm) =>
      place(
        limb(new Vector3(arm * 4.6, 2.6, -0.3), new Vector3(arm * 3.4, 1.4, 5.2), 1.25),
        x,
        0,
        0,
      ),
    ),
  );
  // Rebaje de la visera del casco.
  const face = place(new BoxGeometry(9, 2.3, 1.6), x, 9.5, 3.4);
  const floor = brush(new BoxGeometry(60, 20, 60).translate(x, top - 10, driverZ));
  return {
    tray: back(tray),
    driver: back(subtract(bust, face, floor)),
    warnings: containsPoint(outline, [x, driverZ]) ? [] : ['El piloto queda fuera de la bandeja.'],
  };
}

const brushOf = (geometry: BufferGeometry) => soupBrush(cleanSoup(geometry));

/** Prisma vertical a partir de su planta (x, z). */
function prism(outline: readonly Point2[], from: number, to: number): Brush {
  const shape = new Shape(outline.map(([x, z]) => new Vector2(x, -z)));
  const geometry = new ExtrudeGeometry(shape, { depth: to - from, bevelEnabled: false });
  return brush(geometry.rotateX(-Math.PI / 2).translate(0, from, 0));
}

/** Caja que envuelve un obstáculo con holgura; cada una distinta, para que no queden a ras. */
function around(post: Float32Array, gap: number): Brush {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < post.length; i++) {
    min[i % 3] = Math.min(min[i % 3], post[i]);
    max[i % 3] = Math.max(max[i % 3], post[i]);
  }
  const size = min.map((low, k) => max[k] - low + 2 * gap);
  const [x, y, z] = min.map((low, k) => (low + max[k]) / 2);
  return brush(new BoxGeometry(size[0], size[1], size[2]).translate(x, y, z));
}
