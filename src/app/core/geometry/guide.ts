import { CylinderGeometry, ExtrudeGeometry, Shape, Vector2 } from 'three';
import type { ChassisSettings, PartsProfile } from '../models/chassis.model';
import type { GuideStyle } from '../models/extras.model';
import { type Brush, brush, subtract, union } from './brushes';
import { quarterTurns, turn } from './car-axes';
import { toTriangleSoup } from './mesh.utils';
import { sealMesh } from './seal';

const PLATE = 1.4;
const PLATE_WIDTH = 9;
/** Parte de la guía que queda por delante del eje de giro. */
const LEAD = 0.35;
/** Agujero para un tornillo M2 con arandela que evita que la guía se caiga. */
const PILOT = { diameter: 1.6, depth: 5 };

const STYLES: Record<GuideStyle, { readonly length: number; readonly extraDepth: number }> = {
  standard: { length: 1, extraDepth: 0 },
  short: { length: 0.73, extraDepth: 0 },
  long: { length: 1.25, extraDepth: 0 },
  deep: { length: 1, extraDepth: 1.5 },
};

/** Radio que barre la guía al girar. */
export function guideReach(style: GuideStyle, { guideBladeLength }: PartsProfile): number {
  return guideBladeLength * STYLES[style].length * (1 - LEAD);
}

/**
 * Guía con el eje de giro en Y, el morro en +Z y la cara de apoyo en Y = 0: el
 * vástago sube desde ahí y la pala baja hacia la ranura.
 */
export function buildGuide(style: GuideStyle, profile: PartsProfile): Float32Array<ArrayBuffer> {
  const length = profile.guideBladeLength * STYLES[style].length;
  const depth = profile.guideBladeDepth + STYLES[style].extraDepth;
  const thickness = profile.guideBladeThickness;
  const [back, front] = [-length * (1 - LEAD), length * LEAD];
  const half = PLATE_WIDTH / 2;

  // Placa vista desde arriba, con las esquinas matadas.
  const plate = extrudeUp(
    [
      [-half, back + 2],
      [-half + 2, back],
      [half - 2, back],
      [half, back + 2],
      [half, front - 2],
      [half - 2, front],
      [-half + 2, front],
      [-half, front - 2],
    ],
    -PLATE,
    0,
  );
  // Pala vista de lado: entra en la ranura con los extremos en cuña.
  const top = -PLATE / 2;
  const bevel = Math.min(length * 0.18, depth - PLATE);
  const side = new Shape(
    [
      [back + 0.4, top],
      [back + 0.4, -PLATE - 0.6],
      [back + bevel, -depth],
      [front - bevel, -depth],
      [front - 0.4, -PLATE - 0.6],
      [front - 0.4, top],
    ].map(([z, y]) => new Vector2(-z, y)),
  );
  const blade = brush(
    new ExtrudeGeometry(side, { depth: thickness, bevelEnabled: false })
      .translate(0, 0, -thickness / 2)
      .rotateY(Math.PI / 2),
  );
  const radius = profile.guidePostDiameter / 2;
  const postTop = profile.guidePostLength;
  const post = cylinder(radius, top, postTop);

  // Cada trencilla sube por la primera ranura y vuelve a bajar por la segunda.
  const slots = [-1, 1].flatMap((sign) =>
    [front - 3.2, front - 5.4].map((z) => {
      const [a, b] = [thickness / 2 + 0.3, half - 0.7];
      return extrudeUp(
        [
          [sign * a, z],
          [sign * b, z],
          [sign * b, z + 1],
          [sign * a, z + 1],
        ],
        -PLATE - 1,
        1,
      );
    }),
  );
  const solid = union(plate, blade, post);
  const pilot = cylinder(PILOT.diameter / 2, postTop - PILOT.depth, postTop + 1);
  return sealMesh(toTriangleSoup(subtract(solid, ...slots, pilot).geometry));
}

/** Prisma vertical a partir de su planta (x, z). */
function extrudeUp(plan: readonly (readonly [number, number])[], from: number, to: number): Brush {
  const shape = new Shape(plan.map(([x, z]) => new Vector2(x, -z)));
  const geometry = new ExtrudeGeometry(shape, { depth: to - from, bevelEnabled: false });
  return brush(geometry.rotateX(-Math.PI / 2).translate(0, from, 0));
}

function cylinder(radius: number, from: number, to: number): Brush {
  return brush(
    new CylinderGeometry(radius, radius, to - from, 48).translate(0, (from + to) / 2, 0),
  );
}

/** La guía montada en el chasis, en coordenadas de la escena. */
export function placeGuide(
  style: GuideStyle,
  settings: ChassisSettings,
): Float32Array<ArrayBuffer> {
  const z = guidePosition(settings);
  const positions = buildGuide(style, settings.profile);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i + 1] += settings.profile.guideSeatHeight;
    positions[i + 2] += z;
  }
  return turn(positions, 4 - quarterTurns(settings));
}

/** Radio del alojamiento del vástago en el chasis. */
export function guideBossRadius(profile: PartsProfile): number {
  return profile.guideHole / 2 + 2.2;
}

/** Posición del eje de giro de la guía. */
export function guidePosition({
  profile,
  frontAxle,
}: Pick<ChassisSettings, 'profile' | 'frontAxle'>): number {
  return frontAxle + profile.axleHole / 2 + guideBossRadius(profile) + 0.6;
}
