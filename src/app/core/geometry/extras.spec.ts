import { BoxGeometry } from 'three';
import { type ChassisSettings, SCALEXTRIC_PROFILE } from '../models/chassis.model';
import { GUIDE_STYLES } from '../models/extras.model';
import { intersect, soupBrush } from './brushes';
import { buildChassis } from './chassis';
import { buildGuide, placeGuide } from './guide';
import { buildInterior } from './interior';
import { toTriangleSoup } from './mesh.utils';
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
  } as const;

  it('cabe en la cavidad, con el piloto a la izquierda y bajo el techo', () => {
    const cavity = box(100, 34, 54, 21);
    const { tray, driver, warnings } = buildInterior(cavity, settings, []);
    expect(warnings).toEqual([]);
    expect(openEdges(tray)).toBe(0);
    expect(openEdges(driver!)).toBe(0);
    expect(overlap(tray, cavity)).toBeCloseTo(volume(tray), 0);
    expect(overlap(driver!, cavity)).toBeCloseTo(volume(driver!), 0);
    expect(Math.abs(overlap(driver!, tray))).toBeLessThan(0.05);
    // Con el morro en +X, la izquierda es -Z.
    expect(Math.max(...driver!.filter((_, i) => i % 3 === 2))).toBeLessThan(0);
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
