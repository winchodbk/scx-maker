export interface TrackPoint {
  readonly x: number;
  readonly y: number;
  /** Rumbo en radianes, sin saltos a lo largo de la vuelta. */
  readonly heading: number;
}

export const TRACK_WIDTH = 320;
export const TRACK_HEIGHT = 150;
const [REACH, RISE] = [128, 135];
const FINE = 2000;

/**
 * Una vuelta al circuito en forma de infinito, con puntos a la misma distancia para que la
 * velocidad sea constante. `lane` separa el carril del centro de la pista.
 */
export function lapPoints(lane: number, count: number): TrackPoint[] {
  const fine = Array.from({ length: FINE + 1 }, (_, i) => {
    const t = (i / FINE) * 2 * Math.PI;
    const k = 1 + Math.sin(t) ** 2;
    return [(REACH * Math.cos(t)) / k, (RISE * Math.sin(t) * Math.cos(t)) / k] as const;
  });
  let heading = 0;
  const shifted = fine.map(([x, y], i) => {
    const [ax, ay] = fine[(i - 1 + FINE) % FINE];
    const [bx, by] = fine[(i + 1) % FINE];
    const raw = Math.atan2(by - ay, bx - ax);
    heading = i === 0 ? raw : raw + 2 * Math.PI * Math.round((heading - raw) / (2 * Math.PI));
    return {
      x: TRACK_WIDTH / 2 + x - Math.sin(heading) * lane,
      y: TRACK_HEIGHT / 2 + y + Math.cos(heading) * lane,
      heading,
    };
  });
  const travelled = [0];
  for (let i = 1; i <= FINE; i++) {
    const [a, b] = [shifted[i - 1], shifted[i]];
    travelled.push(travelled[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
  }
  let i = 0;
  return Array.from({ length: count + 1 }, (_, n) => {
    while (i < FINE && travelled[i] < (n / count) * travelled[FINE]) i++;
    return shifted[i];
  });
}

export const lanePath = (lane: number): string =>
  `M${lapPoints(lane, 120)
    .map(({ x, y }) => `${x.toFixed(1)} ${y.toFixed(1)}`)
    .join('L')}Z`;
