import { lapPoints, TRACK_HEIGHT, TRACK_WIDTH } from './infinity-track';

describe('circuito en infinito', () => {
  it.each([-6, 0, 6])('carril %i: vuelta cerrada, a velocidad constante y sin salirse', (lane) => {
    const lap = lapPoints(lane, 90);
    const steps = lap.slice(1).map((p, i) => Math.hypot(p.x - lap[i].x, p.y - lap[i].y));
    expect(Math.max(...steps) / Math.min(...steps)).toBeLessThan(1.15);
    expect(lap[90].x).toBeCloseTo(lap[0].x, 3);
    // Un ocho gira lo mismo a cada lado: el coche acaba sin haber dado vueltas sobre sí.
    expect(lap[90].heading).toBeCloseTo(lap[0].heading, 3);
    for (const { x, y } of lap) {
      expect(x > 14 && x < TRACK_WIDTH - 14 && y > 14 && y < TRACK_HEIGHT - 14).toBe(true);
    }
  });
});
