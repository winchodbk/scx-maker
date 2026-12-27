import { BoxGeometry, type BufferGeometry, CylinderGeometry, ExtrudeGeometry, Shape } from 'three';
import type { Axis } from '../models/car.model';
import { detectCar, standUp } from './detect';
import { geometryFromPositions, restOnFloor, rotate90, toTriangleSoup } from './mesh.utils';

const merge = (parts: BufferGeometry[]) =>
  Float32Array.from(parts.flatMap((part) => Array.from(toTriangleSoup(part))));

const WHEELS = [
  { x: 42, r: 9.5 },
  { x: -34, r: 10 },
];

/** Coche de 140 × 60 con el morro hacia +X y la cabina retrasada. */
function car(withWheels: boolean): Float32Array<ArrayBuffer> {
  const shape = new Shape().moveTo(-70, 5);
  for (const { x, r } of [...WHEELS].reverse()) {
    const [arch, dy] = [r * 1.2, r - 5];
    const half = Math.sqrt(arch ** 2 - dy ** 2);
    const start = Math.atan2(-dy, -half);
    shape.lineTo(x - half, 5).absarc(x, r, arch, start, Math.atan2(-dy, half), true);
  }
  shape.lineTo(70, 5).lineTo(70, 24).lineTo(-70, 24);
  const parts: BufferGeometry[] = [
    new ExtrudeGeometry(shape, { depth: 60, bevelEnabled: false }).translate(0, 0, -30),
    new BoxGeometry(60, 14, 48).translate(-15, 31, 0),
  ];
  if (withWheels) {
    for (const { x, r } of WHEELS) {
      for (const z of [-24, 24]) {
        parts.push(new CylinderGeometry(r, r, 10, 48).rotateX(Math.PI / 2).translate(x, r, z));
      }
    }
  }
  return merge(parts);
}

const settle = (positions: Float32Array<ArrayBuffer>) => {
  const geometry = geometryFromPositions(positions);
  const size = restOnFloor(geometry);
  return { size, positions: toTriangleSoup(geometry) };
};

describe('detección del coche', () => {
  const postures: Axis[][] = [
    [],
    ['x'],
    ['x', 'x'],
    ['x', 'x', 'x'],
    ['z'],
    ['x', 'y'],
    ['z', 'x'],
  ];

  for (const withWheels of [true, false]) {
    for (const turns of postures) {
      it(`${withWheels ? 'con' : 'sin'} ruedas, girado ${turns.join('') || 'nada'}`, () => {
        const turned = turns.reduce((p, axis) => rotate90(p, axis), car(withWheels));
        const { size, positions } = settle(standUp(turned));
        expect(size.x).toBeCloseTo(140, 3);
        expect(size.y).toBeCloseTo(withWheels ? 38 : 33, 3);

        const found = detectCar(positions, 'x')!;
        expect(found.from).toBe(withWheels ? 'wheels' : 'arches');
        const [rear, front] = found.forward === 1 ? found.axles : [...found.axles].reverse();
        expect(front.position * found.forward).toBeCloseTo(42, 0);
        expect(rear.position * found.forward).toBeCloseTo(-34, 0);
        expect(front.height).toBeCloseTo(withWheels ? 9.5 : 4.5, 0);
        expect(Math.abs(front.archDiameter - 22.8)).toBeLessThan(0.6);
        expect(Math.abs(rear.archDiameter - 24)).toBeLessThan(0.6);
        expect(found.sill).toBeCloseTo(withWheels ? 5 : 0, 1);
      });
    }
  }

  it('da las mismas posiciones con el largo en Z', () => {
    const { positions } = settle(car(true));
    // Tres giros en Y llevan +X a +Z.
    const along = rotate90(rotate90(rotate90(positions, 'y'), 'y'), 'y');
    const [a, b] = [detectCar(positions, 'x')!, detectCar(along, 'z')!];
    expect(b.axles[1].position).toBeCloseTo(a.axles[1].position, 3);
    expect(b.forward).toBe(a.forward);
  });

  it('no inventa ruedas donde no las hay', () => {
    const { positions } = settle(toTriangleSoup(new BoxGeometry(140, 40, 60)));
    expect(detectCar(positions, 'x')).toBeNull();
  });
});
