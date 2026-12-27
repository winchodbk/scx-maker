import { BoxGeometry, BufferGeometry, Vector3 } from 'three';
import { type ChassisSettings, SCALEXTRIC_PROFILE } from '../models/chassis.model';
import type { CutTool, HollowSettings } from '../models/csg.model';
import { FILAMENT_FIT, type SkinRegion } from '../models/piece.model';
import { intersect, soupBrush } from './brushes';
import { buildFitTest } from './chassis';
import { buildModel, subtractTools } from './csg';
import {
  dropInvalidTriangles,
  geometryFromPositions,
  rotate90,
  toTriangleSoup,
} from './mesh.utils';
import { offsetOutline, signedArea } from './outline';
import { Skin, mirrorRegion } from './skin';
import { openEdges, volume } from './spec-helpers';

const build = (
  body: Float32Array<ArrayBuffer>,
  tools: CutTool[],
  hollow: HollowSettings | null,
  pieces: SkinRegion[] = [],
) =>
  buildModel({
    rebuild: false,
    body,
    tools,
    hollow,
    pieces,
    fit: FILAMENT_FIT,
    chassis: null,
    interior: null,
    led: null,
  });

const cylinder = (x: number): CutTool => ({
  kind: 'cylinder',
  mount: 'arch',
  wheelWidth: 10,
  center: { x, y: 0, z: 0 },
  diameter: 20,
  length: 60,
  carAxis: 'x',
});
const block = (): BufferGeometry => new BoxGeometry(140, 40, 50, 20, 6, 8);
const discArea = (96 / 2) * 100 * Math.sin((2 * Math.PI) / 96); // polígono de 96 lados, r = 10

describe('subtractTools', () => {
  it('quita el volumen exacto de los dos cilindros y deja la malla estanca', () => {
    const result = subtractTools(toTriangleSoup(block()), [cylinder(40), cylinder(-40)]);
    expect(volume(result)).toBeCloseTo(140 * 40 * 50 - 2 * discArea * 50, -1);
    expect(openEdges(result)).toBe(0);
  });

  it('admite cilindros solapados', () => {
    const result = subtractTools(toTriangleSoup(block()), [cylinder(5), cylinder(-5)]);
    expect(volume(result)).toBeLessThan(140 * 40 * 50 - discArea * 50);
    expect(volume(result)).toBeGreaterThan(140 * 40 * 50 - 2 * discArea * 50);
    expect(openEdges(result)).toBe(0);
  });

  it('corta también una malla abierta', () => {
    const soup = toTriangleSoup(block());
    const open = soup.filter((_, i) => {
      const t = Math.floor(i / 9) * 9;
      return !(soup[t + 1] === -20 && soup[t + 4] === -20 && soup[t + 7] === -20);
    });
    const result = subtractTools(open, [cylinder(40), cylinder(-40)]);
    expect(result.length).toBeGreaterThan(0);
    expect(result.every(Number.isFinite)).toBe(true);
  });
});

