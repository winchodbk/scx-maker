import { BoxGeometry, ExtrudeGeometry, Shape } from 'three';
import { SCALEXTRIC_PROFILE } from '../models/chassis.model';
import { FILAMENT_FIT } from '../models/piece.model';
import { intersect, soupBrush } from './brushes';
import { buildModel } from './csg';
import { toTriangleSoup } from './mesh.utils';
import { openEdges, volume } from './spec-helpers';
import { bend, findEndBend } from './end-bend';

/** Carrocería con el morro en +X cuyos bajos suben por detrás hasta 9 mm y por delante hasta 7. */
function risingTail(): Float32Array<ArrayBuffer> {
  const side = new Shape()
    .moveTo(-75, 9)
    .lineTo(-50, 7)
    .lineTo(-46, 4)
    .lineTo(56, 4)
    .lineTo(72, 7)
    .lineTo(72, 38)
    .lineTo(-75, 38);
  return toTriangleSoup(
    new ExtrudeGeometry(side, { depth: 60, steps: 8, bevelEnabled: false }).translate(0, 0, -30),
  );
}

/** Punto más bajo de los vértices con X en el intervalo. */
function lowest(p: Float32Array, from: number, to: number): number {
  let y = Infinity;
  for (let i = 0; i < p.length; i += 3) if (p[i] >= from && p[i] <= to) y = Math.min(y, p[i + 1]);
  return y;
}

describe('extremos del chasis', () => {
  it('doblar y desdoblar conserva el volumen y la malla cerrada', () => {
    const box = toTriangleSoup(new BoxGeometry(20, 2, 60, 3, 1, 4));
    const tail = { start: -5, end: -9, rise: (z: number) => Math.max(0, Math.min(4, -5 - z)) };
    const bent = bend(box, [tail], 1);
    expect(openEdges(bent)).toBe(0);
    expect(volume(bent)).toBeCloseTo(volume(box), 2);
    expect(volume(bend(bent, [tail], -1))).toBeCloseTo(volume(box), 2);
  });

  it('no dobla nada si los bajos son planos', () => {
    const flat = toTriangleSoup(new BoxGeometry(60, 30, 140).translate(0, 19, 0));
    expect(findEndBend(flat, 4.2, -45, -50, -1)).toBeNull();
    expect(findEndBend(flat, 4.2, 45, 50, 1)).toBeNull();
  });

  it('sube con los bajos, sin tocar la carrocería y con los dos tornillos', () => {
    const wheel = (x: number) => ({
      kind: 'cylinder' as const,
      mount: 'arch' as const,
      wheelWidth: 10,
      center: { x, y: 10, z: 0 },
      diameter: 23,
      length: 66,
      carAxis: 'x' as const,
    });
    const { body, chassis, warnings } = buildModel({
      body: risingTail(),
      tools: [
        wheel(42),
        wheel(-36),
        { kind: 'box', center: { x: 0, y: -15.5, z: 0 }, size: { x: 210, y: 40, z: 90 } },
      ],
      hollow: { thickness: 1.5, baseHeight: 4.5 },
      rebuild: false,
      pieces: [],
      fit: FILAMENT_FIT,
      interior: null,
      led: null,
      chassis: {
        profile: SCALEXTRIC_PROFILE,
        carAxis: 'x',
        forward: 1,
        frontAxle: 42,
        rearAxle: -36,
        frontTrack: 57,
        rearTrack: 57,
        openWheels: false,
        frontArchRadius: 11.5,
        rearArchRadius: 11.5,
        magnet: false,
        guide: 'standard',
      },
    });
    expect(warnings).toEqual([]);
    expect(openEdges(chassis!)).toBe(0);
    expect(lowest(chassis!, -75, -65)).toBeGreaterThan(8);
    expect(lowest(chassis!, 66, 75)).toBeGreaterThan(5.2);
    expect(lowest(chassis!, -20, 20)).toBeLessThan(4.5);
    const overlap = intersect(soupBrush(body), soupBrush(chassis!));
    expect(Math.abs(volume(toTriangleSoup(overlap.geometry)))).toBeLessThan(0.5);
  }, 30_000);
});
