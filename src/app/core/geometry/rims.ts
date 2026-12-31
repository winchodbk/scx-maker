import { ExtrudeGeometry, LatheGeometry, Shape, Vector2 } from 'three';
import type { ChassisSettings } from '../models/chassis.model';
import type { Vec3 } from '../models/car.model';
import type { RimSettings, RimStyle } from '../models/rim.model';
import { soupBrush, subtract } from './brushes';
import { cleanSoup, geometryFromPositions, toTriangleSoup } from './mesh.utils';
import { sealMesh } from './seal';

const SEGMENTS = 96;
/** Grosor de la cara vista; también tapa el agujero del eje por fuera. */
const FACE = 1.6;
const BARREL = 1;
const HUB_WALL = 1.4;
/** Borde que evita que el neumático se salga. */
const LIP = 0.4;
const LIP_WIDTH = 0.5;
/** Material que se deja entre las ventanas y el cubo o el aro. */
const MARGIN = 0.4;
/** Paso mínimo entre radios: por debajo, el filamento lo cierra. */
const MIN_GAP = 0.5;

interface Spokes {
  /** Ángulo de cada radio, en vueltas. */
  readonly turns: readonly number[];
  readonly width: number;
  /** Giro de cada radio entre el cubo y el aro, en vueltas. */
  readonly twist: number;
}

const evenly = (count: number) => Array.from({ length: count }, (_, i) => i / count);

const SPOKES: Record<Exclude<RimStyle, 'holes'>, Spokes> = {
  five: { turns: evenly(5), width: 2, twist: 0 },
  double: { turns: evenly(5).flatMap((t) => [t - 0.034, t + 0.034]), width: 0.9, twist: 0 },
  ten: { turns: evenly(10), width: 0.9, twist: 0 },
  turbine: { turns: evenly(9), width: 1, twist: 0.09 },
};
const HOLES = 8;

/**
 * Llanta con el eje de giro en Y y la cara vista en Y = 0, mirando hacia abajo: así
 * se imprime sin soportes. `mirrored` da la del otro lado del coche.
 */
export function buildRim(settings: RimSettings, mirrored = false): Float32Array<ArrayBuffer> {
  const { diameter, width, axleHole } = settings;
  const outer = diameter / 2;
  const seat = outer - LIP;
  const inner = seat - BARREL;
  const bore = axleHole / 2;
  const hub = bore + HUB_WALL;
  const from = hub + MARGIN;
  const to = inner - MARGIN;
  if (to - from < 1.2 || width < FACE + 2) {
    throw new Error('La llanta es demasiado pequeña para el eje: revisa su diámetro y su ancho.');
  }

  const profile = [
    [0, 0],
    [outer, 0],
    [outer, LIP_WIDTH],
    [seat, LIP_WIDTH + LIP],
    // El borde interior sale a 45° para no necesitar soportes.
    [seat, width - LIP_WIDTH - LIP],
    [outer, width - LIP_WIDTH],
    [outer, width],
    [inner, width],
    [inner, FACE],
    [hub, FACE],
    [hub, width],
    [bore, width],
    [bore, FACE],
    [0, FACE],
  ];
  const blank = new LatheGeometry(
    profile.map(([r, y]) => new Vector2(r, y)),
    SEGMENTS,
  );
  const windows = new ExtrudeGeometry(
    windowShapes(settings.style, from, to, mirrored),
    // Atraviesa la cara y acaba en el hueco entre el cubo y el aro.
    { depth: FACE + 1.2, bevelEnabled: false },
  );
  windows.rotateX(-Math.PI / 2).translate(0, -0.6, 0);
  // Las ventanas no se tocan entre sí: se restan todas a la vez.
  const result = subtract(soupBrush(cleanSoup(blank)), soupBrush(cleanSoup(windows)));
  return sealMesh(toTriangleSoup(result.geometry));
}

