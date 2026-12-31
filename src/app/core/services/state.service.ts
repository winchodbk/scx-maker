import { Injectable, computed, signal } from '@angular/core';
import type { BufferGeometry } from 'three';
import {
  geometryFromPositions,
  restOnFloor,
  rotate90,
  toTriangleSoup,
} from '../geometry/mesh.utils';
import type {
  Axis,
  AxleName,
  AxleSettings,
  BusyState,
  CarSource,
  GizmoTarget,
  LengthAxis,
  ScaleSettings,
  ShellSettings,
  WheelMount,
  Vec3,
  WheelArchSettings,
} from '../models/car.model';
import {
  type ChassisSettings,
  type PartsProfile,
  SCALEXTRIC_PROFILE,
} from '../models/chassis.model';
import type { CutTool, CylinderTool, HollowSettings } from '../models/csg.model';
import {
  type BuiltModel,
  DEFAULT_COLORS,
  type ExportKind,
  FILAMENT_FIT,
  PIECE_KINDS,
  type PartColors,
  type Piece,
  type PieceKind,
} from '../models/piece.model';
import { DEFAULT_EXTRAS, type ExtraSettings, type InteriorSettings } from '../models/extras.model';
import type { Preferences, ProjectSettings } from '../models/project.model';
import type { RimStyle } from '../models/rim.model';
import { type DetectedAxle, detectCar, standUp } from '../geometry/detect';
import { dropStand } from '../geometry/loose-parts';
import { isBroken } from '../geometry/rebuild';
import { mapRegion } from '../geometry/skin';

const pieceName = (kind: PieceKind, id: number) =>
  `${PIECE_KINDS.find(({ value }) => value === kind)!.label} ${id}`;
/** Al cambiar el morro de lado, los faros pasan a ser pilotos y al revés. */
const SWAPPED: Partial<Record<PieceKind, PieceKind>> = {
  headlight: 'taillight',
  taillight: 'headlight',
};

/** Aire (mm, entre los dos lados) para el hombro del neumático bajo una aleta. */
const COVERED_SLACK = 1.6;
/** Cuánto se mete la rueda respecto al costado cuando no se conoce su sitio. */
const TYRE_INSET = 1.5;

const ORIGIN: Vec3 = { x: 0, y: 0, z: 0 };

/** Medidas de partida según las proporciones habituales de un turismo. */
function defaultWheels(carLength: number, carWidth: number): WheelArchSettings {
  const size = {
    diameter: carLength * 0.16,
    width: carWidth * 1.1,
    height: carLength * 0.07,
    mount: 'arch' as const,
    track: carWidth - 2 * TYRE_INSET,
    wheelWidth: carWidth * 0.18,
  };
  return {
    front: { ...size, position: carLength * 0.29 },
    rear: { ...size, position: carLength * -0.29 },
  };
}

/** Justo por encima de los bajos en un turismo normal. */
function defaultBaseHeight(carLength: number): number {
  return carLength * 0.035;
}

function scaleAxle(axle: AxleSettings, k: number): AxleSettings {
  return {
    mount: axle.mount,
    track: axle.track * k,
    wheelWidth: axle.wheelWidth * k,
    position: axle.position * k,
    diameter: axle.diameter * k,
    width: axle.width * k,
    height: axle.height * k,
  };
}

