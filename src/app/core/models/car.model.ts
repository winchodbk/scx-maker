import type { BufferGeometry } from 'three';

export type Axis = 'x' | 'y' | 'z';
/** Ejes horizontales posibles para el largo del coche (la escena es Y arriba). */
export type LengthAxis = 'x' | 'z';

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Modelo cargado, en unidades del STL, centrado en X/Z y con el mínimo de Y en 0. */
export interface CarSource {
  readonly fileName: string;
  readonly geometry: BufferGeometry;
  readonly size: Vec3;
  readonly triangles: number;
}

export interface ScaleSettings {
  /** Longitud del coche real en mm. `null` = conservar las unidades del STL como mm. */
  readonly realLengthMm: number | null;
  /** Denominador de la escala: 32 para 1:32. */
  readonly denominator: number;
}

/**
 * Cómo van las ruedas en la carrocería. `arch`: en un paso de rueda abierto por el costado.
 * `covered`: tapadas en parte o del todo; la piel no se corta. `open`: por fuera del coche.
 */
export type WheelMount = 'arch' | 'covered' | 'open';

export const WHEEL_MOUNTS: readonly { readonly value: WheelMount; readonly label: string }[] = [
  { value: 'arch', label: 'En paso de rueda' },
  { value: 'covered', label: 'Carenadas' },
  { value: 'open', label: 'Descubiertas (fórmula)' },
];

/** Medidas de un eje, en mm ya a escala. */
export interface AxleSettings {
  /** Distancia al centro del coche; positiva hacia el morro. */
  readonly position: number;
  readonly diameter: number;
  /** Largo transversal del cilindro, centrado en el coche. */
  readonly width: number;
  /** Altura del centro del eje sobre el suelo. */
  readonly height: number;
  readonly mount: WheelMount;
  /** Distancia entre las caras exteriores de los dos neumáticos. */
  readonly track: number;
  /** Ancho de las ruedas del modelo, para quitarlas si van descubiertas. */
  readonly wheelWidth: number;
}

export type AxleName = 'front' | 'rear';

export type WheelArchSettings = Readonly<Record<AxleName, AxleSettings>>;

/** Corte recto de la base y vaciado interior, en mm. */
export interface ShellSettings {
  readonly cutBase: boolean;
  readonly baseHeight: number;
  /** Solo tiene efecto con la base cortada: es por donde se abre la carrocería. */
  readonly hollow: boolean;
  /** Grosor de pared. Depende de la impresora, no de la escala. */
  readonly thickness: number;
  /** Rehace la piel de los modelos que no encierran un volumen. */
  readonly rebuild: boolean;
}

export type GizmoTarget = 'none' | 'car' | AxleName;
export type BusyState = 'idle' | 'loading' | 'searching' | 'cutting' | 'exporting';