describe('buildModel', () => {
  const base: CutTool = {
    kind: 'box',
    center: { x: 0, y: -40, z: 0 },
    size: { x: 210, y: 50, z: 75 }, // corta en y = -15
  };
  const hollow = { thickness: 2, baseHeight: -15 };
  const shell = (body: BufferGeometry) =>
    build(toTriangleSoup(body), [cylinder(40), cylinder(-40), base], hollow).body;

  it('deja una pared del grosor pedido, abierta por abajo', () => {
    const result = shell(block());
    // Lejos de las ruedas, los vértices interiores están a 2 mm de la piel.
    const roof: number[] = [];
    const side: number[] = [];
    for (let i = 0; i < result.length; i += 3) {
      const [x, y, z] = result.subarray(i, i + 3);
      if (Math.abs(x) > 15) continue;
      if (Math.abs(z) < 15 && y < 19.9 && y > 0) roof.push(20 - y);
      if (Math.abs(y) < 8 && z < 24.9 && z > 10) side.push(25 - z);
    }
    for (const wall of [roof, side]) {
      expect(wall.length).toBeGreaterThan(0);
      expect(Math.min(...wall)).toBeGreaterThan(1.95);
      expect(Math.max(...wall)).toBeLessThan(2.05);
    }
    // Suelo: ningún triángulo del plano de corte tapa el centro.
    for (let i = 0; i < result.length; i += 3) {
      const [x, y, z] = result.subarray(i, i + 3);
      if (Math.abs(y + 15) < 1e-3 && Math.abs(x) < 20) expect(Math.abs(z)).toBeGreaterThan(20);
    }
  });

  it('avisa si la pared es tan gruesa que no queda hueco', () => {
    expect(() =>
      build(toTriangleSoup(block()), [base], { thickness: 30, baseHeight: -15 }),
    ).toThrow('No queda hueco');
  });

  it('separa una luna del techo: enrasada, con holgura y con pestaña por dentro', () => {
    const skin = new Skin(block().toNonIndexed());
    const corners = [
      [-8, -6],
      [8, -6],
      [8, 6],
      [-8, 6],
    ].map(([x, z]) => skin.raycast(new Vector3(x, 50, z), new Vector3(0, -1, 0))!);
    const region = skin.regionFromPoints(corners, false)!;
    const model = build(toTriangleSoup(block()), [base], hollow, [region]);

    const [piece] = model.pieces;
    const extent = (p: Float32Array, axis: number, keep: (y: number) => boolean) => {
      let max = -Infinity;
      for (let i = 0; i < p.length; i += 3) if (keep(p[i + 1])) max = Math.max(max, p[i + axis]);
      return max;
    };
    expect(extent(piece, 1, () => true)).toBeCloseTo(20, 2); // enrasada con el techo
    expect(extent(piece, 0, (y) => y > 19.9)).toBeCloseTo(8 - FILAMENT_FIT.clearance, 1);
    expect(extent(piece, 0, (y) => y < 17.9)).toBeCloseTo(8 + FILAMENT_FIT.flangeWidth, 1);
    expect(openEdges(piece)).toBe(0);

    // La carrocería tiene el hueco: nada la toca en vertical por el centro.
    const body = new Skin(geometryFromPositions(model.body));
    expect(body.raycast(new Vector3(0, 50, 0), new Vector3(0, -1, 0))).toBeNull();
    expect(body.raycast(new Vector3(9, 50, 0), new Vector3(0, -1, 0))).not.toBeNull();
  });

  it('quita los restos sueltos de la rueda y conserva las demás piezas', () => {
    const debris = new BoxGeometry(1, 1, 1).translate(52, 0, 40);
    const wiper = new BoxGeometry(1, 1, 1).translate(0, 30, 0);
    const parts = [block(), debris, wiper].flatMap((g) => Array.from(toTriangleSoup(g)));
    const result = build(new Float32Array(parts), [cylinder(40), cylinder(-40)], null).body;
    const has = (axis: number, min: number) => result.some((v, i) => i % 3 === axis && v > min);
    expect(has(1, 30)).toBe(true); // limpiaparabrisas
    expect(has(2, 39)).toBe(false); // resto de rueda
  });
});