/** Única fuente de verdad del proyecto. No conoce ni la escena ni la interfaz. */
@Injectable({ providedIn: 'root' })
export class StateService {
  private readonly _source = signal<CarSource | null>(null);
  private readonly _scale = signal<ScaleSettings>({ realLengthMm: 4500, denominator: 32 });
  private readonly _lengthAxis = signal<LengthAxis>('x');
  /** Hacia dónde mira el morro dentro del eje largo. */
  private readonly _frontSign = signal<1 | -1>(1);
  private readonly _carPosition = signal<Vec3>(ORIGIN);
  private readonly _wheels = signal<WheelArchSettings>(defaultWheels(140, 56));
  private readonly _shell = signal<ShellSettings>({
    cutBase: true,
    baseHeight: defaultBaseHeight(140),
    hollow: true,
    thickness: 1.2,
    rebuild: false,
  });
  private readonly _pieces = signal<readonly Piece[]>([]);
  private readonly _withChassis = signal(true);
  private readonly _rimStyle = signal<RimStyle | null>('five');
  private readonly _partsProfile = signal<PartsProfile>(SCALEXTRIC_PROFILE);
  private readonly _extras = signal<ExtraSettings>(DEFAULT_EXTRAS);
  /** Giros manuales desde que se cargó el archivo. */
  private readonly _turns = signal<readonly Axis[]>([]);
  private readonly _colors = signal<PartColors>(DEFAULT_COLORS);
  private readonly _result = signal<BuiltModel | null>(null);

  readonly source = this._source.asReadonly();
  readonly scale = this._scale.asReadonly();
  readonly lengthAxis = this._lengthAxis.asReadonly();
  readonly carPosition = this._carPosition.asReadonly();
  readonly wheels = this._wheels.asReadonly();
  readonly shell = this._shell.asReadonly();
  /** Lunas, luces y rejillas, en unidades del STL. */
  readonly pieces = this._pieces.asReadonly();
  /** Carrocería y piezas ya generadas, en mm. Se descarta al cambiar cualquier parámetro. */
  readonly result = this._result.asReadonly();

  readonly withChassis = this._withChassis.asReadonly();
  /** Modelo de llanta, o `null` si no se generan. */
  readonly rimStyle = this._rimStyle.asReadonly();
  readonly partsProfile = this._partsProfile.asReadonly();
  readonly extras = this._extras.asReadonly();

  /** Pieza resaltada en la escena al pasar por la lista. */
  readonly highlighted = signal<number | null>(null);
  readonly colors = this._colors.asReadonly();

  readonly gizmo = signal<GizmoTarget>('none');
  readonly busy = signal<BusyState>('idle');
  readonly error = signal<string | null>(null);
  /** Si los ajustes actuales vienen de la última vez que se abrió el coche. */
  readonly restored = signal(false);

  /** Factor de unidades del STL a mm a escala. */
  readonly factor = computed(() => {
    const source = this._source();
    const { realLengthMm, denominator } = this._scale();
    if (!source || realLengthMm === null) {
      return 1;
    }
    return realLengthMm / denominator / source.size[this._lengthAxis()];
  });

  /** Ruedas o pasos de rueda reconocidos en el modelo, en unidades del STL. */
  readonly detected = computed(() => {
    const source = this._source();
    return source && detectCar(toTriangleSoup(source.geometry), this._lengthAxis());
  });

  /** Dimensiones a escala, en mm. */
  readonly dimensions = computed<Vec3 | null>(() => {
    const size = this._source()?.size;
    const k = this.factor();
    return size ? { x: size.x * k, y: size.y * k, z: size.z * k } : null;
  });

  readonly carLength = computed(() => this.dimensions()?.[this._lengthAxis()] ?? 0);
  readonly carWidth = computed(
    () => this.dimensions()?.[this._lengthAxis() === 'x' ? 'z' : 'x'] ?? 0,
  );

  /** Coche de tipo fórmula. */
  readonly openWheels = computed(() => {
    const { front, rear } = this._wheels();
    return front.mount === 'open' && rear.mount === 'open';
  });

  /** Datos para el chasis, o `null` si no se genera. */
  readonly chassis = computed<ChassisSettings | null>(() =>
    this._withChassis() && this.hollow() ? this.mechanics() : null,
  );

