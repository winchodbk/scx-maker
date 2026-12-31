import { BoxGeometry, CylinderGeometry, ExtrudeGeometry, Shape, Vector2, Vector3 } from 'three';
import type { Vec3 } from '../models/car.model';
import type { ChassisSettings, PartsProfile } from '../models/chassis.model';
import type { GuideStyle } from '../models/extras.model';
import type { Point2 } from '../models/piece.model';
import { type Brush, brush, soupBrush, subtract, union } from './brushes';
import { quarterTurns, slice, turn, turnPoint } from './car-axes';
import { type EndBend, bend, bendPoint, findEndBend } from './end-bend';
import { guideBossRadius, guidePosition, guideReach } from './guide';
import { geometryFromPositions, toTriangleSoup } from './mesh.utils';
import { containsPoint, offsetOutline, traceSections, traceShape } from './outline';
import { Skin } from './skin';

// Todo este archivo trabaja en ejes locales: X a lo ancho, Y arriba, Z hacia el morro.

const PLATE = 2;
const WALL = 1.6;
const CRADLE_FLOOR = 1;
/** Holgura entre el chasis y la carrocería. */
const BODY_GAP = 0.3;
/** Entre el soporte del eje y la rueda. */
const WHEEL_GAP = 0.5;
/** Lo que se aparta la carrocería de un fórmula de la mecánica. */
const CARVE_GAP = 0.4;
/** Media anchura de los soportes de eje de un fórmula: el morro es estrecho. */
const OPEN_FRONT = 8;
const POST_RADIUS = 3;
const POST_SEGMENTS = 32;
const BLOCK_HEIGHT = 8;
/** Profundidad del agujero para la rosca. */
const PILOT = 10;
/** Alto de una torreta anclada a los bajos. */
const ROOTED = 9;
/** Paso para una brida que sujeta el motor. */
const TIE = { width: 4, thickness: 1.8 };

/** `gap`: del suelo de la cubeta a la pista. */
const MAGNET = { gap: 1.2, floor: 0.8, wall: 1.2 };

export interface ChassisResult {
  readonly chassis: Float32Array<ArrayBuffer>;
  /** Torretas para atornillar el chasis; hay que unirlas a la carrocería. */
  readonly posts: readonly Brush[];
  /** Sitio de la placa, con holgura: ninguna otra pieza puede ocuparlo. */
  readonly keepOut: Brush;
  /** Volúmenes que hay que quitar a la carrocería; vacío si el chasis cabe por su abertura. */
  readonly carve: readonly Brush[];
  readonly warnings: readonly string[];
}

interface Layout {
  readonly profile: PartsProfile;
  readonly outline: readonly Point2[];
  /** Cara inferior de la placa. */
  readonly bottom: number;
  readonly frontAxle: number;
  readonly rearAxle: number;
  /** Media anchura de los soportes de cada eje, entre las ruedas. */
  readonly frontHalf: number;
  readonly rearHalf: number;
  /** Fórmula: la placa no sigue el contorno de la carrocería. */
  readonly open: boolean;
  /** Elevación de la cola y del morro. Todo se construye con la placa plana y se dobla al final. */
  readonly tail: EndBend | null;
  readonly nose: EndBend | null;
  readonly magnet: boolean;
  readonly guide: GuideStyle;
}

/**
 * Chasis que encaja en la abertura inferior de la carrocería, con la cola a la altura
 * de los bajos. `body` es el modelo original y `cavity` su interior, en coordenadas de
 * la escena; `isFree` indica si una torreta puede apoyar en ese punto del interior.
 */
