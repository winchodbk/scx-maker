import { Vector3 } from 'three';
import type { LengthAxis, Vec3 } from '../models/car.model';
import type { PieceKind, SkinRegion } from '../models/piece.model';
import { type Skin, type SkinZone, mirrorRegion } from './skin';

export interface FoundPiece {
  readonly kind: PieceKind;
  readonly region: SkinRegion;
}

/** Aristas más marcadas que esto (grados) separan una zona de otra. */
const CREASE = 12;

const UP = new Vector3(0, 1, 0);

/** Una pieza más estrecha (mm a 1:32) no se puede imprimir ni pegar. */
const MIN_SIZE = 1.2;

/** Zona descrita en proporciones del coche: `x` hacia el morro (±0,5), `y` altura (0-1). */
interface Candidate {
  readonly zone: SkinZone;
  readonly x: number;
  readonly y: number;
  /** Centro a lo ancho (±0,5). */
  readonly z: number;
  readonly width: number;
  /** Área respecto al rectángulo que ocupa el coche en planta. */
  readonly area: number;
  /** Normal media: morro, arriba y lado (siempre positivo). */
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  /** Cuánto llena su rectángulo: distingue un cristal de su marco. */
  readonly fill: number;
  /** Relación entre el lado largo y el corto. */
  readonly aspect: number;
}

/**
 * Propone lunas, luces y parrilla a partir de las zonas que el propio modelo separa
 * con aristas. Son reglas aproximadas: el usuario quita o añade lo que haga falta.
 */
export function findPieces(
  skin: Skin,
  size: Vec3,
  lengthAxis: LengthAxis,
  forward: 1 | -1,
): FoundPiece[] {
  const all = skin
    .zones(CREASE)
    .map((zone) => describe(zone, size, lengthAxis, forward))
    .filter(({ area }) => area > 0.0004 && area < 0.2);
  const seen = (list: readonly Candidate[]) =>
    list.filter(({ zone }) => skin.seesOutside(zone.largest, zone.normal));
  const found: FoundPiece[] = [];
  const unit = size[lengthAxis] / 140; // 1 mm a escala 1:32.
  const ahead = new Vector3(lengthAxis === 'x' ? 1 : 0, 0, lengthAxis === 'x' ? 0 : 1);
  /** Alerones: planchas finas en la cola con aire libre también por detrás. */
  const isWing = ({ zone, x }: Candidate) =>
    x < -0.3 &&
    skin.isPlate(zone.largest, zone.normal, 3 * unit, [UP, ahead, ahead.clone().negate()]);
  const add = (kind: PieceKind, { zone }: Candidate, both: boolean) => {
    const region = skin.regionFromTriangles(zone.triangles);
    if (!region || thinnest(region) < MIN_SIZE * unit) {
      return;
    }
    const mirrored = both ? mirrorRegion(region, lengthAxis) : null;
    // Una pieza a un lado debe poder repetirse en el otro.
    if (both && !mirrored) {
      return;
    }
    found.push({ kind, region }, ...(mirrored ? [{ kind, region: mirrored }] : []));
  };

  // Parabrisas y luneta: anchos, centrados, altos e inclinados.
  const screens = all.filter(
    ({ y, z, width, area, fill }) =>
      y > 0.68 && Math.abs(z) < 0.03 && width > 0.38 && area > 0.025 && fill > 0.6,
  );
  for (const sign of [1, -1]) {
    const [largest] = bySize(seen(screens.filter((one) => one.nx * sign > 0.2 && !isWing(one))));
    if (largest) add('glass', largest, false);
  }

  const pairs = seen(all.filter(({ z }) => z > 0.08)).filter((one) => hasTwin(one, all));

  // Ventanillas.
  pairs
    .filter(({ y, nz, area, fill }) => y > 0.68 && nz > 0.75 && area > 0.004 && fill > 0.45)
    .filter((one) => !isWing(one))
    .forEach((one) => add('glass', one, true));

  // Luces: pequeñas, macizas y en las esquinas.
  const lamps = pairs.filter(
    ({ y, area, fill, aspect }) =>
      y > 0.2 && y < 0.75 && area > 0.0006 && area < 0.02 && fill > 0.5 && aspect < 7,
  );
  const front = bySize(lamps.filter(({ x, nx, aspect }) => x > 0.36 && nx > 0.4 && aspect < 4.5));
  front.forEach((one) =>
    add(one.area > front[0].area * 0.22 ? 'headlight' : 'indicator', one, true),
  );
  lamps.filter(({ x, nx }) => x < -0.38 && nx < -0.6).forEach((one) => add('taillight', one, true));

  // Parrilla: centrada en el morro; hundida respecto a lo que la rodea o entre los faros.
  const mouths = all.filter(
    ({ x, y, z, nx, width, area, fill }) =>
      x > 0.36 &&
      y > 0.12 &&
      y < 0.7 &&
      Math.abs(z) < 0.03 &&
      nx > 0.7 &&
      width > 0.25 &&
      area > 0.004 &&
      // Muchas se estrechan en el centro o rodean los faros.
      fill > 0.3,
  );
  const isBetweenLamps = ({ y, width }: Candidate) =>
    front.length > 0 && Math.abs(y - front[0].y) < 0.06 && width / 2 < front[0].z;
  for (const mouth of seen(mouths)) {
    const region = skin.regionFromTriangles(mouth.zone.triangles);
    if (isBetweenLamps(mouth) || (region && skin.recess(region, 0.4 * unit) > 0.15 * unit)) {
      add('grille', mouth, false);
    }
  }
  return found;
}