  /** Situación de los ejes y medidas de las piezas mecánicas. */
  readonly mechanics = computed<ChassisSettings>(() => {
    const { front, rear } = this._wheels();
    return {
      profile: this._partsProfile(),
      carAxis: this._lengthAxis(),
      forward: this._frontSign(),
      frontAxle: front.position,
      rearAxle: rear.position,
      frontTrack: front.track,
      rearTrack: rear.track,
      openWheels: this.openWheels(),
      frontArchRadius: front.diameter / 2,
      rearArchRadius: rear.diameter / 2,
      magnet: this._extras().magnet,
      guide: this._extras().guide ?? 'standard',
    };
  });

  /** Datos del interior con piloto, o `null` si no se genera. */
  readonly interior = computed<InteriorSettings | null>(() => {
    const size = this.dimensions();
    const { interior, driverSide, figure } = this._extras();
    if (!size || !interior || !this.hollow()) {
      return null;
    }
    const common = {
      carAxis: this._lengthAxis(),
      forward: this._frontSign(),
      scale: 32 / this._scale().denominator,
      driverSide,
      openWheels: this.openWheels(),
      figure,
    };
    if (common.openWheels) {
      return { ...common, trayTop: 0, motorTop: 0 };
    }
    const { y } = this._carPosition();
    const heights = this._pieces()
      .filter(({ kind }) => kind === 'glass')
      .flatMap(({ path }) => path.map((point) => point.y));
    if (heights.length === 0) {
      return null; // Sin lunas no se vería.
    }
    // Justo por debajo de la pestaña de las lunas.
    const trayTop = Math.min(...heights) * this.factor() + y - FILAMENT_FIT.flangeWidth - 0.3;
    const { rearTyreDiameter, motorHeight } = this._partsProfile();
    return {
      ...common,
      trayTop,
      motorTop: (rearTyreDiameter + motorHeight) / 2 + 0.4,
    };
  });

  /** Todo lo que se guarda en un proyecto. */
  readonly settings = computed<ProjectSettings>(() => ({
    version: 1,
    turns: this._turns(),
    scale: this._scale(),
    lengthAxis: this._lengthAxis(),
    forward: this._frontSign(),
    carPosition: this._carPosition(),
    wheels: this._wheels(),
    shell: this._shell(),
    pieces: this._pieces(),
    withChassis: this._withChassis(),
    rimStyle: this._rimStyle(),
    partsProfile: this._partsProfile(),
    colors: this._colors(),
    extras: this._extras(),
  }));

  /** Vector unitario que apunta hacia el morro. */
  readonly forward = computed<Vec3>(() => {
    const sign = this._frontSign();
    return this._lengthAxis() === 'x' ? { x: sign, y: 0, z: 0 } : { x: 0, y: 0, z: sign };
  });

  /** Distancia entre ejes (batalla), en mm. */
  readonly wheelbase = computed(() => this._wheels().front.position - this._wheels().rear.position);

  /** Cilindros de los pasos de rueda: primero el eje delantero y después el trasero. */
  readonly axleTools = computed<CylinderTool[]>(() => {
    const { front, rear } = this._wheels();
    const carAxis = this._lengthAxis();
    const forward = this.forward();
    const { tyreWidth } = this._partsProfile();
    const tool = (axle: AxleSettings): CylinderTool => ({
      kind: 'cylinder',
      mount: axle.mount,
      wheelWidth: axle.wheelWidth,
      inner: Math.max(0, axle.track / 2 - Math.max(axle.wheelWidth, tyreWidth) - 1.5),
      center: { x: forward.x * axle.position, y: axle.height, z: forward.z * axle.position },
      diameter: axle.diameter,
      length: axle.mount === 'open' ? axle.track : axle.width,
      carAxis,
    });
    return [tool(front), tool(rear)];
  });

  readonly cutTools = computed<CutTool[]>(() => {
    const { cutBase, baseHeight } = this._shell();
    const tools: CutTool[] = [...this.axleTools()];
    const size = this.dimensions();
    if (cutBase && size) {
      // Caja holgada por los lados y por debajo, aunque el coche esté desplazado.
      const { x, y, z } = this._carPosition();
      const height = baseHeight - Math.min(y, baseHeight) + size.y;
      tools.push({
        kind: 'box',
        center: { x, y: baseHeight - height / 2, z },
        size: { x: size.x * 1.5, y: height, z: size.z * 1.5 },
      });
    }
    return tools;
  });