export function buildChassis(
  body: Float32Array<ArrayBuffer>,
  cavity: Float32Array<ArrayBuffer>,
  settings: ChassisSettings,
  bottom: number,
  thickness: number,
  isFree: (point: Vec3) => boolean,
): ChassisResult {
  if (settings.openWheels) {
    return buildOpenChassis(body, settings, bottom, thickness);
  }
  const { profile, frontAxle, rearAxle } = settings;
  const turns = quarterTurns(settings);
  const model = turn(body, turns);
  const wheelEnd = (tyre: number, arch: number) => Math.max(tyre / 2, arch) + 0.5;
  const tail = findEndBend(
    model,
    bottom,
    crownEnd(profile, rearAxle),
    rearAxle - wheelEnd(profile.rearTyreDiameter, settings.rearArchRadius),
    -1,
  );
  const nose = findEndBend(
    model,
    bottom,
    guidePosition(settings) + guideBossRadius(profile) + 0.5,
    frontAxle + wheelEnd(profile.frontTyreDiameter, settings.frontArchRadius),
    1,
  );
  const ends = [tail, nose].filter((end) => end !== null);
  const interior = turn(cavity, turns);
  const local = bend(interior, ends, -1);

  const between = (track: number) => track / 2 - profile.tyreWidth - WHEEL_GAP;
  const [frontSpace, rearSpace] = [between(settings.frontTrack), between(settings.rearTrack)];
  const wheels = (axle: number, tyre: number, arch: number, space: number) =>
    [-1, 1].map((side): Point2[] => {
      const length = Math.max(tyre / 2, arch) + 1.5;
      const [near, far] = [side * space, side * 200];
      return [
        [near, axle - length],
        [far, axle - length],
        [far, axle + length],
        [near, axle + length],
      ];
    });
  const sections = [
    ...[0.1, PLATE / 2, PLATE - 0.1].map((height) => slice(local, bottom + height)),
    // Los extremos también tienen que caber por la abertura mientras suben hasta su sitio.
    ...(ends.length > 0 ? [0, -1 / 3, -2 / 3] : []).map((part) =>
      slice(bend(interior, ends, part), bottom + 0.1),
    ),
  ];
  const cutouts = [
    ...wheels(frontAxle, profile.frontTyreDiameter, settings.frontArchRadius, frontSpace),
    ...wheels(rearAxle, profile.rearTyreDiameter, settings.rearArchRadius, rearSpace),
  ];
  const outline = traceSections(sections, cutouts, -BODY_GAP);
  if (outline.length < 3) {
    throw new Error('No hay sitio para el chasis a esa altura: cambia la altura del corte.');
  }

  const layout: Layout = {
    profile,
    outline,
    bottom,
    frontAxle,
    rearAxle,
    frontHalf: frontSpace,
    rearHalf: rearSpace,
    open: false,
    tail,
    nose,
    magnet: settings.magnet,
    guide: settings.guide,
  };
  const features = createFeatures(layout);
  const { posts, holes, warnings } = createPosts(
    layout,
    new Skin(geometryFromPositions(local)),
    thickness,
    (point) => isFree(turnPoint(bendPoint(point, ends), 4 - turns)),
  );
  const chassis = subtract(
    union(createPlate(layout), ...features.solids),
    ...features.cuts,
    ...holes,
  );
  const back = (part: Brush) => turn(bend(toTriangleSoup(part.geometry), ends, 1), 4 - turns);
  return {
    chassis: back(chassis),
    posts: posts.map((post) => soupBrush(back(post))),
    keepOut: soupBrush(back(createPlate(layout, BODY_GAP / 2))),
    carve: [],
    warnings: [
      ...features.warnings,
      ...warnings,
      ...motorWarning(layout, new Skin(geometryFromPositions(model.slice()))),
    ],
  };
}

/**
 * Chasis de un fórmula: una placa estrecha con la mecánica, que no se apoya en el contorno
 * de la carrocería. Es ella la que cede el sitio (`carve`).
 */