function windowShapes(style: RimStyle, from: number, to: number, mirrored: boolean): Shape[] {
  const polar = (radius: number, turn: number) => {
    const angle = turn * 2 * Math.PI * (mirrored ? -1 : 1);
    return new Vector2(radius * Math.cos(angle), radius * Math.sin(angle));
  };

  if (style === 'holes') {
    const middle = (from + to) / 2;
    // Deja al menos 0,8 mm entre agujeros vecinos.
    const radius = Math.min((to - from) / 2, middle * Math.sin(Math.PI / HOLES) - 0.4);
    return evenly(HOLES).map((turn) => {
      const center = polar(middle, turn);
      return new Shape(
        evenly(32).map((t) => {
          const angle = t * 2 * Math.PI;
          return new Vector2(
            center.x + radius * Math.cos(angle),
            center.y + radius * Math.sin(angle),
          );
        }),
      );
    });
  }

  const { turns, width, twist } = SPOKES[style];
  const radii = evenly(16)
    .concat(1)
    .map((k) => from + (to - from) * k);
  return turns.flatMap((turn, i) => {
    const next = turns[i + 1] ?? turns[0] + 1;
    const edges = radii
      .map((radius) => {
        const half = Math.asin(width / 2 / radius) / (2 * Math.PI);
        const lean = (twist * (radius - from)) / (to - from);
        return { radius, start: turn + half + lean, end: next - half + lean };
      })
      .filter(({ radius, start, end }) => (end - start) * 2 * Math.PI * radius >= MIN_GAP);
    if (edges.length < 2) {
      return [];
    }
    const rim = edges[edges.length - 1];
    const hub = edges[0];
    const arc = ({ radius, start, end }: typeof rim) =>
      [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875].map((k) =>
        polar(radius, start + (end - start) * k),
      );
    const outline = [
      ...edges.map(({ radius, start }) => polar(radius, start)),
      ...arc(rim),
      ...[...edges].reverse().map(({ radius, end }) => polar(radius, end)),
      ...arc(hub).reverse(),
    ];
    return [new Shape(outline)];
  });
}

/** Neumático orientativo para la vista previa; no se exporta. */
function buildTyre(rim: RimSettings, diameter: number, width: number): Float32Array<ArrayBuffer> {
  const [seat, outer] = [rim.diameter / 2 - LIP, diameter / 2];
  const bevel = Math.min(0.6, Math.max(outer - seat, 0) / 2);
  const start = (rim.width - width) / 2;
  const profile = [
    [seat, start],
    [outer - bevel, start],
    [outer, start + bevel],
    [outer, start + width - bevel],
    [outer - bevel, start + width],
    [seat, start + width],
    [seat, start],
  ];
  return cleanSoup(
    new LatheGeometry(
      profile.map(([r, y]) => new Vector2(r, y)),
      SEGMENTS,
    ),
  );
}

export interface PlacedWheel {
  readonly rim: Float32Array<ArrayBuffer>;
  readonly tyre: Float32Array<ArrayBuffer>;
  /** Dirección hacia el centro del coche. */
  readonly inward: Vec3;
}

/** Las cuatro ruedas en su sitio, en coordenadas de la escena. */
export function buildWheels(
  style: RimStyle,
  car: Pick<
    ChassisSettings,
    'profile' | 'carAxis' | 'forward' | 'frontAxle' | 'rearAxle' | 'frontTrack' | 'rearTrack'
  >,
): PlacedWheel[] {
  const { profile, carAxis, forward } = car;
  const axles = [
    {
      at: car.frontAxle,
      track: car.frontTrack,
      tyre: profile.frontTyreDiameter,
      diameter: profile.frontRimDiameter,
    },
    {
      at: car.rearAxle,
      track: car.rearTrack,
      tyre: profile.rearTyreDiameter,
      diameter: profile.rearRimDiameter,
    },
  ];
  return axles.flatMap(({ at, track, tyre, diameter }) => {
    if (diameter >= tyre) {
      throw new Error('La llanta debe ser más pequeña que la rueda con el neumático puesto.');
    }
    const rim: RimSettings = {
      style,
      diameter,
      width: profile.rimWidth,
      axleHole: profile.rimAxleHole,
    };
    const tyreMesh = buildTyre(rim, tyre, profile.tyreWidth);
    return [1, -1].map((side): PlacedWheel => {
      const face = track / 2 - (profile.tyreWidth - profile.rimWidth) / 2;
      const place = (positions: Float32Array<ArrayBuffer>) => {
        const out = new Float32Array(positions.length);
        for (let i = 0; i < out.length; i += 3) {
          const across = side * (face - positions[i + 1]);
          const along = forward * at + positions[i];
          // El signo mantiene la orientación de los triángulos.
          const up = tyre / 2 + positions[i + 2] * side * (carAxis === 'x' ? 1 : -1);
          out[i] = carAxis === 'x' ? along : across;
          out[i + 1] = up;
          out[i + 2] = carAxis === 'x' ? across : along;
        }
        return out;
      };
      return {
        rim: place(buildRim(rim, side < 0)),
        tyre: place(tyreMesh),
        inward: carAxis === 'x' ? { x: 0, y: 0, z: -side } : { x: -side, y: 0, z: 0 },
      };
    });
  });
}

/** Llanta suelta para probar el eje y el neumático. */
export function buildTestRim(rim: RimSettings) {
  return geometryFromPositions(buildRim(rim));
}