  readonly hollow = computed<HollowSettings | null>(() => {
    const { cutBase, baseHeight, hollow, thickness } = this._shell();
    return cutBase && hollow ? { thickness, baseHeight } : null;
  });

  loadCar(fileName: string, geometry: BufferGeometry): void {
    const upright = standUp(toTriangleSoup(geometry));
    this.setGeometry(fileName, geometryFromPositions(upright));
    const car = this.detected();
    if (car?.from === 'wheels') {
      const clean = dropStand(toTriangleSoup(this._source()!.geometry), car.sill);
      if (clean.length < upright.length) this.setGeometry(fileName, geometryFromPositions(clean));
    }
    this._pieces.set([]);
    this._turns.set([]);
    this.detectLengthAxis();
    this.resetPlacement();
    const rebuild = this.openWheels() || isBroken(toTriangleSoup(this._source()!.geometry));
    this._shell.update((shell) => ({ ...shell, rebuild }));
  }

  /** Vuelve a detectar todo como si se acabara de abrir. */
  reload(): void {
    const source = this._source();
    if (source) {
      this.loadCar(source.fileName, source.geometry);
    }
  }

  /** Deja el coche recién cargado como se guardó. */
  restore(settings: ProjectSettings): void {
    settings.turns.forEach((axis) => this.rotate(axis));
    this._scale.set(settings.scale);
    this._lengthAxis.set(settings.lengthAxis);
    this._frontSign.set(settings.forward);
    this._carPosition.set(settings.carPosition);
    // Los proyectos antiguos no guardaban cómo van montadas las ruedas.
    const { front, rear } = defaultWheels(this.carLength(), this.carWidth());
    this._wheels.set({
      front: { ...front, ...settings.wheels.front },
      rear: { ...rear, ...settings.wheels.rear },
    });
    this._shell.update((shell) => ({ ...shell, ...settings.shell }));
    this._pieces.set(settings.pieces);
    this.applyPreferences(settings);
  }

  /** Lo que falte (guardado por una versión anterior) se queda con el valor de serie. */
  applyPreferences(preferences: Preferences): void {
    this._withChassis.set(preferences.withChassis);
    this._rimStyle.set(preferences.rimStyle);
    this._partsProfile.set({ ...SCALEXTRIC_PROFILE, ...preferences.partsProfile });
    this._colors.set({ ...DEFAULT_COLORS, ...preferences.colors });
    this._extras.set({ ...DEFAULT_EXTRAS, ...preferences.extras });
    this.discardResult();
  }

  rotate(axis: Axis): void {
    const source = this._source();
    if (!source) {
      return;
    }
    const rotated = geometryFromPositions(rotate90(toTriangleSoup(source.geometry), axis));
    this.setGeometry(source.fileName, rotated);
    this._turns.update((turns) => [...turns, axis]);

    if (axis === 'y') {
      // El coche gira en planta: los ejes y la posición giran con él.
      const wasX = this._lengthAxis() === 'x';
      this._lengthAxis.set(wasX ? 'z' : 'x');
      if (wasX) {
        this.invertFrontSign(); // +X pasa a -Z, mientras que +Z pasa a +X.
      }
      const turn = (p: Vec3): Vec3 => ({ x: p.z, y: p.y, z: -p.x });
      this._carPosition.update(turn);
      this._pieces.update((pieces) =>
        pieces.map((piece) => ({
          ...piece,
          ...mapRegion(piece, turn),
          path: piece.path.map(turn),
        })),
      );
    } else {
      // Cambian alto, ancho y quizá largo: los ajustes anteriores ya no sirven.
      this._pieces.set([]);
      this.detectLengthAxis();
      this.resetPlacement();
    }
  }