function describe(zone: SkinZone, size: Vec3, lengthAxis: LengthAxis, forward: 1 | -1): Candidate {
  const side = lengthAxis === 'x' ? 'z' : 'x';
  const { min, max, normal } = zone;
  const extent = new Vector3().subVectors(max, min);
  // Rectángulo de la zona vista de frente: a lo ancho del coche o a lo largo, según mire.
  const sideways = Math.abs(normal[side]) > 0.7;
  const across = extent[sideways ? lengthAxis : side];
  const other = sideways ? lengthAxis : side;
  const third = sideways ? side : lengthAxis;
  // Lo que mide en la otra dirección, sobre su propio plano inclinado.
  const upright = Math.hypot(extent.y, extent[third]);
  const slanted = Math.max(
    1e-9,
    Math.min(upright, extent.y / Math.max(Math.abs(normal[third]), 1e-3)),
  );
  const height = Math.max(slanted, extent.y);
  return {
    zone,
    x: (((min[lengthAxis] + max[lengthAxis]) / 2) * forward) / size[lengthAxis],
    y: (min.y + max.y) / 2 / size.y,
    z: (min[side] + max[side]) / 2 / size[side],
    width: extent[side] / size[side],
    area: zone.area / (size.x * size.z),
    nx: normal[lengthAxis] * forward,
    ny: normal.y,
    nz: Math.abs(normal[side]),
    fill: zone.area / Math.max(extent[other] * height, 1e-12),
    aspect: Math.max(across, height) / Math.max(Math.min(across, height), 1e-9),
  };
}

/** Lado corto del rectángulo que ocupa el contorno. */
function thinnest({ outline }: SkinRegion): number {
  const side = (k: 0 | 1) => {
    const values = outline.map((point) => point[k]);
    return Math.max(...values) - Math.min(...values);
  };
  return Math.min(side(0), side(1));
}

const bySize = (list: readonly Candidate[]) => [...list].sort((a, b) => b.area - a.area);

/** Si hay una zona parecida al otro lado del coche. */
function hasTwin(one: Candidate, all: readonly Candidate[]): boolean {
  return all.some(
    (other) =>
      Math.abs(one.z + other.z) < 0.02 &&
      Math.abs(one.x - other.x) < 0.01 &&
      Math.abs(one.y - other.y) < 0.02 &&
      Math.abs(one.area - other.area) < 0.15 * one.area,
  );
}
