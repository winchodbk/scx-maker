import type { BufferGeometry } from 'three';
import { ADDITION, Brush, Evaluator, INTERSECTION, SUBTRACTION } from 'three-bvh-csg';
import { geometryFromPositions, toTriangleSoup } from './mesh.utils';

export type { Brush };

export function brush(geometry: BufferGeometry): Brush {
  return soupBrush(toTriangleSoup(geometry));
}

export function soupBrush(positions: Float32Array<ArrayBuffer>): Brush {
  const result = new Brush(geometryFromPositions(positions));
  result.updateMatrixWorld();
  return result;
}

export const union = (first: Brush, ...rest: readonly Brush[]) => combine(ADDITION, first, rest);
export const subtract = (first: Brush, ...rest: readonly Brush[]) =>
  combine(SUBTRACTION, first, rest);
export const intersect = (first: Brush, ...rest: readonly Brush[]) =>
  combine(INTERSECTION, first, rest);

/** Encadena `first op rest[0] op rest[1]…` sin modificar los operandos. */
function combine(operation: typeof ADDITION, first: Brush, rest: readonly Brush[]): Brush {
  const evaluator = createEvaluator();
  return rest.reduce((merged, next) => {
    const result = evaluator.evaluate(merged, next, operation);
    result.updateMatrixWorld();
    return result;
  }, first);
}

function createEvaluator(): Evaluator {
  // `useCDTClipping` existe en la librería pero falta en sus tipos. Sin él, el
  // recorte deja miles de aristas abiertas y el resultado no es estanco.
  const evaluator = new Evaluator() as Evaluator & { useCDTClipping: boolean };
  evaluator.useCDTClipping = true;
  evaluator.useGroups = false;
  evaluator.attributes = ['position', 'normal'];
  return evaluator;
}
