import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  Box3,
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Shape,
  Vector2,
  Vector3,
} from 'three';
import { type Brush, brush, intersect, soupBrush, subtract, union } from './brushes';
import type {
  CsgRequest,
  CsgResult,
  CutTool,
  CylinderTool,
  HollowSettings,
  InteriorResult,
  PreparedModel,
  ShellResult,
} from '../models/csg.model';
import type { PieceFit, SkinRegion } from '../models/piece.model';
import { buildCavity } from './cavity';
import { buildChassis } from './chassis';
import { buildFormulaDriver, buildInterior } from './interior';
import { bridgeParts } from './join-parts';
import { rebuildBody } from './rebuild';
import type { Vec3 } from '../models/car.model';
import { dropWheelDebris, keepLargestPart } from './loose-parts';
import { geometryFromPositions, openEdges, toTriangleSoup } from './mesh.utils';
import { offsetOutline } from './outline';
import { sealMesh } from './seal';
import { Skin, frameMatrix, isUnderRegion } from './skin';

/** Parte de las paredes interiores que tiene que quedar tras el corte. */
const MIN_LINING = 0.85;
const RADIAL_SEGMENTS = 96;
/** Alojamiento del LED: pared del tubo y profundidad. */
const LED = { wall: 0.8, depth: 3 };
/** Aristas abiertas que cualquier laminador repara solo. */
const MAX_SEAMS = 8;
// Con caras de solo dos triángulos, el recorte contra miles de aristas pierde precisión.
const BOX_SEGMENTS = 16;

/** Cilindro centrado en el origen, tumbado y perpendicular al largo del coche. */
export function createCylinder(
  tool: Pick<CylinderTool, 'diameter' | 'length' | 'carAxis' | 'mount' | 'wheelWidth' | 'inner'>,
): BufferGeometry {
  const radius = tool.diameter / 2;
  const roll = (length: number, at: number) =>
    new CylinderGeometry(radius, radius, length, RADIAL_SEGMENTS).translate(0, at, 0);
  // Las ruedas se quitan una a una: en medio están el morro o el capó.
  const isSplit = tool.mount === 'open' || (tool.mount === 'arch' && (tool.inner ?? 0) > 1);
  const wanted = tool.mount === 'open' ? tool.wheelWidth : tool.length / 2 - (tool.inner ?? 0);
  const width = Math.max(0.1, Math.min(wanted, tool.length / 2 - 0.1));
  const at = (tool.length - width) / 2;
  const geometry = isSplit
    ? mergeGeometries([roll(width, at), roll(width, -at)])
    : roll(tool.length, 0);
  if (tool.carAxis === 'x') {
    geometry.rotateX(Math.PI / 2);
  } else {
    geometry.rotateZ(Math.PI / 2);
  }
  return geometry;
}

function toolBrush(tool: CutTool): Brush {
  const geometry =
    tool.kind === 'cylinder'
      ? createCylinder(tool)
      : new BoxGeometry(tool.size.x, tool.size.y, tool.size.z, BOX_SEGMENTS, 1, BOX_SEGMENTS);
  geometry.translate(tool.center.x, tool.center.y, tool.center.z);
  return brush(geometry);
}

/** Resta las herramientas a la carrocería. */
export function subtractTools(
  body: Float32Array<ArrayBuffer>,
  tools: readonly CutTool[],
): Float32Array<ArrayBuffer> {
  return tools.length === 0 ? body : subtractBrushes(soupBrush(body), tools.map(toolBrush));
}

/** Une antes los cortadores para hacer una sola operación sobre la malla pesada. */
function subtractBrushes(body: Brush, [first, ...rest]: readonly Brush[]) {
  return toTriangleSoup(subtract(body, union(first, ...rest)).geometry);
}

