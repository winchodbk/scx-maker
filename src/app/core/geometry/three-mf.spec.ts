import { BoxGeometry } from 'three';
import { strFromU8, unzipSync } from 'three/addons/libs/fflate.module.js';
import { toTriangleSoup } from './mesh.utils';
import { build3mf } from './three-mf';

describe('build3mf', () => {
  const cube = toTriangleSoup(new BoxGeometry(10, 10, 10));
  const files = unzipSync(
    build3mf([
      { name: 'Carrocería', color: '#3f6fd1', positions: cube },
      { name: 'Luna <1> & "2"', color: '#59b8ff', positions: cube },
      { name: 'Luna 2', color: '#59b8ff', positions: cube },
    ]),
  );
  const model = new DOMParser().parseFromString(
    strFromU8(files['3D/3dmodel.model']),
    'application/xml',
  );
  const all = (tag: string, root: Document | Element = model) => [
    ...root.getElementsByTagName(tag),
  ];

  it('contiene las tres partes obligatorias del paquete', () => {
    expect(Object.keys(files).sort()).toEqual([
      '3D/3dmodel.model',
      '[Content_Types].xml',
      '_rels/.rels',
    ]);
  });

  it('guarda cada pieza por separado, con su nombre y su color', () => {
    const objects = all('object');
    expect(objects.map((object) => object.getAttribute('name'))).toEqual([
      'Carrocería',
      'Luna <1> & "2"',
      'Luna 2',
    ]);
    const colors = all('base').map((base) => base.getAttribute('displaycolor'));
    expect(colors).toEqual(['#3F6FD1FF', '#59B8FFFF']);
    expect(objects.map((object) => object.getAttribute('pindex'))).toEqual(['0', '1', '1']);
    expect(all('item').map((item) => item.getAttribute('objectid'))).toEqual(['2', '3', '4']);
  });

  it('comparte los vértices comunes', () => {
    const [object] = all('object');
    expect(all('vertex', object)).toHaveLength(8);
    expect(all('triangle', object)).toHaveLength(12);
  });
});
