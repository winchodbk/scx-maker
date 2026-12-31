import { Injectable } from '@angular/core';
import type { CarSpec, CarSpecSearch } from '../models/car-spec.model';

const NHTSA = 'https://vpic.nhtsa.dot.gov/api/vehicles/GetCanadianVehicleSpecifications/';
const WIKIDATA = 'https://www.wikidata.org/w/api.php';
const TIMEOUT_MS = 15_000;
const MAX_SPECS = 20;
/** Nada más corto ni más largo que esto (mm) es un coche. */
const PLAUSIBLE = { min: 1800, max: 8000 };

const ALIASES: Readonly<Record<string, string>> = { vw: 'volkswagen', chevy: 'chevrolet' };
/** Propiedades de Wikidata. */
const LENGTH = 'P2043';
const WHEELBASE = 'P3039';
/** Unidades de Wikidata, en mm. */
const UNITS: Readonly<Record<string, number>> = {
  Q174789: 1,
  Q174728: 10,
  Q11573: 1000,
  Q218593: 25.4,
  Q3710: 304.8,
};

interface NhtsaAnswer {
  readonly Results: readonly {
    readonly Specs: readonly { readonly Name: string; readonly Value: string }[] | null;
  }[];
}

interface WikidataEntity {
  readonly labels?: Readonly<Record<string, { readonly value: string }>>;
  readonly claims?: Readonly<
    Record<
      string,
      readonly {
        readonly mainsnak: {
          readonly datavalue?: {
            readonly value: { readonly amount: string; readonly unit: string };
          };
        };
      }[]
    >
  >;
}

/**
 * Busca las medidas de un coche real. Solo se envía el texto de la búsqueda; NHTSA necesita
 * el año y cubre los coches vendidos en Canadá desde 1971.
 */
@Injectable({ providedIn: 'root' })
export class CarSpecsService {
  async search(text: string, year: number | null): Promise<CarSpecSearch> {
    const words = text
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => ALIASES[word] ?? word);
    if (words.length === 0) {
      return { specs: [], failed: [] };
    }
    const failed: CarSpec['source'][] = [];
    const attempt = async (source: CarSpec['source'], task: () => Promise<CarSpec[]>) => {
      try {
        return await task();
      } catch {
        failed.push(source);
        return [];
      }
    };
    const found = await Promise.all([
      year === null ? [] : attempt('NHTSA', () => searchNhtsa(words, year)),
      attempt('Wikidata', () => searchWikidata(words)),
    ]);
    const unique = new Map(
      found.flat().map((spec) => [`${spec.name}|${spec.lengthMm}|${spec.wheelbaseMm}`, spec]),
    );
    return { specs: [...unique.values()].slice(0, MAX_SPECS), failed };
  }
}

async function searchNhtsa(words: readonly string[], year: number): Promise<CarSpec[]> {
  const ask = async (make: string, model: string) => {
    const query = new URLSearchParams({ year: `${year}`, make, model, units: '', format: 'json' });
    const { Results } = await getJson<NhtsaAnswer>(`${NHTSA}?${query}`);
    return Results.flatMap(({ Specs }): CarSpec[] => {
      const value = (name: string) => Specs?.find(({ Name }) => Name === name)?.Value ?? '';
      const lengthMm = Number(value('OL')) * 10; // Viene en cm.
      return isPlausible(lengthMm)
        ? [
            {
              name: `${value('Make')} ${value('Model')}`.trim(),
              lengthMm,
              wheelbaseMm: Number(value('WB')) * 10 || null,
              source: 'NHTSA',
            },
          ]
        : [];
    });
  };
  const byMake = closest(await ask(words[0], ''), words);
  // Puede que hayan escrito solo el modelo, sin la marca.
  return byMake.length > 0 ? byMake : closest(await ask('', words[0]), words);
}

/** Coches que contienen todas las palabras; si no hay, se van quitando las del final. */
function closest(specs: readonly CarSpec[], words: readonly string[]): CarSpec[] {
  for (let count = words.length; count >= Math.min(2, words.length); count--) {
    const wanted = words.slice(0, count).map(plain);
    const matches = specs.filter(({ name }) => wanted.every((word) => plain(name).includes(word)));
    if (matches.length > 0) {
      return matches;
    }
  }
  return [];
}

async function searchWikidata(words: readonly string[]): Promise<CarSpec[]> {
  const common = { format: 'json', origin: '*' };
  const found = await getJson<{
    query?: { search: readonly { title: string }[] };
    error?: unknown;
  }>(
    `${WIKIDATA}?${new URLSearchParams({
      ...common,
      action: 'query',
      list: 'search',
      srsearch: `${words.join(' ')} haswbstatement:${LENGTH}`,
      srlimit: '8',
    })}`,
  );
  if (found.error) {
    throw new Error('Wikidata no está disponible.');
  }
  const ids = (found.query?.search ?? []).map(({ title }) => title);
  if (ids.length === 0) {
    return [];
  }
  const { entities } = await getJson<{ entities?: Readonly<Record<string, WikidataEntity>> }>(
    `${WIKIDATA}?${new URLSearchParams({
      ...common,
      action: 'wbgetentities',
      ids: ids.join('|'),
      props: 'labels|claims',
      languages: 'es|en|mul',
    })}`,
  );
  if (!entities) {
    throw new Error('Wikidata no está disponible.');
  }
  return ids.flatMap((id): CarSpec[] => {
    const entity = entities[id];
    const { es, en, mul } = entity?.labels ?? {};
    const name = (es ?? en ?? mul)?.value;
    const lengthMm = measure(entity, LENGTH);
    return name && lengthMm && isPlausible(lengthMm)
      ? [{ name, lengthMm, wheelbaseMm: measure(entity, WHEELBASE), source: 'Wikidata' }]
      : [];
  });
}

/** Primera medida de una propiedad con unidad conocida, en mm. */
function measure(entity: WikidataEntity | undefined, property: string): number | null {
  for (const { mainsnak } of entity?.claims?.[property] ?? []) {
    const value = mainsnak.datavalue?.value;
    const unit = UNITS[value?.unit.split('/').pop() ?? ''];
    if (value && unit) {
      return Math.round(Number(value.amount) * unit);
    }
  }
  return null;
}

const isPlausible = (length: number) => length >= PLAUSIBLE.min && length <= PLAUSIBLE.max;
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) {
    throw new Error(`Error ${response.status}`);
  }
  return (await response.json()) as T;
}
