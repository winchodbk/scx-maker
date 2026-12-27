import type { LengthAxis } from './car.model';

export type GuideStyle = 'standard' | 'short' | 'long' | 'deep';

export const GUIDE_STYLES: readonly { readonly value: GuideStyle; readonly label: string }[] = [
  { value: 'standard', label: 'Estándar' },
  { value: 'short', label: 'Corta (curvas cerradas)' },
  { value: 'long', label: 'Larga (rectas)' },
  { value: 'deep', label: 'Profunda (pista de madera)' },
];

/** Añadidos opcionales del coche. */
export interface ExtraSettings {
  readonly guide: GuideStyle | null;
  readonly interior: boolean;
  /** Lado del volante, visto por el piloto. */
  readonly driverSide: 'left' | 'right';
  readonly magnet: boolean;
  readonly leds: boolean;
}

export const DEFAULT_EXTRAS: ExtraSettings = {
  guide: 'standard',
  interior: true,
  driverSide: 'left',
  magnet: false,
  leds: false,
};

/** Bandeja con asientos y piloto, en mm. */
export interface InteriorSettings {
  readonly carAxis: LengthAxis;
  readonly forward: 1 | -1;
  /** Cara superior de la bandeja: justo por debajo de las lunas. */
  readonly trayTop: number;
  /** Lo más alto que llega el motor. */
  readonly motorTop: number;
  /** Tamaño respecto a un coche 1:32. */
  readonly scale: number;
  readonly driverSide: 'left' | 'right';
}