function buildOpenChassis(
  body: Float32Array<ArrayBuffer>,
  settings: ChassisSettings,
  baseHeight: number,
  thickness: number,
): ChassisResult {
  const { profile, frontAxle, rearAxle } = settings;
  const turns = quarterTurns(settings);
  const between = (track: number) => track / 2 - profile.tyreWidth - WHEEL_GAP;
  const plan = openPlan(settings);
  const layout: Layout = {
    profile,
    outline: traceShape(plan),
    // El suelo del coche queda más bajo que el apoyo de la guía, que tiene que girar.
    bottom: Math.max(baseHeight, profile.guideSeatHeight + 0.25),
    frontAxle,
    rearAxle,
    frontHalf: Math.min(OPEN_FRONT, between(settings.frontTrack)),
    rearHalf: Math.min(cradleBox(profile, rearAxle).half + WALL, between(settings.rearTrack)),
    open: true,
    tail: null,
    nose: null,
    magnet: settings.magnet,
    guide: settings.guide,
  };
  const model = new Skin(geometryFromPositions(turn(body, turns)));
  const { posts, holes, centers, warnings } = createPosts(layout, model, thickness, () => true);
  // La placa se ensancha hasta donde haya encontrado sitio para los tornillos.
  const pads = centers.map(([x, z]): Point2[] => {
    const [near, far, half] = [0, x + Math.sign(x) * (POST_RADIUS + 1.5), POST_RADIUS + 1.5];
    return [
      [near, z - half],
      [far, z - half],
      [far, z + half],
      [near, z + half],
    ];
  });
  const wide = {
    ...layout,
    outline: traceShape([...plan, ...pads.filter(([a, b]) => a[0] !== b[0])]),
  };
  const features = createFeatures(wide);
  const back = (part: Brush) => turn(toTriangleSoup(part.geometry), 4 - turns);
  const scene = (part: Brush) => soupBrush(back(part));
  return {
    chassis: back(
      subtract(union(createPlate(wide), ...features.solids), ...features.cuts, ...holes),
    ),
    posts: posts.map(scene),
    keepOut: scene(createPlate(wide, BODY_GAP / 2)),
    carve: [
      ...carveFor(wide),
      // La torreta es corta: el tornillo sigue por dentro de la carrocería.
      ...centers.map((center) =>
        cylinder((profile.screwDiameter - 0.4) / 2, 0, layout.bottom + PLATE + PILOT, center),
      ),
    ].map(scene),
    warnings: [...features.warnings, ...warnings, ...motorWarning(wide, model)],
  };
}

/** Pieza mínima con todos los alojamientos, para probar las medidas antes del chasis. */
export function buildFitTest(profile: PartsProfile): Float32Array<ArrayBuffer> {
  const rearAxle = 0;
  const cradle = cradleBox(profile, rearAxle);
  const frontAxle = cradle.to + WALL + 5;
  const halfWidth = cradle.half + WALL + TIE.thickness + 2.5;
  const from = rearAxle - profile.crownDiameter / 2 - 4;
  const to = frontAxle + 12;
  const layout: Layout = {
    profile,
    bottom: 4.5,
    frontAxle,
    rearAxle,
    frontHalf: halfWidth,
    rearHalf: halfWidth,
    open: false,
    outline: [
      [-halfWidth, from],
      [halfWidth, from],
      [halfWidth, to],
      [-halfWidth, to],
    ],
    tail: null,
    nose: null,
    magnet: false,
    guide: 'standard',
  };
  const { solids, cuts } = createFeatures(layout);
  return toTriangleSoup(subtract(union(createPlate(layout), ...solids), ...cuts).geometry);
}

/** Hueco del motor: por delante de la corona, con su eje a la altura del eje trasero. */
function cradleBox(profile: PartsProfile, rearAxle: number) {
  const from = rearAxle + profile.crownDiameter / 2 + 1.5;
  return {
    from,
    to: from + profile.motorLength + 2 * profile.motorClearance,
    half: profile.motorWidth / 2 + profile.motorClearance,
    motorBottom: profile.rearTyreDiameter / 2 - profile.motorHeight / 2 - 0.2,
  };
}