/** Genera el modelo completo de una vez. La aplicación reparte estos pasos entre workers. */
export function buildModel(request: CsgRequest): CsgResult {
  const prepared = prepareModel(request);
  const interior = prepared && buildCabin(request, prepared);
  const shell = buildShell(request, prepared);
  return {
    body: shell.body,
    pieces: prepared ? buildPieces(request, prepared, [...request.pieces.keys()]) : [],
    chassis: prepared?.chassis ?? null,
    interior,
    warnings: [...(prepared?.warnings ?? []), ...shell.warnings, ...(interior?.warnings ?? [])],
  };
}

/**
 * Primer paso: el interior de la carrocería y el chasis, de los que depende el resto.
 * Devuelve `null` si no hay que vaciar.
 */
export function prepareModel(request: CsgRequest): PreparedModel | null {
  const { body, tools, hollow, pieces, fit } = request;
  if (!hollow) {
    return null;
  }
  // La cavidad se calcula sobre el modelo original: con los pasos de rueda ya
  // abiertos no se distinguiría el interior del exterior.
  const arches = archesOf(tools);
  const cavity = buildCavity(body, hollow, arches);
  // Un fórmula puede ser macizo: no necesita sitio dentro.
  if (cavity.length === 0 && !request.chassis?.openWheels) {
    throw new Error('No queda hueco que vaciar: reduce el grosor de pared o la altura del corte.');
  }

  // Si algo del chasis no cabe, avisa sin esperar al resto.
  const depth = prismDepth(hollow, fit);
  const zones = pieces.map((piece) => ({
    ...piece,
    outline: offsetOutline(piece.outline, fit.flangeWidth + 0.5),
  }));
  const isFree = (point: Vec3) => !zones.some((zone) => isUnderRegion(zone, point, depth));
  const mechanics =
    request.chassis &&
    buildChassis(body, cavity, request.chassis, hollow.baseHeight, hollow.thickness, isFree);

  return {
    cavity,
    // Interior que queda libre tras la pestaña de las piezas.
    deeper:
      pieces.length > 0
        ? buildCavity(
            body,
            { ...hollow, thickness: hollow.thickness + fit.flangeThickness },
            arches,
          )
        : new Float32Array(),
    chassis: mechanics?.chassis ? sealMesh(mechanics.chassis) : null,
    posts: mechanics?.posts.map((post) => toTriangleSoup(post.geometry)) ?? [],
    keepOut: mechanics && toTriangleSoup(mechanics.keepOut.geometry),
    carve: mechanics?.carve.map((part) => toTriangleSoup(part.geometry)) ?? [],
    rebuilt: request.rebuild ? rebuildBody(body, hollow, arches) : null,
    warnings: mechanics?.warnings ?? [],
  };
}

/** Interior con piloto, si se ha pedido. */
export function buildCabin(request: CsgRequest, prepared: PreparedModel): InteriorResult | null {
  const cabin = placeCabin(request, prepared);
  return (
    cabin && {
      ...cabin,
      tray: sealMesh(cabin.tray),
      driver: cabin.driver && sealMesh(cabin.driver),
    }
  );
}

function placeCabin(
  { body, chassis, interior, led, pieces, fit, hollow }: CsgRequest,
  { cavity, posts, keepOut, rebuilt }: PreparedModel,
): InteriorResult | null {
  if (!interior) {
    return null;
  }
  if (interior.openWheels) {
    return buildFormulaDriver(
      rebuilt?.solid ?? body,
      interior,
      chassis ? [chassis.rearAxle, chassis.frontAxle] : [-40, 40],
      keepOut ? [keepOut] : [],
    );
  }
  const inside = new Skin(geometryFromPositions(cavity.slice()));
  const reach = -(hollow!.thickness + fit.flangeThickness);
  // La bandeja entra desde abajo: necesita el paso libre hasta arriba donde haya
  // pestañas o tubos de LED. Las lunas no cuentan, que quedan por encima.
  const obstacles = pieces.flatMap((piece, index) => {
    const matrix = frameMatrix(piece.frame);
    const points = offsetOutline(piece.outline, fit.flangeWidth).flatMap(([u, v]) =>
      [piece.low + reach, piece.high].map((w) => new Vector3(u, v, w).applyMatrix4(matrix)),
    );
    const center = points.reduce((sum, { y }) => sum + y, 0) / points.length;
    if (center > interior.trayTop + 1) {
      return [];
    }
    const tube = led?.pieces.includes(index) && ledTube(piece, fit, led.diameter, inside);
    const holder = tube
      ? toTriangleSoup(
          tube(led!.diameter / 2 + LED.wall, -fit.flangeThickness - LED.depth, 0).geometry,
        )
      : [];
    const solid = [...points.flatMap(({ x, y, z }) => [x, y, z]), ...holder];
    const raised = solid.map((value, i) => (i % 3 === 1 ? value + 40 : value));
    return [new Float32Array([...solid, ...raised])];
  });
  return buildInterior(cavity, interior, [...posts, ...obstacles]);
}

