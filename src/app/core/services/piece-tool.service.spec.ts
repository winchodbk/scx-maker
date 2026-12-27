import { TestBed } from '@angular/core/testing';
import { BoxGeometry, type BufferGeometry, ExtrudeGeometry, Shape } from 'three';
import { geometryFromPositions, toTriangleSoup } from '../geometry/mesh.utils';
import { PieceToolService } from './piece-tool.service';
import { StateService } from './state.service';

function car(): BufferGeometry {
  const cabin = new Shape().moveTo(-45, 22).lineTo(25, 22).lineTo(5, 40).lineTo(-28, 40);
  const parts = [
    new BoxGeometry(140, 20, 60).translate(0, 12, 0),
    new ExtrudeGeometry(cabin, { depth: 50, bevelEnabled: false }).translate(0, 0, -25),
  ];
  return geometryFromPositions(
    Float32Array.from(parts.flatMap((part) => Array.from(toTriangleSoup(part)))),
  );
}

describe('búsqueda de lunas y luces', () => {
  it('solo se hace al pedirla y no repite lo ya marcado', () => {
    const state = TestBed.inject(StateService);
    const tool = TestBed.inject(PieceToolService);
    state.loadCar('coche.stl', car());
    expect(state.pieces()).toEqual([]);
    expect(tool.found()).toBeNull();

    tool.findAll();
    const count = state.pieces().length;
    expect(count).toBeGreaterThan(1);
    expect(tool.found()).toBe(count);

    tool.findAll();
    expect(state.pieces()).toHaveLength(count);
    expect(tool.found()).toBe(0);

    state.removePiece(state.pieces()[0].id);
    tool.findAll();
    expect(state.pieces()).toHaveLength(count);

    state.loadCar('otro.stl', car());
    expect(tool.found()).toBeNull();
  });
});