function createFeatures(layout: Layout) {
  const { profile, bottom, frontAxle, rearAxle, frontHalf, rearHalf } = layout;
  const solids: Brush[] = [];
  const cuts: Brush[] = [];
  const warnings: string[] = [];

  // Cuna del motor.
  const cradle = cradleBox(profile, rearAxle);
  const shaft = profile.rearTyreDiameter / 2;
  const floor = cradle.motorBottom - CRADLE_FLOOR;
  const top = Math.max(shaft + 2, bottom + PLATE + 1);
  const outer = cradle.half + WALL;
  const tie = (cradle.from + cradle.to) / 2;
  if (cradle.to + WALL > frontAxle - 3) {
    throw new Error(
      'El motor no cabe entre los ejes. Revisa la posición de las ruedas y el largo del motor.',
    );
  }
  if (floor < 0.8) {
    warnings.push(
      `La cuna del motor queda a ${floor.toFixed(1)} mm de la pista y puede rozar: usa ruedas traseras mayores.`,
    );
  }
  if (outer > rearHalf + 0.01) {
    warnings.push('El motor es más ancho que el espacio entre las ruedas traseras.');
  }
  solids.push(box([-outer, floor, cradle.from - WALL], [outer, top, cradle.to + WALL]));
  cuts.push(
    box([-cradle.half, cradle.motorBottom, cradle.from], [cradle.half, top + 1, cradle.to]),
    // Suelo abierto: solo quedan los apoyos del borde.
    box(
      [-cradle.half + 2, floor - 1, cradle.from + 5],
      [cradle.half - 2, cradle.motorBottom + 1, cradle.to - 5],
    ),
    // Salidas del eje y de los terminales.
    box([-4.5, shaft - 4.5, cradle.from - WALL - 1], [4.5, top + 2, cradle.from + 1]),
    box([-7, shaft - 4.5, cradle.to - 1], [7, top + 2, cradle.to + WALL + 1]),
    // Paso de la brida: por debajo del motor y a ambos lados de la cuna.
    box(
      [-outer - 0.1, floor - 2, tie - TIE.width / 2],
      [outer + 0.1, cradle.motorBottom + 0.05, tie + TIE.width / 2],
    ),
    ...[-1, 1].map((side) =>
      box(
        [side * (outer - 0.05), bottom - 1, tie - TIE.width / 2 - 0.02],
        [side * (outer + TIE.thickness), bottom + PLATE + 1, tie + TIE.width / 2 + 0.02],
      ),
    ),
    // La corona puede ir a cualquiera de los dos lados del piñón.
    box(
      [-profile.crownSlotWidth, bottom - 3, crownEnd(profile, rearAxle)],
      // Llega hasta el motor: así no queda una lámina en la pared de la cuna.
      [profile.crownSlotWidth, bottom + PLATE + 3, cradle.from + 0.5],
    ),
  );

  // Soportes de los ejes.
  const reach = profile.axleHole / 2 + 2;
  for (const [axle, tyre, half] of [
    [frontAxle, profile.frontTyreDiameter, frontHalf],
    [rearAxle, profile.rearTyreDiameter, rearHalf],
  ]) {
    const height = tyre / 2;
    for (const side of [-1, 1]) {
      solids.push(
        box(
          [side * (half - 0.5), bottom + PLATE / 2, axle - reach],
          [side * (half - 3.5), height + reach, axle + reach],
        ),
      );
    }
    const hole = new CylinderGeometry(profile.axleHole / 2, profile.axleHole / 2, 200, 48);
    cuts.push(brush(hole.rotateZ(Math.PI / 2).translate(0, height, axle)));
  }

  // Alojamiento de la guía, por delante del eje delantero.
  const guide = guidePosition(layout);
  const seat = profile.guideSeatHeight;
  const radius = guideBossRadius(profile);
  const bossTop = Math.max(seat + profile.guidePostLength - 0.5, bottom + PLATE + 0.5);
  if (!layout.open && !isInside(layout, [0, guide], radius)) {
    warnings.push('La guía no cabe entre el eje delantero y el morro.');
  }
  solids.push(cylinder(radius, seat, bossTop, [0, guide]));
  cuts.push(cylinder(profile.guideHole / 2, seat - 5, bossTop + 5, [0, guide]));

  if (layout.magnet) {
    const { tray, pocket, to } = magnetBox(profile, cradle.to + WALL);
    // Acaba dentro de la placa, no a ras: dos caras coplanares dejan aristas sueltas.
    const rim = Math.max(
      bottom + PLATE - 0.3,
      tray.bottom + MAGNET.floor + profile.magnetThickness,
    );
    if (
      to > guide - guideReach(layout.guide, profile) - 1 ||
      (!layout.open && tray.half > Math.min(frontHalf, rearHalf))
    ) {
      warnings.push('El hueco del imán no cabe entre el motor y la guía.');
    } else {
      solids.push(box([-tray.half, tray.bottom, tray.from], [tray.half, rim, to]));
      cuts.push(
        box(
          [-pocket.half, tray.bottom + MAGNET.floor, pocket.from],
          [pocket.half, rim + 5, pocket.to],
        ),
      );
    }
  }

  return { solids, cuts, warnings };
}

