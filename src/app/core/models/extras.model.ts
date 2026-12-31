import type { LengthAxis } from './car.model';

export type GuideStyle = 'standard' | 'short' | 'long' | 'deep';

export const GUIDE_STYLES: readonly { readonly value: GuideStyle; readonly label: string }[] = [
  { value: 'standard', label: 'Estándar' },
  { value: 'short', label: 'Corta (curvas cerradas)' },
  { value: 'long', label: 'Larga (rectas)' },
  { value: 'deep', label: 'Profunda (pista de madera)' },
];

export type FigureKind = 'street' | 'rally' | 'rallyPair' | 'formula';

export const FIGURES: readonly { readonly value: FigureKind; readonly label: string }[] = [
  { value: 'street', label: 'Coche de calle' },
  { value: 'rally', label: 'Rally' },
  { value: 'rallyPair', label: 'Rally con copiloto' },
  { value: 'formula', label: 'Fórmula y circuito' },
];

/** Añadidos opcionales del coche. */
export interface ExtraSettings {
  readonly guide: GuideStyle | null;
  readonly interior: boolean;
  readonly figure: FigureKind;
  /** Lado del volante, visto por el piloto. */
  readonly driverSide: 'left' | 'right';
  readonly magnet: boolean;
  readonly leds: boolean;
}

export const DEFAULT_EXTRAS: ExtraSettings = {
  guide: 'standard',
  interior: true,
  figure: 'rally',
  driverSide: 'left',
  magnet: false,
  leds: false,
};

/** Bandeja con asientos y piloto, en mm. En un fórmula, solo el piloto en su habitáculo. */
export interface InteriorSettings {
  readonly carAxis: LengthAxis;
  readonly forward: 1 | -1;
  readonly openWheels: boolean;
  readonly figure: FigureKind;
  /** Cara superior de la bandeja: justo por debajo de las lunas. */
  readonly trayTop: number;
  /** Lo más alto que llega el motor. */
  readonly motorTop: number;
  /** Tamaño respecto a un coche 1:32. */
  readonly scale: number;
  readonly driverSide: 'left' | 'right';
}