/** Carrocería cortada, vaciada y con los huecos de las piezas. La piel exterior no se altera. */
export function buildShell(
  { body, tools, hollow, pieces, fit }: CsgRequest,
  prepared: PreparedModel | null,
): ShellResult {
  const arches = archesOf(tools);
  const cutters = [
    ...tools.filter((tool) => !hollow || !isCovered(tool)).map(toolBrush),
    ...(prepared?.carve ?? []).map(soupBrush),
    // Los bordes rehechos no siguen exactamente la cavidad con la que se trazó la placa.
    ...(prepared?.rebuilt && prepared.keepOut ? [soupBrush(prepared.keepOut)] : []),
  ];
  if (!hollow || !prepared) {
    const cut = cutters.length > 0 ? subtractBrushes(soupBrush(body), cutters) : body;
    return { body: sealMesh(dropWheelDebris(cut, arches)), warnings: [] };
  }
  const depth = prismDepth(hollow, fit);
  const holes = pieces.map((piece) => brush(createPrism(piece, 0, depth)));
  const { rebuilt, carve } = prepared;
  const cutFrom = (positions: Float32Array<ArrayBuffer>) =>
    subtractBrushes(soupBrush(positions), [...cutters, ...holes]);
  const cut = cutFrom(rebuilt?.shell ?? body);
  let hollowed =
    rebuilt || prepared.cavity.length === 0
      ? cut
      : toTriangleSoup(subtract(soupBrush(cut), soupBrush(prepared.cavity)).geometry);
  const isCut = (point: Vec3) =>
    point.y < hollow.baseHeight + 0.5 ||
    arches.some(
      ({ center, carAxis, diameter }) =>
        Math.hypot(point[carAxis] - center[carAxis], point.y - center.y) < diameter / 2 + 0.5,
    ) ||
    pieces.some((piece) => isUnderRegion(piece, point, depth));
  if (!rebuilt && !keepsLining(hollowed, prepared.cavity, isCut)) {
    // Con volúmenes solapados el corte puede confundir dentro y fuera: se rehace la piel.
    hollowed = cutFrom(rebuildBody(body, hollow, arches).shell);
  }
  const clean = dropWheelDebris(hollowed, arches);
  const {
    body: shell,
    bridges,
    loose,
  } = carve.length > 0
    ? bridgeParts(clean, blockedBy(carve, arches))
    : { body: clean, bridges: [], loose: 0 };
  const additions = [...prepared.posts.map(soupBrush), ...bridges];
  return {
    body: sealMesh(
      additions.length > 0 ? toTriangleSoup(union(soupBrush(shell), ...additions).geometry) : shell,
    ),
    warnings:
      loose > 0 ? [`Quedan ${loose} trozos sueltos en la carrocería: tendrás que pegarlos.`] : [],
  };
}