/** Planta mínima de un chasis que no llena la carrocería: motor, ejes y guía. */
function openPlan(settings: ChassisSettings): Point2[][] {
  const { profile, frontAxle, rearAxle } = settings;
  const cradle = cradleBox(profile, rearAxle);
  const strip = (half: number, from: number, to: number): Point2[] => [
    [-half, from],
    [half, from],
    [half, to],
    [-half, to],
  ];
  const wide = cradle.half + WALL + TIE.thickness + 2;
  const tip = guidePosition(settings) + guideBossRadius(profile);
  return [
    strip(cradle.half + WALL + BODY_GAP, crownEnd(profile, rearAxle) - 3, cradle.from),
    strip(wide, cradle.from - WALL - 1, cradle.to + WALL + 1),
    strip(OPEN_FRONT + BODY_GAP, cradle.to, frontAxle + profile.axleHole / 2 + 2.5),
    strip(guideBossRadius(profile) + 1, frontAxle, tip + 1),
  ];
}

/** Lo que ocupa la mecánica de un fórmula, prolongado hacia abajo para poder montarla. */
function carveFor(layout: Layout): Brush[] {
  const { profile, bottom, outline, frontAxle, rearAxle, frontHalf, rearHalf } = layout;
  const gap = CARVE_GAP;
  const cradle = cradleBox(profile, rearAxle);
  const outer = cradle.half + WALL + gap;
  const guide = guidePosition(layout);
  const seat = profile.guideSeatHeight;
  const boss = Math.max(seat + profile.guidePostLength, bottom + PLATE + 1) + gap;
  const reach = profile.axleHole / 2 + 2 + gap;
  const slot = profile.axleHole / 2 + gap;
  const crown = profile.crownDiameter / 2 + 0.6;
  const axles = [
    { at: frontAxle, height: profile.frontTyreDiameter / 2, half: frontHalf },
    { at: rearAxle, height: profile.rearTyreDiameter / 2, half: rearHalf },
  ];
  const plate = new ExtrudeGeometry(
    new Shape(offsetOutline(outline, gap).map(([x, z]) => new Vector2(x, -z))),
    { depth: bottom + PLATE + gap + 2, bevelEnabled: false },
  );
  // Cada fondo a una altura, para que no queden caras a ras.
  return [
    brush(plate.rotateX(-Math.PI / 2).translate(0, -2, 0)),
    box(
      [-outer, -2.1, cradle.from - WALL - gap],
      [outer, cradle.motorBottom + profile.motorHeight + 0.9, cradle.to + WALL + gap],
    ),
    box(
      [-profile.crownSlotWidth - gap, -2.2, rearAxle - crown],
      [profile.crownSlotWidth + gap, profile.rearTyreDiameter / 2 + crown, cradle.from],
    ),
    cylinder(guideBossRadius(profile) + gap, -2.3, boss, [0, guide]),
    cylinder(guideReach(layout.guide, profile) + gap, -2.4, seat + gap / 2, [0, guide]),
    ...axles.flatMap(({ at, height, half }, i) => [
      box([-half - gap, -2.5 - i / 10, at - reach], [half + gap, height + reach, at + reach]),
      box([-100, -2.7 - i / 10, at - slot], [100, height + slot, at + slot]),
    ]),
  ];
}

/** Avisa si no hay carrocería por encima de casi todo el motor. */
function motorWarning({ profile, rearAxle }: Layout, body: Skin): string[] {
  const { from, to, half, motorBottom } = cradleBox(profile, rearAxle);
  const top = motorBottom + profile.motorHeight;
  let open = 0;
  let total = 0;
  for (let i = 0; i <= 12; i++) {
    for (let k = -4; k <= 4; k++) {
      const point = new Vector3((k / 4) * half * 0.98, top, from + ((to - from) * i) / 12);
      total++;
      if (!body.raycast(point, new Vector3(0, 1, 0))) open++;
    }
  }
  return open / total < 0.06
    ? []
    : ['El motor asoma por la carrocería. Uno más pequeño podría quedar tapado.'];
}

