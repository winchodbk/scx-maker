import { BoxGeometry } from 'three';
import { type ChassisSettings, SCALEXTRIC_PROFILE } from '../models/chassis.model';
import { FIGURES, GUIDE_STYLES } from '../models/extras.model';
import { intersect, soupBrush, subtract } from './brushes';
import { buildChassis } from './chassis';
import { buildFigure } from './driver';
import { buildGuide, placeGuide } from './guide';
import { buildFormulaDriver, buildInterior } from './interior';
import { connectedParts } from './loose-parts';
import { toTriangleSoup } from './mesh.utils';
import { badEdges, sealMesh } from './seal';
import { openEdges, volume } from './spec-helpers';

const CHASSIS: ChassisSettings = {
  profile: SCALEXTRIC_PROFILE,
  carAxis: 'x',
  forward: 1,
  frontAxle: 42,
  rearAxle: -36,
  frontTrack: 57,
  rearTrack: 57,
  openWheels: false,
  frontArchRadius: 11.5,
  rearArchRadius: 11.5,
  magnet: false,
  guide: 'standard',
};

const overlap = (a: Float32Array<ArrayBuffer>, b: Float32Array<ArrayBuffer>): number =>
  volume(toTriangleSoup(intersect(soupBrush(a), soupBrush(b)).geometry));

const box = (x: number, y: number, z: number, height: number) =>
  toTriangleSoup(new BoxGeometry(x, y, z).translate(0, height, 0));

describe('guía', () => {
  const chassis = buildChassis(
    box(140, 34, 60, 21),
    box(136, 34, 56, 19),
    CHASSIS,
    4,
    1.2,
    () => true,
  ).chassis;

  it.each(GUIDE_STYLES.map(({ value }) => value))('%s es estanca y encaja', (style) => {
    const guide = placeGuide(style, CHASSIS);
    expect(openEdges(buildGuide(style, SCALEXTRIC_PROFILE))).toBe(0);
    expect(volume(guide)).toBeGreaterThan(200);
    expect(Math.abs(overlap(guide, chassis))).toBeLessThan(0.05);
  });
});

describe('interior', () => {
  const settings = {
    carAxis: 'x',
    forward: 1,
    trayTop: 22,
    motorTop: 17.7,
    scale: 1,
    driverSide: 'left',
    openWheels: false,
    figure: 'rally',
  } as const;

  it('cabe en la cavidad, con el piloto a la izquierda y bajo el techo', () => {
    const cavity = box(100, 34, 54, 21);
    const { tray, driver, warnings } = buildInterior(cavity, settings, []);
    expect(warnings).toEqual([]);
    expect(badEdges(sealMesh(tray))).toBe(0);
    expect(badEdges(sealMesh(driver!))).toBe(0);
    expect(overlap(tray, cavity)).toBeCloseTo(volume(tray), 0);
    expect(overlap(driver!, cavity)).toBeCloseTo(volume(driver!), 0);
    expect(Math.abs(overlap(driver!, tray))).toBeLessThan(0.05);
    // Con el morro en +X, la izquierda es -Z.
    expect(Math.max(...driver!.filter((_, i) => i % 3 === 2))).toBeLessThan(0);
  });

  it('sienta al piloto pegado al parabrisas y deja el salpicadero bajo su inclinación', () => {
    // Cabina de 100 mm con el parabrisas a 45° en el morro (+X).
    const wedge = soupBrush(
      toTriangleSoup(
        new BoxGeometry(60, 60, 80).rotateZ(Math.PI / 4).translate(50 + 42.43, 38, 0.3),
      ),
    );
    const cavity = toTriangleSoup(subtract(soupBrush(box(100, 40, 54, 24)), wedge).geometry);
    const { tray, driver } = buildInterior(cavity, settings, []);
    const along = Array.from(driver!.filter((_, i) => i % 3 === 0));
    expect(Math.max(...along)).toBeGreaterThan(30);
    expect(overlap(tray, cavity)).toBeCloseTo(volume(tray), 0);
    expect(overlap(driver!, cavity)).toBeCloseTo(volume(driver!), 0);
  });

  it('avisa si choca con el motor', () => {
    const { tray, warnings } = buildInterior(
      box(100, 34, 54, 21),
      { ...settings, trayTop: 18 },
      [],
    );
    expect(tray).toHaveLength(0);
    expect(warnings).toHaveLength(1);
  });
});

describe('figuras', () => {
  /** Superficie (mm²) que mira hacia abajo con menos de 40° y no apoya en la cama. */
  const overhang = (p: Float32Array): number => {
    let total = 0;
    for (let i = 0; i < p.length; i += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = p.subarray(i, i + 9);
      const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
      const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const length = Math.hypot(nx, ny, nz);
      if (length > 0 && ny / length < -0.77 && ay + by + cy > 0.3) total += length / 2;
    }
    return total;
  };
  const kinds = [...FIGURES.map(({ value }) => value).filter((k) => k !== 'rallyPair'), 'codriver'];

  it.each(kinds as Parameters<typeof buildFigure>[0][])(
    '%s se imprime de una pieza, sin reparar y sin soportes',
    (kind) => {
      const figure = sealMesh(toTriangleSoup(buildFigure(kind).geometry));
      expect(badEdges(figure)).toBe(0);
      expect(new Set(connectedParts(figure)).size).toBe(1);
      expect(Math.min(...figure.filter((_, i) => i % 3 === 1))).toBeCloseTo(0.02, 3);
      expect(overhang(figure)).toBeLessThan(20);
    },
  );

  it('sienta al piloto en el habitáculo abierto de un fórmula', () => {
    const tub = toTriangleSoup(
      subtract(soupBrush(box(120, 18, 24, 12)), soupBrush(box(30, 20, 13.4, 19))).geometry,
    );
    const { driver, warnings } = buildFormulaDriver(
      tub,
      {
        carAxis: 'x',
        forward: 1,
        trayTop: 0,
        motorTop: 17.7,
        scale: 1,
        driverSide: 'left',
        openWheels: true,
        figure: 'formula',
      },
      [-40, 40],
      [],
    );
    expect(warnings).toEqual([]);
    const along = driver!.filter((_, i) => i % 3 === 0);
    expect(Math.min(...along)).toBeGreaterThan(-15.1);
    expect(Math.max(...along)).toBeLessThan(15.1);
    expect(Math.abs(overlap(driver!, tub))).toBeLessThan(0.05);
  });
});
