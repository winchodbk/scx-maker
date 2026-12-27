import { TestBed } from '@angular/core/testing';
import { BoxGeometry } from 'three';
import { StateService } from './state.service';

describe('StateService', () => {
  let state: StateService;

  beforeEach(() => {
    state = TestBed.inject(StateService);
    // 200 de largo en Z, descentrado respecto al origen: al cargarlo pasa a X.
    state.loadCar('coche.stl', new BoxGeometry(80, 60, 200).translate(500, -30, 7));
  });

  it('detecta el eje largo y escala con exactitud', () => {
    expect(state.lengthAxis()).toBe('x');
    expect(state.carLength()).toBeCloseTo(4500 / 32, 6);
    state.updateScale({ realLengthMm: 4320, denominator: 24 });
    expect(state.dimensions()!.x).toBeCloseTo(180, 6);
    expect(state.dimensions()!.z).toBeCloseTo(72, 6);
  });

  it('sin longitud real conserva las unidades del STL', () => {
    state.updateScale({ realLengthMm: null });
    expect(state.dimensions()).toEqual({ x: 200, y: 60, z: 80 });
  });

  it('los pasos de rueda acompañan al cambio de escala', () => {
    const before = state.wheels();
    state.updateScale({ denominator: 16 });
    expect(state.wheels().front.position).toBeCloseTo(before.front.position * 2, 6);
    expect(state.wheels().rear.diameter).toBeCloseTo(before.rear.diameter * 2, 6);
  });

  it('centra el modelo y lo apoya en el suelo', () => {
    const { min, max } = state.source()!.geometry.boundingBox!;
    expect([min.y, min.x + max.x, min.z + max.z]).toEqual([0, 0, 0]);
    state.moveCar({ x: 3, y: 4, z: 5 });
    state.placeOnFloor();
    expect(state.carPosition()).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('cada eje tiene sus propias medidas', () => {
    state.updateAxle('front', { position: 40 });
    state.updateAxle('rear', { position: -30 });
    state.updateAxle('front', { diameter: 20, height: 10 });
    state.updateAxle('rear', { diameter: 23, width: 70, height: 11.5 });
    const [front, rear] = state.axleTools();
    expect(front).toMatchObject({ diameter: 20, center: { x: 40, y: 10 } });
    expect(rear).toMatchObject({ diameter: 23, length: 70, center: { x: -30, y: 11.5 } });

    expect(state.wheelbase()).toBe(70);

    state.updateAxle('rear', { position: -35 });
    expect(state.axleTools()[0]).toEqual(front); // mover un eje no toca el otro
    expect(state.wheelbase()).toBe(75);
  });

  it('al pasar a ruedas descubiertas se reconstruye la carrocería', () => {
    state.setMount('front', 'covered');
    expect(state.wheels().front.width).toBeCloseTo(state.wheels().front.track + 1.6, 6);
    state.setMount('front', 'open');
    expect([state.openWheels(), state.shell().rebuild]).toEqual([false, false]);
    state.setMount('rear', 'open');
    expect([state.openWheels(), state.shell().rebuild]).toEqual([true, true]);
    expect(state.axleTools()[0].length).toBe(state.wheels().front.track);
  });

  it('al intercambiar delante y detrás los huecos cambian de extremo sin moverse', () => {
    state.updateAxle('front', { position: 40 });
    state.updateAxle('rear', { position: -30 });
    state.updateAxle('rear', { diameter: 23 });
    state.flipFront();
    const [front, rear] = state.axleTools();
    expect(front.center.x).toBe(-30);
    expect(rear).toMatchObject({ diameter: 23, center: { x: 40 } });
  });

  it('al girar en planta cada eje sigue a su extremo del coche', () => {
    state.updateAxle('front', { position: 40 });
    state.updateAxle('rear', { position: -30 });
    const frontCenter = () => state.axleTools()[0].center;
    expect(frontCenter().x).toBe(40);
    state.rotate('y'); // +X pasa a -Z
    expect(state.carLength()).toBeCloseTo(4500 / 32, 6);
    expect(frontCenter().z).toBe(-40);
    state.rotate('y'); // -Z pasa a -X
    expect(frontCenter().x).toBe(-40);
  });

  it('la caja de la base queda justo bajo el plano y cubre todo el coche', () => {
    state.updateShell({ cutBase: true, baseHeight: 6 });
    state.moveCar({ x: 10, y: -4, z: 0 });
    const box = state.cutTools()[2];
    if (box.kind !== 'box') throw new Error('se esperaba una caja');
    expect(box.center.y + box.size.y / 2).toBeCloseTo(6, 6);
    expect(box.center.y - box.size.y / 2).toBeLessThan(-4);
    expect(box.center.x).toBe(10);
    expect(box.size.z).toBeGreaterThan(state.dimensions()!.z);
  });

  it('solo vacía si la base está cortada, y la escala no cambia el grosor', () => {
    state.updateShell({ cutBase: false, hollow: true, thickness: 1.5 });
    expect(state.hollow()).toBeNull();
    state.updateShell({ cutBase: true, baseHeight: 5 });
    state.updateScale({ denominator: 16 });
    expect(state.hollow()!.thickness).toBe(1.5);
    expect(state.hollow()!.baseHeight).toBeCloseTo(10, 6);
  });

  it('al intercambiar delante y detrás los faros pasan a ser pilotos', () => {
    const frame = {
      origin: { x: 0, y: 0, z: 0 },
      u: { x: 1, y: 0, z: 0 },
      v: { x: 0, y: 1, z: 0 },
    };
    const region = { frame: { ...frame, n: { x: 0, y: 0, z: 1 } }, outline: [], low: 0, high: 0 };
    state.addPieces('headlight', [{ ...region, path: [] }]);
    state.addPieces('glass', [{ ...region, path: [] }]);
    state.flipFront();
    expect(state.pieces().map(({ name }) => name)).toEqual(['Piloto 1', 'Luna 2']);
    state.setPieceKind(2, 'indicator');
    expect(state.pieces()[1].name).toBe('Intermitente 2');
  });

  it('cambiar un color no descarta el resultado', () => {
    state.setResult({ body: new BoxGeometry(), pieces: [], tyres: [], warnings: [] });
    state.setColor('chassis', '#112233');
    expect(state.colors().chassis).toBe('#112233');
    expect(state.result()).not.toBeNull();
  });

  it('descarta el resultado al cambiar un parámetro', () => {
    state.setResult({ body: new BoxGeometry(), pieces: [], tyres: [], warnings: [] });
    state.updateAxle('rear', { height: 9 });
    expect(state.result()).toBeNull();
  });
});