/** Final trasero de la ranura de la corona. */
function crownEnd(profile: PartsProfile, rearAxle: number): number {
  return rearAxle - profile.crownDiameter / 2 - 1.35;
}

/** Cubeta abierta por arriba, delante del motor; el imán se pega dentro. */
function magnetBox(profile: PartsProfile, start: number) {
  const half = profile.magnetLength / 2 + 0.1;
  const from = start + 0.5;
  const to = from + profile.magnetWidth + 0.2;
  return {
    pocket: { half, from, to },
    tray: { half: half + MAGNET.wall, bottom: MAGNET.gap, from: start - 0.5 },
    to: to + MAGNET.wall,
  };
}

/** Apoyo de un tornillo: sólido que se une a la carrocería y centro de su agujero. */
interface Mount {
  readonly solid: Brush;
  readonly center: Point2;
  /** Altura libre para la rosca. */
  readonly height: number;
}

/**
 * Apoyos delante y detrás. Lo normal es una torreta centrada en cada extremo; si ahí
 * no cabe o hay una luna encima, dos tacos cortos pegados a los laterales.
 */
function createPosts(
  layout: Layout,
  inside: Skin,
  thickness: number,
  isFree: (point: Vec3) => boolean,
) {
  const { profile, bottom, frontAxle, rearAxle, outline } = layout;
  const cradle = cradleBox(profile, rearAxle);
  const ends = outline.map(([, z]) => z);
  const margin = POST_RADIUS + 1;
  const start = bottom + PLATE;

  const search = (
    from: number,
    to: number,
    mount: (z: number) => Mount[] | null,
  ): Mount[] | null => {
    const step = 0.5 * Math.sign(to - from);
    for (let z = from; (to - z) * step > 0; z += step) {
      const found = mount(z);
      if (found) return found;
    }
    return null;
  };
  const tower = (z: number) => centralTower(layout, inside, z, start, thickness, isFree);
  // En un fórmula no hay sitio detrás del eje: dos torretas a los lados del motor.
  const beside = (z: number) => {
    const least = cradle.half + WALL + TIE.thickness + margin;
    for (let x = least; x < least + 15; x += 0.5) {
      const pair = [-x, x].map((at) =>
        centralTower(layout, inside, z, start, thickness, isFree, at),
      );
      if (pair.every((mount) => mount !== null)) return pair.flat();
    }
    return null;
  };
  const blocks = (z: number) => {
    const pair = [-1, 1].map((side) =>
      sideBlock(layout, inside, z, side, start, thickness, isFree),
    );
    return pair.every((mount) => mount !== null) ? pair : null;
  };

  // En una rampa el tornillo no asentaría bien.
  const guideEnd =
    Math.max(guidePosition(layout) + guideBossRadius(profile), layout.nose?.end ?? 0) + margin;
  const rearStart = (layout.tail?.end ?? crownEnd(profile, rearAxle)) - margin;
  const [tail, nose] = [Math.min(...ends), Math.max(...ends)];
  const free = layout.magnet ? magnetBox(profile, cradle.to + WALL).to : cradle.to + WALL;
  const middle = [frontAxle - 3 - margin, free + margin] as const;
  const front =
    (layout.open
      ? search(...middle, (z) => rootedTower(layout, inside, z, start))
      : (search(guideEnd, nose, tower) ?? search(...middle, tower))) ??
    (layout.open ? null : (search(guideEnd, nose, blocks) ?? search(...middle, blocks)));
  const rear =
    (!layout.open && rearStart > tail
      ? (search(rearStart, tail, tower) ?? search(rearStart, tail, blocks))
      : null) ??
    (layout.open
      ? search(rearAxle + profile.rearTyreDiameter / 2 + 6, cradle.to + 10, beside)
      : null);

  const warnings: string[] = [];
  if (!front) warnings.push('No hay sitio para el tornillo delantero.');
  if (!rear) warnings.push('No hay sitio para el tornillo trasero.');
  const mounts = [...(front ?? []), ...(rear ?? [])];
  const pilot = (profile.screwDiameter - 0.4) / 2;
  return {
    warnings,
    centers: mounts.map(({ center }) => center),
    posts: mounts.map(({ solid, center, height }) =>
      subtract(
        solid,
        cylinder(
          pilot,
          start - 1,
          start + (layout.open ? PILOT : Math.min(PILOT, height - 1)),
          center,
        ),
      ),
    ),
    holes: mounts.map(({ center }) =>
      cylinder(profile.screwDiameter / 2 + 0.2, bottom - 5, start + 5, center),
    ),
  };
}

