import { Box3, BoxGeometry } from 'three';
import { layOutForPrinting } from './print-layout';

describe('layOutForPrinting', () => {
  const up = { x: 0, y: 1, z: 0 };

  it('coloca todo en la cama sin que nada se toque y en el orden recibido', () => {
    const boxes = layOutForPrinting(
      [new BoxGeometry(62, 35, 140)],
      [
        { geometry: new BoxGeometry(45, 5, 25), printUp: up },
        { geometry: new BoxGeometry(115, 12, 55), printUp: up },
        ...Array.from({ length: 12 }, () => ({
          geometry: new BoxGeometry(16, 16, 8),
          printUp: { x: 0, y: 0, z: 1 },
        })),
      ],
    ).map((positions) => new Box3().setFromArray(Array.from(positions)));

    expect(boxes[0].max.y).toBeCloseTo(35, 3);
    expect(boxes[2].max.y).toBeCloseTo(12, 3);
    boxes.forEach((box, i) => {
      expect(box.min.y).toBeCloseTo(0, 4);
      expect(Math.max(box.max.x, box.max.z)).toBeLessThan(210);
      expect(Math.min(box.min.x, box.min.z)).toBeGreaterThan(-0.001);
      for (const other of boxes.slice(i + 1)) expect(box.intersectsBox(other)).toBe(false);
    });
  });

  it('pone hacia arriba la cara indicada', () => {
    const [flat] = layOutForPrinting(
      [],
      [{ geometry: new BoxGeometry(16, 20, 8), printUp: { x: 0, y: 0, z: -1 } }],
    );
    expect(new Box3().setFromArray(Array.from(flat)).max.y).toBeCloseTo(8, 3);
  });
});
