import { TestBed } from '@angular/core/testing';
import { BoxGeometry } from 'three';
import { zipSync } from 'three/addons/libs/fflate.module.js';
import { ProjectService } from './project.service';
import { StateService } from './state.service';

const stl = (byte: number) => new Uint8Array(300).fill(byte).buffer;
const opened = (byte: number) => ({ name: 'coche.stl', stl: stl(byte), settings: null });

describe('ProjectService', () => {
  let state: StateService;
  let project: ProjectService;

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    TestBed.configureTestingModule({});
    project = TestBed.inject(ProjectService);
    state = TestBed.inject(StateService);
    state.loadCar('coche.stl', new BoxGeometry(140, 35, 60).translate(0, 17.5, 0));
  });
  afterEach(() => vi.useRealTimers());

  const settle = () => {
    TestBed.tick();
    vi.advanceTimersByTime(1000);
  };

  it('recuerda los ajustes de cada modelo y no los mezcla', () => {
    project.track(opened(1));
    state.updateExtras({ guide: 'deep', magnet: true });
    settle();
    expect(project.recall(opened(1))?.extras.guide).toBe('deep');
    expect(project.recall(opened(2))).toBeNull();
  });

  it('un proyecto guardado se vuelve a abrir igual', async () => {
    vi.useRealTimers();
    project.track(opened(3));
    state.rotate('y');
    state.updateExtras({ driverSide: 'right' });
    const settings = JSON.parse(JSON.stringify(state.settings()));
    const { blob, name } = project.pack()!;
    expect(name).toBe('coche.scx');
    const again = await project.open(new File([blob], name));
    expect(new Uint8Array(again.stl)).toEqual(new Uint8Array(stl(3)));
    expect(again.settings).toEqual(settings);

    const size = state.dimensions();
    state.loadCar('coche.stl', new BoxGeometry(140, 35, 60).translate(0, 17.5, 0));
    state.restore(again.settings!);
    expect(JSON.parse(JSON.stringify(state.settings()))).toEqual(settings);
    expect(state.dimensions()).toEqual(size);
  });

  it('rechaza los archivos demasiado grandes sin leerlos', async () => {
    const file = new File([], 'enorme.stl');
    Object.defineProperty(file, 'size', { value: 150e6 });
    const read = vi.spyOn(file, 'arrayBuffer');
    await expect(project.open(file)).rejects.toThrow('150 MB y el máximo es 100 MB');
    expect(read).not.toHaveBeenCalled();
  });

  it('rechaza un proyecto pequeño que esconde un modelo enorme', async () => {
    vi.useRealTimers();
    const bomb = zipSync({ 'modelo.stl': new Uint8Array(101e6) }, { level: 1 });
    const file = new File([bomb as Uint8Array<ArrayBuffer>], 'bomba.scx');
    await expect(project.open(file)).rejects.toThrow('101 MB y el máximo');
  }, 20_000);

  it('rechaza un proyecto dañado y olvida los coches más antiguos', async () => {
    for (let i = 0; i < 14; i++) {
      project.track(opened(i));
      settle();
    }
    expect(project.recall(opened(0))).toBeNull();
    expect(project.recall(opened(13))).not.toBeNull();
    vi.useRealTimers();
    await expect(project.open(new File(['nada'], 'roto.scx'))).rejects.toThrow('dañado');
  });
});
