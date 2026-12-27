import { Injectable } from '@angular/core';
import { BufferGeometry, Mesh } from 'three';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import {
  dropInvalidTriangles,
  geometryFromPositions,
  rotate90,
  toTriangleSoup,
} from '../geometry/mesh.utils';
import { type NamedMesh, build3mf } from '../geometry/three-mf';

@Injectable({ providedIn: 'root' })
export class StlIoService {
  parse(buffer: ArrayBuffer): BufferGeometry {
    let positions: Float32Array<ArrayBuffer>;
    try {
      positions = dropInvalidTriangles(toTriangleSoup(new STLLoader().parse(buffer)));
    } catch {
      throw new Error('El archivo no es un STL válido o está dañado.');
    }
    if (positions.length === 0) {
      throw new Error('El archivo no contiene ningún triángulo válido.');
    }
    return geometryFromPositions(positions);
  }

  /** Descarga un STL binario, girado a Z arriba como esperan los laminadores. */
  download(geometry: BufferGeometry, fileName: string): void {
    const zUp = geometryFromPositions(rotate90(toTriangleSoup(geometry), 'x'));
    const data = new STLExporter().parse(new Mesh(zUp), { binary: true });
    zUp.dispose();

    this.save(new Blob([data], { type: 'model/stl' }), fileName);
  }

  /** Descarga un 3MF con cada malla (Y arriba) como objeto independiente. */
  download3mf(meshes: readonly NamedMesh[], fileName: string): void {
    // Al girar, Z pasa a -Y: se desplaza todo para que quede en coordenadas positivas.
    const turned = meshes.map((mesh) => ({ ...mesh, positions: rotate90(mesh.positions, 'x') }));
    let min = 0;
    for (const { positions } of turned) {
      for (let i = 1; i < positions.length; i += 3) min = Math.min(min, positions[i]);
    }
    for (const { positions } of turned) {
      for (let i = 1; i < positions.length; i += 3) positions[i] -= min;
    }
    const data = build3mf(turned);
    this.save(new Blob([data], { type: 'model/3mf' }), fileName);
  }

  save(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}
