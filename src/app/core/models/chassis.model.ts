import type { LengthAxis } from './car.model';
import type { GuideStyle } from './extras.model';

/** Medidas (mm) de las piezas mecánicas que se montan en el chasis. */
export interface PartsProfile {
  /** Agujero impreso para el eje. */
  readonly axleHole: number;
  readonly guideHole: number;
  readonly guidePostLength: number;
  /** Altura sobre la pista de la cara en la que apoya la guía. */
  readonly guideSeatHeight: number;
  readonly motorLength: number;
  readonly motorWidth: number;
  readonly motorHeight: number;
  /** Holgura alrededor del motor, por lado. */
  readonly motorClearance: number;
  readonly crownDiameter: number;
  readonly crownSlotWidth: number;
  readonly frontTyreDiameter: number;
  readonly rearTyreDiameter: number;
  readonly tyreWidth: number;
  /** Diámetro exterior de la llanta, sin neumático. */
  readonly frontRimDiameter: number;
  readonly rearRimDiameter: number;
  readonly rimWidth: number;
  /** Agujero de la llanta, en el que el eje entra a presión. */
  readonly rimAxleHole: number;
  readonly screwDiameter: number;
  readonly guidePostDiameter: number;
  readonly guideBladeLength: number;
  /** Desde el apoyo de la guía hasta la punta de la pala. */
  readonly guideBladeDepth: number;
  readonly guideBladeThickness: number;
  /** Imán rectangular: a lo ancho del coche, a lo largo y grosor. */
  readonly magnetLength: number;
  readonly magnetWidth: number;
  readonly magnetThickness: number;
  readonly ledDiameter: number;
}

/** Medidas aproximadas de la caja de cada motor. */
export const MOTORS = [
  { label: 'RX (caja grande)', motorLength: 38, motorWidth: 20.5, motorHeight: 15 },
  { label: 'Compacto (tipo FF-050)', motorLength: 25, motorWidth: 15.5, motorHeight: 12.2 },
] as const;

/**
 * Perfil Scalextric con motor RX en línea. PROVISIONAL: son valores aproximados,
 * sin comprobar con piezas reales. Los neumáticos salen de la ficha de un SCX con
 * RX42 y la llanta, de una tabla de neumáticos de recambio para un SCX; el asiento de
 * la guía, el tornillo, el agujero de la llanta, el grosor de la pala, el imán y el LED
 * son estimaciones.
 */
export const SCALEXTRIC_PROFILE: PartsProfile = {
  axleHole: 2.65,
  guideHole: 3.75,
  guidePostLength: 6.5,
  guideSeatHeight: 3,
  motorLength: 38,
  motorWidth: 20.5,
  motorHeight: 15,
  motorClearance: 0.4,
  crownDiameter: 15.8,
  crownSlotWidth: 5.5,
  frontTyreDiameter: 19.5,
  rearTyreDiameter: 19.5,
  tyreWidth: 9.8,
  frontRimDiameter: 16.2,
  rearRimDiameter: 16.2,
  rimWidth: 8.5,
  rimAxleHole: 2.4,
  screwDiameter: 2.2,
  guidePostDiameter: 3.5,
  guideBladeLength: 22,
  guideBladeDepth: 6.5,
  guideBladeThickness: 2,
  magnetLength: 20,
  magnetWidth: 10,
  magnetThickness: 2,
  ledDiameter: 3.1,
};

/** Datos del coche que condicionan el chasis, en mm. */
export interface ChassisSettings {
  readonly profile: PartsProfile;
  readonly carAxis: LengthAxis;
  /** Sentido del morro dentro del eje largo. */
  readonly forward: 1 | -1;
  /** Posición de cada eje respecto al centro, positiva hacia el morro. */
  readonly frontAxle: number;
  readonly rearAxle: number;
  /** Distancia entre las caras exteriores de los neumáticos de cada eje. */
  readonly frontTrack: number;
  readonly rearTrack: number;
  /** Ruedas por fuera: el chasis no puede apoyarse en el contorno de la carrocería. */
  readonly openWheels: boolean;
  /** Radio de los pasos de rueda de la carrocería. */
  readonly frontArchRadius: number;
  readonly rearArchRadius: number;
  /** Si lleva hueco para un imán delante del motor. */
  readonly magnet: boolean;
  /** Guía prevista: el imán tiene que dejarla girar. */
  readonly guide: GuideStyle;
}
