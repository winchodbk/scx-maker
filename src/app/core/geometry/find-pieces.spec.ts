import { BoxGeometry, type BufferGeometry, ExtrudeGeometry, Shape } from 'three';
import { findPieces } from './find-pieces';
import { geometryFromPositions, rotate90, toTriangleSoup } from './mesh.utils';
import { Skin } from './skin';

/** Coche de 140 × 40 × 60 con el morro en +X, faros, pilotos, intermitentes y parrilla. */
function car(): Float32Array<ArrayBuffer> {
  const cabin = new Shape().moveTo(-45, 22).lineTo(25, 22).lineTo(5, 40).lineTo(-28, 40);
  const plate = (x: number, y: number, z: number, h: number, w: number) =>
    new BoxGeometry(0.6, h, w).translate(x, y, z);
  const parts: BufferGeometry[] = [
    new BoxGeometry(139, 20, 60).translate(0, 12, 0),
    new ExtrudeGeometry(cabin, { depth: 50, bevelEnabled: false }).translate(0, 0, -25),
    plate(69.6, 16, 0, 5, 26),
    plate(69.6, 5, 0, 2, 50), // moldura baja: no es parrilla
  ];
  for (const side of [-1, 1]) {
    parts.push(
      plate(69.6, 16, side * 22, 6, 8),
      plate(69.6, 10.5, side * 22, 1.6, 4),
      plate(-69.6, 16, side * 22, 4, 9),
    );
  }
  return Float32Array.from(parts.flatMap((part) => Array.from(toTriangleSoup(part))));
}

function count(positions: Float32Array<ArrayBuffer>, axis: 'x' | 'z', forward: 1 | -1) {
  const size = axis === 'x' ? { x: 140, y: 40, z: 60 } : { x: 60, y: 40, z: 140 };
  const kinds: Record<string, number> = {};
  for (const { kind } of findPieces(
    new Skin(geometryFromPositions(positions)),
    size,
    axis,
    forward,
  )) {
    kinds[kind] = (kinds[kind] ?? 0) + 1;
  }
  return kinds;
}

describe('findPieces', () => {
  const expected = { glass: 4, headlight: 2, indicator: 2, taillight: 2, grille: 1 };

  it('reconoce lunas, luces y parrilla', () => {
    expect(count(car(), 'x', 1)).toEqual(expected);
  });

  it('funciona igual con el coche girado', () => {
    // +X pasa a -Z y, con otro giro, a -X.
    const quarter = rotate90(car(), 'y');
    expect(count(quarter, 'z', -1)).toEqual(expected);
    expect(count(rotate90(quarter, 'y'), 'x', -1)).toEqual(expected);
  });

  it('no propone nada en un bloque liso', () => {
    const block = toTriangleSoup(new BoxGeometry(140, 40, 60).translate(0, 20, 0));
    expect(count(block, 'x', 1)).toEqual({});
  });
});
