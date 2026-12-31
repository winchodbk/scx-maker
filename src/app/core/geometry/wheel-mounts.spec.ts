import { BoxGeometry, type BufferGeometry, CylinderGeometry, Vector3 } from 'three';
import type { WheelMount } from '../models/car.model';
import type { CutTool, CylinderTool } from '../models/csg.model';
import { FILAMENT_FIT } from '../models/piece.model';
import { bridgeParts } from './join-parts';
import { buildModel } from './csg';
import { detectCar } from './detect';
import { dropStand } from './loose-parts';
import { geometryFromPositions, toTriangleSoup } from './mesh.utils';
import { isBroken } from './rebuild';
import { Skin } from './skin';
import { openEdges, volume } from './spec-helpers';

type Soup = Float32Array<ArrayBuffer>;
const merge = (parts: BufferGeometry[]): Soup =>
  Float32Array.from(parts.flatMap((part) => Array.from(toTriangleSoup(part))));
const box = (size: [number, number, number], at: [number, number, number]) =>
  new BoxGeometry(...size).translate(...at);

const AXLES = [-42, 42];
const wheels = (z: number, width: number) =>
  AXLES.flatMap((x) =>
    [-z, z].map((side) =>
      new CylinderGeometry(10, 10, width, 48).rotateX(Math.PI / 2).translate(x, 10, side),
    ),
  );
/** Monoplaza: cuerpo estrecho, alerón delantero y ruedas por fuera. */
const formula = () =>
  merge([
    box([140, 14, 20], [0, 10, 0]),
    box([30, 12, 18], [-15, 22, 0]),
    box([8, 2, 50], [66, 6, 0]),
    ...wheels(24, 11),
  ]);
/** Ruedas metidas bajo un cuerpo que les tapa la mitad de arriba por el costado. */
const faired = () =>
  merge([box([140, 20, 60], [0, 14, 0]), box([60, 12, 48], [-12, 29, 0]), ...wheels(23, 9)]);

const tool = (x: number, mount: WheelMount, length: number): CylinderTool => ({
  kind: 'cylinder',
  mount,
  wheelWidth: 12,
  center: { x, y: 10, z: 0 },
  diameter: 23,
  length,
  carAxis: 'x',
});
const build = (body: Soup, mount: WheelMount, length: number, rebuild: boolean, base: number) => {
  const cut: CutTool = {
    kind: 'box',
    center: { x: 0, y: base - 25, z: 0 },
    size: { x: 220, y: 50, z: 100 },
  };
  return buildModel({
    body,
    rebuild,
    tools: [tool(42, mount, length), tool(-42, mount, length), cut],
    hollow: { thickness: 1.2, baseHeight: base },
    pieces: [],
    fit: FILAMENT_FIT,
    chassis: null,
    interior: null,
    led: null,
  }).body;
};
/** Vértices cerca de una rueda y a más de `z` del centro. */
const nearWheel = (positions: Soup, z: number) => {
  let count = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const reach = Math.hypot(Math.abs(positions[i]) - 42, positions[i + 1] - 10);
    if (reach < 9 && Math.abs(positions[i + 2]) > z) count++;
  }
  return count;
};

