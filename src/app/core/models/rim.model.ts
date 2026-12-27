export type RimStyle = 'five' | 'double' | 'ten' | 'turbine' | 'holes';

export const RIM_STYLES: readonly { readonly value: RimStyle; readonly label: string }[] = [
  { value: 'five', label: '5 radios' },
  { value: 'double', label: '5 radios dobles' },
  { value: 'ten', label: '10 radios' },
  { value: 'turbine', label: 'Turbina' },
  { value: 'holes', label: 'Clásica con agujeros' },
];

/** Medidas de una llanta, en mm. */
export interface RimSettings {
  readonly style: RimStyle;
  /** Diámetro exterior, con los bordes que sujetan el neumático. */
  readonly diameter: number;
  readonly width: number;
  /** Agujero en el que entra el eje a presión. */
  readonly axleHole: number;
}