describe('chasis', { timeout: 30_000 }, () => {
  const settings: ChassisSettings = {
    profile: SCALEXTRIC_PROFILE,
    carAxis: 'x',
    forward: 1,
    frontAxle: 40,
    rearAxle: -40,
    frontTrack: 57,
    rearTrack: 57,
    openWheels: false,
    frontArchRadius: 12,
    rearArchRadius: 12,
    magnet: false,
    guide: 'standard',
  };
  const wheel = (x: number): CutTool => ({
    kind: 'cylinder',
    mount: 'arch',
    wheelWidth: 10,
    center: { x, y: 10, z: 0 },
    diameter: 24,
    length: 66,
    carAxis: 'x',
  });
  const model = (chassis: ChassisSettings, pieces: SkinRegion[] = []) =>
    buildModel({
      body: toTriangleSoup(new BoxGeometry(140, 36, 60, 20, 6, 8).translate(0, 20, 0)),
      tools: [
        wheel(40),
        wheel(-40),
        { kind: 'box', center: { x: 0, y: -15.5, z: 0 }, size: { x: 210, y: 40, z: 90 } },
      ],
      hollow: { thickness: 2, baseHeight: 4.5 },
      rebuild: false,
      pieces,
      fit: FILAMENT_FIT,
      chassis,
      interior: null,
      led: null,
    });

  it('encaja en la carrocería sin tocarla y con los ejes pasantes', () => {
    const { body, chassis, warnings } = model(settings);
    expect(warnings).toEqual([]);
    expect(openEdges(chassis!)).toBe(0);
    const overlap = intersect(soupBrush(body), soupBrush(chassis!));
    expect(Math.abs(volume(toTriangleSoup(overlap.geometry)))).toBeLessThan(0.5);

    // Cada eje pasa limpio por sus dos soportes, a la altura de media rueda.
    const skin = new Skin(geometryFromPositions(chassis!));
    const across = new Vector3(0, 0, 1);
    for (const x of [40, -40]) {
      expect(skin.raycast(new Vector3(x, 19.5 / 2, -50), across)).toBeNull();
      expect(skin.raycast(new Vector3(x, 19.5 / 2 + 2, -50), across)).not.toBeNull();
    }
  });

  it('si hay una luna en el centro, pone los tornillos traseros a los lados', () => {
    const roof = new Skin(new BoxGeometry(140, 36, 60).translate(0, 20, 0).toNonIndexed());
    const corners = [
      [-69, -14],
      [-50, -14],
      [-50, 14],
      [-69, 14],
    ].map(([x, z]) => roof.raycast(new Vector3(x, 90, z), new Vector3(0, -1, 0))!);
    const { warnings, chassis } = model(settings, [roof.regionFromPoints(corners, false)!]);
    expect(warnings).toEqual([]);
    const skin = new Skin(geometryFromPositions(chassis!));
    const drilled = (z: number) =>
      Array.from({ length: 30 }, (_, i) => -66 + i * 0.5).some(
        (x) => skin.raycast(new Vector3(x, 0, z), new Vector3(0, 1, 0)) === null,
      );
    expect(drilled(0)).toBe(false);
    expect(Array.from({ length: 24 }, (_, i) => i + 1).some((z) => drilled(z) && drilled(-z))).toBe(
      true,
    );
  });

  it('el hueco para el imán está abierto por arriba y no atraviesa el suelo', () => {
    const { chassis, warnings } = model({ ...settings, magnet: true });
    expect(warnings).toEqual([]);
    expect(openEdges(chassis!)).toBe(0);
    // Delante del motor (la cuna acaba en x ≈ 10,3).
    const skin = new Skin(geometryFromPositions(chassis!));
    const floor = skin.raycast(new Vector3(16, 30, 3), new Vector3(0, -1, 0))!;
    expect(floor.point.y).toBeCloseTo(2, 3);
  });

  it('avisa si el motor no cabe entre los ejes', () => {
    expect(() => model({ ...settings, rearAxle: 0 })).toThrow('El motor no cabe');
  });

  it('la prueba de encaje es una malla cerrada', () => {
    const test = buildFitTest(SCALEXTRIC_PROFILE);
    expect(openEdges(test)).toBe(0);
    expect(volume(test)).toBeGreaterThan(1000);
  });
});

describe('Skin', () => {
  it('un clic selecciona la cara hasta sus aristas', () => {
    const skin = new Skin(block().toNonIndexed());
    const hit = skin.raycast(new Vector3(3, 50, 3), new Vector3(0, -1, 0))!;
    const region = skin.regionFromTriangles(skin.grow(hit.triangle, 10))!;
    expect(region.frame.n.y).toBeCloseTo(1, 6);
    expect(Math.abs(signedArea(region.outline) - 140 * 50)).toBeLessThan(140);
    expect(mirrorRegion(region, 'x')).toBeNull(); // cruza el centro: no se duplica
  });

  it('una zona lateral se refleja al otro lado', () => {
    const skin = new Skin(block().toNonIndexed());
    const hit = skin.raycast(new Vector3(0, 0, 90), new Vector3(0, 0, -1))!;
    const mirrored = mirrorRegion(skin.regionFromTriangles(skin.grow(hit.triangle, 10))!, 'x')!;
    expect(mirrored.frame.n.z).toBeCloseTo(-1, 6);
    expect(mirrored.frame.origin.z).toBeCloseTo(-25, 6);
    expect(signedArea(mirrored.outline)).toBeGreaterThan(0);
  });

  it('desplaza contornos hacia fuera y hacia dentro', () => {
    const square = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ] as const;
    expect(signedArea(offsetOutline(square, -1))).toBeCloseTo(64, 0);
    expect(signedArea(offsetOutline(square, 1))).toBeCloseTo(100 + 40 + Math.PI, 0);
  });
});

describe('mesh.utils', () => {
  it('cuatro giros de 90° devuelven exactamente la malla original', () => {
    const start = new Float32Array([1.1, 2.2, 3.3, 4, 5, 6, 7, 8, 9.9]);
    for (const axis of ['x', 'y', 'z'] as const) {
      let p = start;
      for (let i = 0; i < 4; i++) p = rotate90(p, axis);
      expect(Array.from(p)).toEqual(Array.from(start));
    }
  });

  it('descarta triángulos degenerados y no finitos', () => {
    const good = [0, 0, 0, 1, 0, 0, 0, 1, 0];
    const bad = [0, 0, 0, 0, 0, 0, 0, 1, 0, NaN, 0, 0, 1, 0, 0, 0, 1, 0];
    expect(Array.from(dropInvalidTriangles(new Float32Array([...bad, ...good])))).toEqual(good);
  });
});