/** Torreta desde la placa hasta el techo. */
function centralTower(
  layout: Layout,
  inside: Skin,
  z: number,
  start: number,
  thickness: number,
  isFree: (point: Vec3) => boolean,
  at = 0,
): Mount[] | null {
  if (layout.open) {
    // A los lados tiene que quedar dentro de la carrocería, no bajo un alerón.
    const beside = inside.raycast(new Vector3(at, start + 2, z), new Vector3(Math.sign(at), 0, 0));
    if (at !== 0 && (!beside || Math.abs(beside.point.x) < Math.abs(at) + POST_RADIUS)) return null;
  } else if (!isInside(layout, [at, z], POST_RADIUS + 1)) {
    return null;
  }
  const roof: number[] = [];
  for (const [x, pz] of postPoints(at, z)) {
    const hit = inside.raycast(new Vector3(x, start + 0.01, pz), new Vector3(0, 1, 0));
    if (!hit || hit.point.y < start + 4 || !isFree(hit.point)) {
      return null;
    }
    roof.push(hit.point.y);
  }
  // La punta sigue la forma del techo y entra media pared para fundirse con él.
  const solid = conformingPost(
    [at, z],
    start,
    roof.map((y) => y + thickness / 2),
  );
  return [{ solid, center: [at, z], height: Math.min(...roof) - start }];
}

/**
 * Torreta de un fórmula: atraviesa los bajos del morro y queda anclada a ellos, sin
 * asomar por arriba.
 */
function rootedTower(layout: Layout, body: Skin, z: number, start: number): Mount[] | null {
  const top = start + ROOTED;
  let anchored = 0;
  const points = postPoints(0, z);
  for (const [x, pz] of points) {
    const roof = body.raycast(new Vector3(x, 200, pz), new Vector3(0, -1, 0));
    if (!roof || roof.point.y < top + 1) {
      return null;
    }
    const root = body.raycast(new Vector3(x, start + 0.3, pz), new Vector3(0, 1, 0));
    if (root && root.point.y < top - 1.5) anchored++;
  }
  if (anchored < points.length * 0.7) {
    return null;
  }
  // Un poco descentrada: en modelos simétricos coincidiría con los vértices del plano medio.
  const solid = cylinder(POST_RADIUS, start, top, [0.017, z + 0.013]);
  return [{ solid, center: [0, z], height: ROOTED }];
}

