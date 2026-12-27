import { strToU8, zipSync } from 'three/addons/libs/fflate.module.js';

export interface NamedMesh {
  readonly name: string;
  /** #rrggbb */
  readonly color: string;
  /** Triángulos sueltos en mm, con Z arriba y ya colocados en la cama. */
  readonly positions: Float32Array<ArrayBuffer>;
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`;
const RELATIONS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;

/** Archivo 3MF con cada malla como objeto independiente, con su nombre y su color. */
export function build3mf(meshes: readonly NamedMesh[]): Uint8Array<ArrayBuffer> {
  const colors = [...new Set(meshes.map(({ color }) => color.toUpperCase()))];
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="es" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n<metadata name="Application">SCX Maker</metadata>\n<resources>\n<basematerials id="1">',
    ...colors.map((color) => `<base name="${color}" displaycolor="${color}FF"/>`),
    '</basematerials>\n',
    ...meshes.map(({ name, color, positions }, i) => {
      const material = colors.indexOf(color.toUpperCase());
      return `<object id="${i + 2}" type="model" name="${escapeXml(name)}" pid="1" pindex="${material}">${meshXml(positions)}</object>\n`;
    }),
    '</resources>\n<build>\n',
    ...meshes.map((_, i) => `<item objectid="${i + 2}"/>\n`),
    '</build>\n</model>\n',
  ].join('');
  return zipSync({
    '[Content_Types].xml': strToU8(CONTENT_TYPES),
    '_rels/.rels': strToU8(RELATIONS),
    '3D/3dmodel.model': strToU8(xml),
  }) as Uint8Array<ArrayBuffer>;
}

/** El formato exige vértices compartidos: se unen los que coinciden a la cienmilésima. */
function meshXml(positions: Float32Array): string {
  const ids = new Map<string, number>();
  const vertices: string[] = [];
  const triangles: string[] = [];
  const vertex = (i: number): number => {
    const [x, y, z] = [0, 1, 2].map((k) => String(Math.round(positions[i + k] * 1e5) / 1e5));
    const key = `${x} ${y} ${z}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
      vertices.push(`<vertex x="${x}" y="${y}" z="${z}"/>`);
    }
    return id;
  };
  for (let i = 0; i < positions.length; i += 9) {
    const [a, b, c] = [vertex(i), vertex(i + 3), vertex(i + 6)];
    if (a !== b && b !== c && a !== c) {
      triangles.push(`<triangle v1="${a}" v2="${b}" v3="${c}"/>`);
    }
  }
  return `<mesh><vertices>${vertices.join('')}</vertices><triangles>${triangles.join('')}</triangles></mesh>`;
}

const escapeXml = (text: string) =>
  text.replace(/[<>&"]/g, (character) => `&#${character.charCodeAt(0)};`);