describe('tipo de rueda', () => {
  it('reconoce ruedas descubiertas y dónde están sus caras', () => {
    const found = detectCar(formula(), 'x')!;
    expect(found.axles.map(({ mount }) => mount)).toEqual(['open', 'open']);
    expect(Math.abs(found.axles[0].faces!.outer - 29.5)).toBeLessThan(1);
    expect(Math.abs(found.axles[0].faces!.inner - 18.5)).toBeLessThan(1);
  });

  it('quita las ruedas descubiertas y conserva el cuerpo', () => {
    const body = build(formula(), 'open', 59, true, 3.5);
    expect(nearWheel(body, 18.5)).toBe(0);
    expect(nearWheel(body, 0)).toBeGreaterThan(0);
    // El alerón delantero sigue en su sitio.
    expect(body.some((v, i) => i % 3 === 2 && v > 24 && body[i - 2] > 60)).toBe(true);
  }, 60_000);

  it('bajo una aleta no corta el costado', () => {
    const shell = toTriangleSoup(box([140, 20, 60], [0, 14, 0]));
    const covered = build(shell, 'covered', 55, false, 5);
    const arch = build(shell, 'arch', 66, false, 5);
    const side = (positions: Soup) => {
      let area = 0;
      for (let i = 0; i < positions.length; i += 9) {
        const [ax, ay, az, bx, by, bz, cx, cy, cz] = positions.subarray(i, i + 9);
        if (Math.min(az, bz, cz) > 29.99) {
          area += ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2;
        }
      }
      return area;
    };
    expect(side(covered)).toBeCloseTo(140 * 19, 0);
    expect(side(arch)).toBeLessThan(140 * 19 - 400);
  }, 30_000);

  it('vacía un cuerpo hecho de volúmenes solapados', () => {
    // A 1:64 para que sea rápido.
    const half = (positions: Soup) => positions.map((value) => value / 2);
    const body = half(merge([box([140, 20, 60], [0, 14, 0]), box([60, 12, 48], [-12, 29, 0])]));
    const arch = (x: number): CutTool => ({
      ...tool(x, 'arch', 33),
      center: { x, y: 5, z: 0 },
      diameter: 11.5,
    });
    const base: CutTool = {
      kind: 'box',
      center: { x: 0, y: -20, z: 0 },
      size: { x: 220, y: 45, z: 100 },
    };
    const { body: shell } = buildModel({
      body,
      rebuild: false,
      tools: [arch(21), arch(-21), base],
      hollow: { thickness: 0.96, baseHeight: 2.5 },
      pieces: [],
      fit: FILAMENT_FIT,
      chassis: null,
      interior: null,
      led: null,
    });
    const solid = (140 * 19 * 60 + 60 * 11 * 48) / 8;
    expect(volume(shell)).toBeLessThan(0.35 * solid);
    expect(volume(shell)).toBeGreaterThan(0.1 * solid);
  }, 60_000);

  it('distingue ruedas tapadas por el costado', () => {
    const found = detectCar(faired(), 'x')!;
    expect(found.axles.map(({ mount }) => mount)).toEqual(['covered', 'covered']);
  });
});

describe('reparación', () => {
  it('distingue un sólido de una malla de láminas', () => {
    const solid = toTriangleSoup(new BoxGeometry(140, 30, 60, 10, 4, 6));
    expect(isBroken(solid)).toBe(false);
    expect(isBroken(solid.filter((_, i) => Math.floor(i / 9) % 5 !== 0))).toBe(true);
  });

  it('une una pieza suelta grande, quita la pequeña y respeta lo prohibido', () => {
    const parts = merge([
      new BoxGeometry(60, 10, 20, 12, 2, 4),
      box([4, 10, 20], [40, 0, 0]),
      box([2, 2, 2], [0, 12, 0]),
    ]);
    const joined = bridgeParts(parts, () => false);
    expect(joined.bridges.length).toBeGreaterThan(0);
    expect(joined.loose).toBe(0);
    expect(volume(joined.body)).toBeCloseTo(60 * 10 * 20 + 4 * 10 * 20, 0);
    const blocked = bridgeParts(parts, () => true);
    expect([blocked.bridges.length, blocked.loose]).toEqual([0, 1]);
  });

  it('quita la peana y deja las ruedas', () => {
    const car = formula();
    const stand = toTriangleSoup(box([100, 2.5, 20], [0, 1.25, 0]));
    const cleaned = dropStand(Float32Array.from([...car, ...stand]), 3.5);
    expect(cleaned).toHaveLength(car.length);
    expect(dropStand(car, 3.5)).toHaveLength(car.length);
    expect(openEdges(cleaned)).toBe(0);
  });

  it('el paso de rueda no atraviesa un capó bajo si las ruedas dejan libre el centro', () => {
    // Capó a 16 mm con ruedas de 23: sin franja central, el cilindro asomaría por arriba.
    const low = merge([box([140, 12, 60], [0, 10, 0])]);
    const cut = (inner?: number) =>
      buildModel({
        body: low,
        rebuild: false,
        tools: [{ ...tool(42, 'arch', 70), ...(inner ? { inner } : {}) }],
        hollow: null,
        pieces: [],
        fit: FILAMENT_FIT,
        chassis: null,
        interior: null,
        led: null,
      }).body;
    const hood = (body: Soup) => {
      const skin = new Skin(geometryFromPositions(body.slice()));
      return skin.raycast(new Vector3(42.1, 100, 0.2), new Vector3(0, -1, 0))?.point.y ?? 0;
    };
    expect(hood(cut())).toBe(0);
    expect(hood(cut(14))).toBeCloseTo(16, 3);
  });

  it('distingue una chapa al aire de la piel del coche', () => {
    const car = merge([box([4, 20, 40], [-60, 30, 0]), box([100, 20, 40], [0, 10, 0])]);
    const skin = new Skin(geometryFromPositions(car));
    const [back, up] = [new Vector3(-1, 0, 0), new Vector3(0, 1, 0)];
    // En BoxGeometry, los triángulos 2 y 3 son la cara -X.
    expect(skin.isPlate(2, back, 6, [up])).toBe(true);
    expect(skin.isPlate(14, back, 6, [up])).toBe(false);
  });
});