/** Taco pegado al lateral de la carrocería, justo encima de la placa. */
function sideBlock(
  layout: Layout,
  inside: Skin,
  z: number,
  side: number,
  start: number,
  thickness: number,
  isFree: (point: Vec3) => boolean,
): Mount | null {
  const half = POST_RADIUS + 0.5;
  const [rows, columns] = [8, 6];
  const heights = Array.from({ length: rows + 1 }, (_, i) => start + (i / rows) * BLOCK_HEIGHT);
  const depths = Array.from({ length: columns + 1 }, (_, i) => z - half + (i / columns) * 2 * half);

  // Distancia del plano central a la pared en cada punto de la cara de apoyo.
  const wall: number[][] = [];
  for (const y of heights) {
    const row: number[] = [];
    for (const pz of depths) {
      const hit = inside.raycast(new Vector3(0, y + 0.01, pz), new Vector3(side, 0, 0));
      if (!hit || !isFree(hit.point)) {
        return null;
      }
      row.push(Math.abs(hit.point.x));
    }
    wall.push(row);
  }
  const near = Math.min(...wall.flat());
  const center: Point2 = [side * (near - POST_RADIUS), z];
  const inner = near - 2 * POST_RADIUS - 0.5;
  // Una pared muy tumbada no da un apoyo firme.
  if (inner < 2 || Math.max(...wall.flat()) - near > 8 || !isInside(layout, center, 2.5)) {
    return null;
  }

  const positions: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) =>
    side > 0
      ? positions.push(...a, ...b, ...c, ...a, ...c, ...d)
      : positions.push(...a, ...c, ...b, ...a, ...d, ...c);
  const face = (i: number, k: number) => [
    side * (wall[i][k] + thickness / 2),
    heights[i],
    depths[k],
  ];
  const back = (i: number, k: number) => [side * inner, heights[i], depths[k]];
  for (let i = 0; i < rows; i++) {
    for (let k = 0; k < columns; k++) {
      quad(face(i, k), face(i + 1, k), face(i + 1, k + 1), face(i, k + 1));
      quad(back(i, k), back(i, k + 1), back(i + 1, k + 1), back(i + 1, k));
    }
    quad(back(i, 0), back(i + 1, 0), face(i + 1, 0), face(i, 0));
    quad(back(i, columns), face(i, columns), face(i + 1, columns), back(i + 1, columns));
  }
  for (let k = 0; k < columns; k++) {
    quad(back(0, k), face(0, k), face(0, k + 1), back(0, k + 1));
    quad(back(rows, k), back(rows, k + 1), face(rows, k + 1), face(rows, k));
  }
  return { solid: soupBrush(new Float32Array(positions)), center, height: BLOCK_HEIGHT };
}

/** Centro y circunferencia de una torreta. */
function postPoints(x: number, z: number): Point2[] {
  const ring = Array.from({ length: POST_SEGMENTS }, (_, i): Point2 => {
    const angle = (i / POST_SEGMENTS) * 2 * Math.PI;
    return [x + POST_RADIUS * Math.sin(angle), z + POST_RADIUS * Math.cos(angle)];
  });
  return [[x, z], ...ring];
}

function conformingPost([x, z]: Point2, from: number, tops: readonly number[]): Brush {
  const points = postPoints(x, z);
  const low = (i: number) => [points[i][0], from, points[i][1]];
  const high = (i: number) => [points[i][0], tops[i], points[i][1]];
  const positions: number[] = [];
  for (let a = 1; a <= POST_SEGMENTS; a++) {
    const b = (a % POST_SEGMENTS) + 1;
    positions.push(...high(0), ...high(a), ...high(b));
    positions.push(...low(0), ...low(b), ...low(a));
    positions.push(...low(a), ...low(b), ...high(b), ...low(a), ...high(b), ...high(a));
  }
  return soupBrush(new Float32Array(positions));
}

function isInside({ outline }: Layout, [x, z]: Point2, radius: number): boolean {
  return [
    [0, 0],
    [radius, 0],
    [-radius, 0],
    [0, radius],
    [0, -radius],
  ].every(([dx, dz]) => containsPoint(outline, [x + dx, z + dz]));
}

/** Placa del chasis, agrandada `margin` mm por todos los lados. */
function createPlate({ outline, bottom }: Layout, margin = 0): Brush {
  const edge = margin === 0 ? outline : offsetOutline(outline, margin);
  // Se dibuja con -Z para que, al tumbar la extrusión, quede en su sitio.
  const shape = new Shape(edge.map(([x, z]) => new Vector2(x, -z)));
  const plate = new ExtrudeGeometry(shape, { depth: PLATE + 2 * margin, bevelEnabled: false });
  return brush(plate.rotateX(-Math.PI / 2).translate(0, bottom - margin, 0));
}

/** Caja entre dos esquinas opuestas cualesquiera. */
function box(a: readonly number[], b: readonly number[]): Brush {
  const [w, h, d] = a.map((value, i) => Math.abs(b[i] - value));
  const [x, y, z] = a.map((value, i) => (value + b[i]) / 2);
  return brush(new BoxGeometry(w, h, d).translate(x, y, z));
}

/** Cilindro vertical. */
function cylinder(radius: number, from: number, to: number, [x, z]: Point2): Brush {
  return brush(
    new CylinderGeometry(radius, radius, to - from, 48).translate(x, (from + to) / 2, z),
  );
}