/** Si las paredes interiores siguen en la carrocería, salvo lo que se llevan los cortes. */
function keepsLining(
  shell: Float32Array<ArrayBuffer>,
  cavity: Float32Array<ArrayBuffer>,
  isCut: (point: Vec3) => boolean,
): boolean {
  const key = (positions: Float32Array, i: number) =>
    `${positions[i]},${positions[i + 1]},${positions[i + 2]}`;
  const present = new Set<string>();
  for (let i = 0; i < shell.length; i += 3) present.add(key(shell, i));
  let expected = 0;
  let kept = 0;
  for (let i = 0; i < cavity.length; i += 9) {
    if (isCut({ x: cavity[i], y: cavity[i + 1], z: cavity[i + 2] })) continue;
    expected++;
    if (present.has(key(cavity, i))) kept++;
  }
  return kept >= expected * MIN_LINING;
}

/**
 * Piezas con los índices pedidos. Cada una es un tapón enrasado con la piel más una
 * pestaña que apoya en la cara interior de la carrocería: se mete desde dentro y se
 * pega por la pestaña.
 */
export function buildPieces(
  { body, tools, hollow, pieces, fit, led }: CsgRequest,
  { cavity, deeper, keepOut, carve, rebuilt }: PreparedModel,
  indices: readonly number[],
): Float32Array<ArrayBuffer>[] {
  const depth = prismDepth(hollow!, fit);
  const solid = soupBrush(rebuilt?.solid ?? body);
  const inside = soupBrush(cavity);
  const cutters = [
    ...tools.filter((tool) => !isCovered(tool)).map(toolBrush),
    ...carve.map(soupBrush),
    ...(keepOut ? [soupBrush(keepOut)] : []),
  ];
  let skin: Skin | null = null;
  const interior = () => (skin ??= new Skin(geometryFromPositions(cavity.slice())));
  const beyond = deeper.length > 0 ? [soupBrush(deeper)] : [];
  return indices.map((index) => {
    const piece = pieces[index];
    const plug = brush(createPrism(piece, -fit.clearance, depth));
    const wide = brush(createPrism(piece, fit.flangeWidth, depth));
    // Las pestañas de piezas vecinas no pueden ocupar el mismo sitio: la primera manda.
    const taken = pieces
      .slice(0, index)
      .map((other) => brush(createPrism(other, fit.flangeWidth + fit.clearance, depth)))
      .filter((other) => overlaps(other, wide));
    const flange = subtract(intersect(wide, inside), ...taken);
    const filled = intersect(union(plug, flange), solid);
    const limits = cutters.filter((cutter) => overlaps(cutter, filled));
    const tube = led?.pieces.includes(index) && ledTube(piece, fit, led.diameter, interior());
    if (!tube) {
      return sealMesh(
        keepLargestPart(toTriangleSoup(subtract(filled, ...limits, ...beyond).geometry)),
      );
    }
    // Donde va el LED la pestaña no se recorta por detrás: así sale el tubo de una pieza.
    // El fondo entra un poco en el tapón: queda una pared fina que deja pasar la luz.
    const back = -fit.flangeThickness - LED.depth;
    const end = tube(20, back - depth, back);
    const attempt = (shift: number) => {
      const holder = tube(led!.diameter / 2 + LED.wall + shift, back, hollow!.thickness);
      const bore = tube(led!.diameter / 2 + shift, back - 1, 0.3 + shift);
      const rests = beyond.map((rest) => subtract(rest, holder));
      const positions = toTriangleSoup(subtract(filled, ...limits, end, ...rests, bore).geometry);
      return keepLargestPart(positions);
    };
    // Según cómo caigan los triángulos, el recorte puede dejar una costura abierta.
    let best = attempt(0);
    let seams = openEdges(best);
    for (const shift of [0.03, -0.03]) {
      if (seams <= MAX_SEAMS) break;
      const next = attempt(shift);
      const count = openEdges(next);
      if (count < seams) [best, seams] = [next, count];
    }
    return sealMesh(best);
  });
}

type Tube = (radius: number, from: number, to: number) => Brush;