  /** Centra en X/Z y lleva el mínimo de Y a 0 (la geometría ya está normalizada así). */
  placeOnFloor(): void {
    this.moveCar(ORIGIN);
  }

  moveCar(position: Vec3): void {
    this._carPosition.set(position);
    this.discardResult();
  }

  setLengthAxis(axis: LengthAxis): void {
    if (axis === this._lengthAxis()) {
      return;
    }
    this._lengthAxis.set(axis);
    this.resetPlacement();
    this.discardResult();
  }

  /** Intercambia morro y trasera: las medidas de cada eje pasan al otro extremo. */
  flipFront(): void {
    this.invertFrontSign();
    // Los huecos se quedan donde estaban; solo cambian de medidas.
    this._wheels.update(({ front, rear }) => ({
      front: { ...front, position: -rear.position },
      rear: { ...rear, position: -front.position },
    }));
    this._pieces.update((pieces) =>
      pieces.map((piece) => {
        const kind = SWAPPED[piece.kind] ?? piece.kind;
        return { ...piece, kind, name: pieceName(kind, piece.id) };
      }),
    );
    this.discardResult();
  }

  /** Cambia la escala y ajusta en proporción lo ya colocado en mm. */
  updateScale(change: Partial<ScaleSettings>): void {
    const before = this.factor();
    this._scale.update((scale) => ({ ...scale, ...change }));
    const k = this.factor() / before;
    this._wheels.update((w) => ({
      front: scaleAxle(w.front, k),
      rear: scaleAxle(w.rear, k),
    }));
    this._shell.update((s) => ({ ...s, baseHeight: s.baseHeight * k }));
    this._carPosition.update((p) => ({ x: p.x * k, y: p.y * k, z: p.z * k }));
    this.discardResult();
  }

  updateAxle(name: AxleName, change: Partial<AxleSettings>): void {
    this._wheels.update((wheels) => ({ ...wheels, [name]: { ...wheels[name], ...change } }));
    this.discardResult();
  }

  /** Cambia cómo va montada la rueda y, con ello, hasta dónde llega su hueco. */
  setMount(name: AxleName, mount: WheelMount): void {
    const { track } = this._wheels()[name];
    this.updateAxle(name, {
      mount,
      width: mount === 'covered' ? track + COVERED_SLACK : this.carWidth() * 1.1,
    });
    if (this.openWheels()) {
      this.updateShell({ rebuild: true });
    }
  }

  setWithChassis(enabled: boolean): void {
    this._withChassis.set(enabled);
    this.discardResult();
  }

  setRimStyle(style: RimStyle | null): void {
    this._rimStyle.set(style);
    this.discardResult();
  }

  updateExtras(change: Partial<ExtraSettings>): void {
    this._extras.update((extras) => ({ ...extras, ...change }));
    this.discardResult();
  }

  updateParts(change: Partial<PartsProfile>): void {
    this._partsProfile.update((profile) => ({ ...profile, ...change }));
    this.discardResult();
  }

  updateShell(change: Partial<ShellSettings>): void {
    this._shell.update((shell) => ({ ...shell, ...change }));
    this.discardResult();
  }

  addPieces(kind: PieceKind, pieces: readonly Omit<Piece, 'id' | 'kind' | 'name'>[]): void {
    this._pieces.update((current) => {
      let id = Math.max(0, ...current.map((piece) => piece.id));
      const added = pieces.map((piece): Piece => {
        id++;
        return { ...piece, id, kind, name: pieceName(kind, id) };
      });
      return [...current, ...added];
    });
    this.discardResult();
  }

  setPieceKind(id: number, kind: PieceKind): void {
    this._pieces.update((pieces) =>
      pieces.map((piece) =>
        piece.id === id ? { ...piece, kind, name: pieceName(kind, id) } : piece,
      ),
    );
    this.discardResult();
  }

