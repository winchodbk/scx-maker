import { type BufferGeometry, Quaternion, Vector3 } from 'three';
import type { BuiltPiece } from '../models/piece.model';
import { geometryFromPositions, restOnFloor, toTriangleSoup } from './mesh.utils';

const GAP = 5;
/** Ancho de las filas: cabe en las camas habituales de 220 mm. */
const BED_WIDTH = 205;
const UP = new Vector3(0, 1, 0);

/**
 * Reparte carrocería y piezas sobre la cama sin tocarse, apoyadas en Y = 0 y cada
 * pieza con su `printUp` hacia arriba. Van en filas, de más a menos fondo, con el
 * lado largo a lo ancho. Devuelve una malla por elemento, en el orden recibido.
 */
export function layOutForPrinting(
  bodies: readonly BufferGeometry[],
  pieces: readonly Pick<BuiltPiece, 'geometry' | 'printUp'>[],
): Float32Array<ArrayBuffer>[] {
  const items = [...bodies.map((geometry) => ({ geometry, printUp: UP })), ...pieces].map(
    ({ geometry, printUp }) => {
      const turn = new Quaternion().setFromUnitVectors(new Vector3().copy(printUp), UP);
      const flat = geometry.clone().applyQuaternion(turn);
      let size = restOnFloor(flat);
      if (size.z > size.x) {
        flat.rotateY(Math.PI / 2);
        size = restOnFloor(flat);
      }
      return { flat, size };
    },
  );

  let [x, z, rowDepth] = [0, 0, 0];
  for (const { flat, size } of [...items].sort((a, b) => b.size.z - a.size.z)) {
    if (x > 0 && x + size.x > BED_WIDTH) {
      [x, z, rowDepth] = [0, z + rowDepth + GAP, 0];
    }
    flat.translate(x + size.x / 2, 0, z + size.z / 2);
    x += size.x + GAP;
    rowDepth = Math.max(rowDepth, size.z);
  }
  return items.map(({ flat }) => {
    const positions = toTriangleSoup(flat);
    flat.dispose();
    return positions;
  });
}

/** Lo mismo, todo en una sola malla. */
export function arrangeForPrinting(...parts: Parameters<typeof layOutForPrinting>): BufferGeometry {
  const chunks = layOutForPrinting(...parts);
  const out = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return geometryFromPositions(out);
}