/**
 * Tubos centrados tras una pieza, con alturas medidas desde la cara interior de la
 * carrocería, o `null` si la pieza es demasiado pequeña para llevar un LED.
 */
function ledTube(piece: SkinRegion, fit: PieceFit, diameter: number, inside: Skin): Tube | null {
  const { frame, outline, high } = piece;
  const [across, along] = [0, 1].map((k) => {
    const values = outline.map((point) => point[k]);
    const [min, max] = [Math.min(...values), Math.max(...values)];
    return { center: (min + max) / 2, size: max - min };
  });
  // El tubo tiene que caber entero en la pestaña.
  if (Math.min(across.size, along.size) + 2 * fit.flangeWidth < diameter + 2 * LED.wall) {
    return null;
  }
  const [u, v] = [across.center, along.center];
  const matrix = frameMatrix(frame);
  const wall = inside.raycast(
    new Vector3(u, v, high + 1).applyMatrix4(matrix),
    new Vector3().copy(frame.n).negate(),
  );
  if (!wall) {
    return null;
  }
  const level = new Vector3().copy(wall.point).applyMatrix4(matrix.clone().invert()).z;
  return (radius, from, to) =>
    brush(
      new CylinderGeometry(radius, radius, to - from, 40)
        .rotateX(Math.PI / 2)
        .translate(u, v, level + (from + to) / 2)
        .applyMatrix4(matrix),
    );
}

/** Zonas de la mecánica y de las ruedas descubiertas, donde no puede quedar carrocería. */
function blockedBy(
  carve: readonly Float32Array<ArrayBuffer>[],
  arches: readonly CylinderTool[],
): (point: Vec3) => boolean {
  const boxes = carve.map((part) => {
    const { boundingBox } = brush(geometryFromPositions(part)).geometry;
    return (boundingBox ?? new Box3().setFromArray(part)).clone().expandByScalar(1);
  });
  return (point) =>
    boxes.some((box) => box.containsPoint(new Vector3().copy(point))) ||
    arches.some(({ center, carAxis, diameter, length, wheelWidth }) => {
      const across = Math.abs(carAxis === 'x' ? point.z - center.z : point.x - center.x);
      const reach = Math.hypot(point[carAxis] - center[carAxis], point.y - center.y);
      return reach < diameter / 2 + 1 && across > length / 2 - wheelWidth - 1;
    });
}

/** Las ruedas carenadas van dentro del vaciado: la piel no se corta. */
const isCovered = (tool: CutTool) => tool.kind === 'cylinder' && tool.mount === 'covered';

const archesOf = (tools: readonly CutTool[]) => tools.filter((tool) => tool.kind === 'cylinder');

/** Profundidad con la que los prismas atraviesan la pared y la pestaña. */
const prismDepth = (hollow: HollowSettings, fit: PieceFit) =>
  3 * (hollow.thickness + fit.flangeThickness);

function overlaps(a: Brush, b: Brush): boolean {
  a.geometry.computeBoundingBox();
  b.geometry.computeBoundingBox();
  return a.geometry.boundingBox!.intersectsBox(b.geometry.boundingBox!);
}

/** Prisma que atraviesa la pared en la zona indicada, con el contorno desplazado `offset` mm. */
function createPrism(region: SkinRegion, offset: number, depth: number): BufferGeometry {
  const outline = offset === 0 ? region.outline : offsetOutline(region.outline, offset);
  if (outline.length < 3) {
    throw new Error('Una de las piezas señaladas es demasiado pequeña para separarla.');
  }
  const from = region.low - depth;
  const geometry = new ExtrudeGeometry(new Shape(outline.map(([x, y]) => new Vector2(x, y))), {
    depth: region.high + 0.5 - from,
    bevelEnabled: false,
  });
  geometry.translate(0, 0, from).applyMatrix4(frameMatrix(region.frame));
  return geometryFromPositions(toTriangleSoup(geometry));
}