  removePiece(id: number): void {
    this._pieces.update((pieces) => pieces.filter((piece) => piece.id !== id));
    this.discardResult();
  }

  /** Solo cambia la vista: el modelo generado sigue valiendo. */
  setColor(kind: ExportKind, color: string): void {
    this._colors.update((colors) => ({ ...colors, [kind]: color }));
  }

  resetParts(): void {
    this._partsProfile.set(SCALEXTRIC_PROFILE);
    this.discardResult();
  }

  resetWheels(): void {
    this._wheels.set(this.detectedWheels() ?? defaultWheels(this.carLength(), this.carWidth()));
    this.discardResult();
  }

  setResult(model: BuiltModel): void {
    this._result.set(model);
  }

  discardResult(): void {
    this._result.set(null);
  }

  /** Tras cambiar las proporciones del coche, nada de lo colocado en mm sirve ya. */
  private resetPlacement(): void {
    const car = this.detected();
    this._frontSign.set(car?.forward ?? 1);
    this._carPosition.set({ x: 0, y: this.liftWithoutWheels(), z: 0 });
    this.resetWheels();
    this._shell.update((s) => ({ ...s, baseHeight: this.startingBaseHeight() }));
  }

  /** Una carrocería sin ruedas se levanta hasta que sus arcos quedan a la altura del eje. */
  private liftWithoutWheels(): number {
    const car = this.detected();
    if (car?.from !== 'arches') {
      return 0;
    }
    const { frontTyreDiameter, rearTyreDiameter } = this._partsProfile();
    const arches = ((car.axles[0].height + car.axles[1].height) / 2) * this.factor();
    return Math.max(0, (frontTyreDiameter + rearTyreDiameter) / 4 - arches);
  }

  private startingBaseHeight(): number {
    const car = this.detected();
    if (!car) {
      return defaultBaseHeight(this.carLength());
    }
    const sill = car.sill * this.factor();
    // Con ruedas, un poco por debajo de los bajos; si ya apoya en ellos, justo por encima.
    return sill > 0.01 * this.carLength()
      ? sill * 0.95 + this._carPosition().y
      : sill + this._carPosition().y + 0.3;
  }

  private detectedWheels(): WheelArchSettings | null {
    const car = this.detected();
    if (!car) {
      return null;
    }
    const sign = this._frontSign();
    const [rear, front] = sign === 1 ? car.axles : [car.axles[1], car.axles[0]];
    const k = this.factor();
    const widest = this.carWidth() - 2 * TYRE_INSET;
    const axle = ({
      position,
      height,
      archDiameter,
      mount,
      faces,
    }: DetectedAxle): AxleSettings => ({
      mount,
      track: faces
        ? Math.min(2 * faces.outer * k, mount === 'open' ? Infinity : widest) -
          (mount === 'covered' ? COVERED_SLACK : 0)
        : widest,
      wheelWidth: faces ? (faces.outer - faces.inner) * k + 1 : this.carWidth() * 0.18,
      position: position * k * sign,
      height: height * k + this._carPosition().y,
      diameter: archDiameter * k,
      // Bajo la aleta, el hueco llega solo hasta la cara de la rueda.
      width: faces && mount === 'covered' ? 2 * faces.outer * k : this.carWidth() * 1.1,
    });
    return { front: axle(front), rear: axle(rear) };
  }

  private setGeometry(fileName: string, geometry: BufferGeometry): void {
    const size = restOnFloor(geometry);
    const triangles = geometry.getAttribute('position').count / 3;
    this._source.set({ fileName, geometry, size, triangles });
    this.discardResult();
  }

  private invertFrontSign(): void {
    this._frontSign.update((sign) => (sign === 1 ? -1 : 1));
  }

  private detectLengthAxis(): void {
    const size = this._source()?.size;
    this._lengthAxis.set(size && size.z > size.x ? 'z' : 'x');
  }
}
