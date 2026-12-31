import type { FigureKind } from './extras.model';

/** Coche inventado que viene con la aplicación, en `public/ejemplos`. */
export interface ExampleCar {
  readonly label: string;
  readonly file: string;
  readonly realLengthMm: number;
  readonly figure: FigureKind;
}

export const EXAMPLES: readonly ExampleCar[] = [
  { label: 'Rally clásico', file: 'rally.stl', realLengthMm: 4200, figure: 'rallyPair' },
  { label: 'Resistencia 2000', file: 'resistencia.stl', realLengthMm: 4700, figure: 'formula' },
  { label: 'Fórmula 90', file: 'formula.stl', realLengthMm: 4420, figure: 'formula' },
];
