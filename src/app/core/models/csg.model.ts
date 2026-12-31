import type { LengthAxis, Vec3, WheelMount } from './car.model';
import type { ChassisSettings } from './chassis.model';
import type { InteriorSettings } from './extras.model';
import type { PieceFit, SkinRegion } from './piece.model';

/** Hueco de las dos ruedas de un eje: cilindro horizontal, perpendicular al largo del coche. */
export interface CylinderTool {
  readonly kind: 'cylinder';
  readonly mount: WheelMount;
  /**
   * En `arch`, distancia al centro hasta la que no se corta la piel: entre las ruedas puede
   * haber un capó más bajo que ellas. Sin ella, el corte va de lado a lado.
   */
  readonly inner?: number;
  /** Ancho de cada rueda descubierta. */
  readonly wheelWidth: number;
  readonly center: Vec3;
  readonly diameter: number;
  readonly length: number;
  readonly carAxis: LengthAxis;
}

/** Caja alineada con los ejes. */
export interface BoxTool {
  readonly kind: 'box';
  readonly center: Vec3;
  readonly size: Vec3;
}

/** Herramientas de corte. Las próximas fases añadirán aquí torretas, ranuras, etc. */
export type CutTool = CylinderTool | BoxTool;

/** Vaciado interior, en mm. */
export interface HollowSettings {
  readonly thickness: number;
  /** Altura del plano por el que la carrocería queda abierta. */
  readonly baseHeight: number;
}

/** Mallas como triángulos sueltos: 9 floats (3 vértices XYZ) por triángulo. */
export interface CsgRequest {
  readonly body: Float32Array<ArrayBuffer>;
  readonly tools: readonly CutTool[];
  readonly hollow: HollowSettings | null;
  /** Rehace la carrocería desde su piel, para modelos que no encierran un volumen. */
  readonly rebuild: boolean;
  /** Zonas que se separan de la carrocería. Solo tienen efecto si se vacía. */
  readonly pieces: readonly SkinRegion[];
  readonly fit: PieceFit;
  /** Requiere vaciar la carrocería. */
  readonly chassis: ChassisSettings | null;
  /** Bandeja con piloto. Requiere vaciar la carrocería. */
  readonly interior: InteriorSettings | null;
  /** Alojamientos para LED detrás de las piezas indicadas. */
  readonly led: { readonly diameter: number; readonly pieces: readonly number[] } | null;
}

/** Carrocería y piezas, en el mismo orden que `CsgRequest.pieces`. */
export interface CsgResult {
  readonly body: Float32Array<ArrayBuffer>;
  readonly pieces: readonly Float32Array<ArrayBuffer>[];
  readonly chassis: Float32Array<ArrayBuffer> | null;
  readonly interior: InteriorResult | null;
  readonly warnings: readonly string[];
}

export interface InteriorResult {
  readonly tray: Float32Array<ArrayBuffer>;
  readonly driver: Float32Array<ArrayBuffer> | null;
  readonly warnings: readonly string[];
}

/** Lo que comparten la carrocería y las piezas; se calcula primero. */
export interface PreparedModel {
  readonly cavity: Float32Array<ArrayBuffer>;
  /** Interior con una pared más gruesa: el hueco que queda tras las pestañas. */
  readonly deeper: Float32Array<ArrayBuffer>;
  readonly chassis: Float32Array<ArrayBuffer> | null;
  readonly posts: readonly Float32Array<ArrayBuffer>[];
  /** Sitio reservado para la placa del chasis. */
  readonly keepOut: Float32Array<ArrayBuffer> | null;
  /** Lo que la carrocería de un fórmula tiene que ceder a la mecánica. */
  readonly carve: readonly Float32Array<ArrayBuffer>[];
  /** Carrocería rehecha, si se ha pedido. */
  readonly rebuilt: RebuiltBody | null;
  readonly warnings: readonly string[];
}

export interface RebuiltBody {
  /** Pared de grosor uniforme, abierta por abajo. */
  readonly shell: Float32Array<ArrayBuffer>;
  /** El mismo exterior, pero macizo. */
  readonly solid: Float32Array<ArrayBuffer>;
}

export interface ShellResult {
  readonly body: Float32Array<ArrayBuffer>;
  readonly warnings: readonly string[];
}

/** Pasos en los que se reparte `buildModel` entre varios workers. */
export type CsgTask =
  | { readonly step: 'prepare'; readonly request: CsgRequest }
  | {
      readonly step: 'shell';
      readonly request: CsgRequest;
      readonly prepared: PreparedModel | null;
    }
  | {
      readonly step: 'interior';
      readonly request: CsgRequest;
      readonly prepared: PreparedModel;
    }
  | {
      readonly step: 'pieces';
      readonly request: CsgRequest;
      readonly prepared: PreparedModel;
      readonly indices: readonly number[];
    };

export interface CsgStepResults {
  readonly prepare: PreparedModel | null;
  readonly shell: ShellResult;
  readonly interior: InteriorResult | null;
  readonly pieces: Float32Array<ArrayBuffer>[];
}

export type CsgResponse =
  | { readonly ok: true; readonly result: CsgStepResults[keyof CsgStepResults] }
  | { readonly ok: false; readonly message: string };
