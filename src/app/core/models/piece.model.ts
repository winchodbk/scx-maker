import type { BufferGeometry } from 'three';
import type { Vec3 } from './car.model';

/**
 * `headlight`: faro delantero; `taillight`: piloto trasero; `grille`: rejillas, parrilla
 * y cualquier otro detalle que se imprima en otro color.
 */
export type PieceKind = 'glass' | 'headlight' | 'taillight' | 'indicator' | 'grille';

export const PIECE_KINDS: readonly {
  readonly value: PieceKind;
  readonly label: string;
  readonly plural: string;
}[] = [
  { value: 'glass', label: 'Luna', plural: 'Lunas' },
  { value: 'headlight', label: 'Faro', plural: 'Faros' },
  { value: 'taillight', label: 'Piloto', plural: 'Pilotos' },
  { value: 'indicator', label: 'Intermitente', plural: 'Intermitentes' },
  { value: 'grille', label: 'Rejilla', plural: 'Rejillas' },
];

export type Point2 = readonly [number, number];

/** Sistema de coordenadas a derechas sobre la superficie; `n` apunta hacia fuera. */
export interface Frame {
  readonly origin: Vec3;
  readonly u: Vec3;
  readonly v: Vec3;
  readonly n: Vec3;
}

/** Zona de la piel del coche: un contorno en el plano (u, v) y su rango de altura en `n`. */
export interface SkinRegion {
  readonly frame: Frame;
  readonly outline: readonly Point2[];
  readonly low: number;
  readonly high: number;
}

/** Luna, luz o rejilla que se separa de la carrocería. En unidades del STL, como `CarSource`. */
export interface Piece extends SkinRegion {
  readonly id: number;
  readonly kind: PieceKind;
  readonly name: string;
  /** Contorno sobre la superficie, para dibujarlo en la escena. */
  readonly path: readonly Vec3[];
}

/** Modelo generado, en mm. */
export interface BuiltModel {
  readonly body: BufferGeometry;
  /** Todo lo que no es carrocería: lunas, luces, chasis, llantas… */
  readonly pieces: readonly BuiltPiece[];
  /** Neumáticos orientativos: se ven, pero no se exportan. */
  readonly tyres: readonly BufferGeometry[];
  readonly warnings: readonly string[];
}

export type PartKind = PieceKind | 'chassis' | 'rim' | 'guide' | 'interior' | 'driver';

/** Lo que se puede descargar por separado. */
export type ExportKind = 'body' | PartKind;

/** Colores de la vista previa (#rrggbb). El formato STL no los guarda. */
export type PartColors = Readonly<Record<ExportKind, string>>;

export const DEFAULT_COLORS: PartColors = {
  body: '#3f6fd1',
  glass: '#59b8ff',
  headlight: '#ffe27a',
  taillight: '#ff5a4d',
  indicator: '#ff9a2e',
  grille: '#5fd08a',
  chassis: '#8f7ae5',
  rim: '#e3e6eb',
  guide: '#c98a3c',
  interior: '#4b5262',
  driver: '#f2f2f2',
};

export interface BuiltPiece {
  readonly kind: PartKind;
  readonly name: string;
  readonly geometry: BufferGeometry;
  /** Dirección que queda hacia arriba al imprimir. */
  readonly printUp: Vec3;
}

/** Ajuste de las piezas, en mm. */
export interface PieceFit {
  /** Holgura entre la pieza y su hueco. */
  readonly clearance: number;
  /** Cuánto sobresale la pestaña interior alrededor del hueco. */
  readonly flangeWidth: number;
  readonly flangeThickness: number;
}

/** Valores para impresión en filamento con boquilla de 0,4 mm. */
export const FILAMENT_FIT: PieceFit = {
  clearance: 0.2,
  flangeWidth: 1.5,
  flangeThickness: 0.8,
};
