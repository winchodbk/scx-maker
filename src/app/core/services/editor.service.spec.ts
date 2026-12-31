import { TestBed } from '@angular/core/testing';
import { BoxGeometry, Mesh } from 'three';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { EXAMPLES } from '../models/example.model';
import { EditorService } from './editor.service';
import { StateService } from './state.service';

describe('coches de ejemplo', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('se abren con su longitud real', async () => {
    const data = new STLExporter().parse(new Mesh(new BoxGeometry(140, 40, 60)), { binary: true });
    const get = vi.fn(async () => new Response(data));
    vi.stubGlobal('fetch', get);
    const state = TestBed.inject(StateService);
    await TestBed.inject(EditorService).loadExample(EXAMPLES[2]);
    expect(get).toHaveBeenCalledWith('ejemplos/formula.stl');
    expect(state.error()).toBeNull();
    expect(state.source()!.fileName).toBe('formula.stl');
    expect(state.scale().realLengthMm).toBe(4420);
  });

  it('avisan si no se pueden descargar', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    const state = TestBed.inject(StateService);
    await TestBed.inject(EditorService).loadExample(EXAMPLES[0]);
    expect(state.error()).toContain('ejemplo');
    expect(state.busy()).toBe('idle');
  });
});
