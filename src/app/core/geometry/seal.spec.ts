import { BoxGeometry, SphereGeometry } from 'three';
import { toTriangleSoup } from './mesh.utils';
import { badEdges, sealMesh } from './seal';
import { volume } from './spec-helpers';

const sphere = () => toTriangleSoup(new SphereGeometry(10, 24, 16));

describe('sealMesh', () => {
  it('no cambia una malla sana', () => {
    const cube = toTriangleSoup(new BoxGeometry(10, 10, 10));
    expect(sealMesh(cube)).toEqual(cube);
    expect(badEdges(cube)).toBe(0);
  });

  it('tapa los huecos sin deformar el resto', () => {
    // Faltan un triángulo suelto y dos contiguos.
    const holed = sphere().filter((_, i) => ![100, 200, 201].includes(Math.floor(i / 9)));
    expect(badEdges(holed)).toBeGreaterThan(0);
    const sealed = sealMesh(holed);
    expect(badEdges(sealed)).toBe(0);
    expect(volume(sealed) / volume(sphere())).toBeCloseTo(1, 2);
  });

  it('cierra un contorno grande', () => {
    const open = toTriangleSoup(new SphereGeometry(10, 120, 16, 0, Math.PI * 2, 0, Math.PI / 2));
    const sealed = sealMesh(open);
    expect(badEdges(sealed)).toBe(0);
    expect(volume(sealed)).toBeGreaterThan(2000);
  });

  it('casa un vértice apoyado en la arista de otro triángulo', () => {
    const cube = Array.from(toTriangleSoup(new BoxGeometry(10, 10, 10)));
    const [a, b, c] = [cube.slice(0, 3), cube.slice(3, 6), cube.slice(6, 9)];
    const middle = a.map((v, k) => (v + b[k]) / 2);
    const split = new Float32Array([
      ...a,
      ...middle,
      ...c,
      ...middle,
      ...b,
      ...c,
      ...cube.slice(9),
    ]);
    expect(badEdges(split)).toBeGreaterThan(0);
    const sealed = sealMesh(split);
    expect(badEdges(sealed)).toBe(0);
    expect(volume(sealed)).toBeCloseTo(1000, 3);
  });

  it('quita triángulos repetidos o degenerados', () => {
    const cube = Array.from(toTriangleSoup(new BoxGeometry(10, 10, 10)));
    const dirty = new Float32Array([...cube, ...cube.slice(0, 9), 1, 1, 1, 1, 1, 1, 2, 2, 2]);
    expect(sealMesh(dirty)).toHaveLength(cube.length);
  });

  it('separa dos cuerpos que se tocan en una arista', () => {
    const [a, b] = [0, 10].map((d) =>
      toTriangleSoup(new BoxGeometry(10, 10, 10).translate(d, d, 0)),
    );
    const touching = new Float32Array([...a, ...b]);
    expect(badEdges(touching)).toBe(1);
    const sealed = sealMesh(touching);
    expect(badEdges(sealed)).toBe(0);
    expect(volume(sealed)).toBeCloseTo(2000, 0);
  });
});
