import { Box3 } from 'three';
import { SCALEXTRIC_PROFILE } from '../models/chassis.model';
import { RIM_STYLES } from '../models/rim.model';
import { buildRim, buildWheels } from './rims';
import { openEdges, volume } from './spec-helpers';

describe('llantas', () => {
  const size = { diameter: 16.2, width: 8.5, axleHole: 2.4 };

  for (const { value: style, label } of RIM_STYLES) {
    it(`${label}: malla cerrada, con ventanas y con las medidas pedidas`, () => {
      const rim = buildRim({ ...size, style });
      expect(openEdges(rim)).toBe(0);
      const { max, min } = new Box3().setFromArray(Array.from(rim));
      expect(max.x - min.x).toBeCloseTo(16.2, 2);
      expect(min.y).toBeCloseTo(0, 5);
      expect(max.y).toBeCloseTo(8.5, 5);
      const solid = Math.PI * 8.1 ** 2 * 1.6;
      expect(volume(rim)).toBeGreaterThan(300);
      expect(volume(rim)).toBeLessThan(solid + 450);
    });
  }

  it('avisa si no cabe alrededor del eje', () => {
    expect(() => buildRim({ ...size, style: 'five', diameter: 8 })).toThrow('demasiado pequeña');
  });

  for (const carAxis of ['x', 'z'] as const) {
    it(`coloca las cuatro ruedas dentro del ancho del coche (largo en ${carAxis})`, () => {
      const wheels = buildWheels('turbine', {
        profile: SCALEXTRIC_PROFILE,
        carAxis,
        forward: -1,
        frontAxle: 45,
        rearAxle: -33,
        frontTrack: 59,
        rearTrack: 59,
      });
      expect(wheels).toHaveLength(4);
      for (const { rim, tyre } of wheels) {
        expect(volume(rim)).toBeGreaterThan(0); // caras hacia fuera
        expect(volume(tyre)).toBeGreaterThan(0);
        const { min, max } = new Box3().setFromArray(Array.from(tyre));
        const across = carAxis === 'x' ? 'z' : 'x';
        expect(min.y).toBeCloseTo(0, 3);
        expect(Math.max(-min[across], max[across])).toBeCloseTo(29.5, 3);
      }
      const front = new Box3().setFromArray(Array.from(wheels[0].rim));
      expect(front.max[carAxis]).toBeLessThan(0); // el morro mira hacia el lado negativo
    });
  }
});
