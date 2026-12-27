import type {
  Axis,
  LengthAxis,
  ScaleSettings,
  ShellSettings,
  Vec3,
  WheelArchSettings,
} from './car.model';
import type { PartsProfile } from './chassis.model';
import type { ExtraSettings } from './extras.model';
import type { PartColors, Piece } from './piece.model';
import type { RimStyle } from './rim.model';

/** Ajustes que se comparten entre coches. */
export interface Preferences {
  readonly withChassis: boolean;
  readonly rimStyle: RimStyle | null;
  readonly partsProfile: PartsProfile;
  readonly colors: PartColors;
  readonly extras: ExtraSettings;
}

/** Todo lo que hace falta, además del STL, para volver a dejar un coche como estaba. */
export interface ProjectSettings extends Preferences {
  readonly version: 1;
  /** Giros manuales, en orden, tras la orientación automática. */
  readonly turns: readonly Axis[];
  readonly scale: ScaleSettings;
  readonly lengthAxis: LengthAxis;
  readonly forward: 1 | -1;
  readonly carPosition: Vec3;
  readonly wheels: WheelArchSettings;
  readonly shell: ShellSettings;
  readonly pieces: readonly Piece[];
}
