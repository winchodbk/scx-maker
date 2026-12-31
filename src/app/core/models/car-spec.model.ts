/** Medidas de un coche real encontradas en un servicio externo. */
export interface CarSpec {
  readonly name: string;
  readonly lengthMm: number;
  /** Distancia entre ejes, si se conoce. */
  readonly wheelbaseMm: number | null;
  readonly source: 'NHTSA' | 'Wikidata';
}

export interface CarSpecSearch {
  readonly specs: readonly CarSpec[];
  /** Servicios que no han contestado. */
  readonly failed: readonly CarSpec['source'][];
}
