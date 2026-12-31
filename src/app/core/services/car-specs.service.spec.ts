import { CarSpecsService } from './car-specs.service';

const car = (Make: string, Model: string, OL: string, WB = '244') => ({
  Specs: Object.entries({ Make, Model, OL, WB }).map(([Name, Value]) => ({ Name, Value })),
});
const answer = (body: unknown) => new Response(JSON.stringify(body));

describe('CarSpecsService', () => {
  let urls: URL[];
  let nhtsa: (query: URLSearchParams) => unknown;
  let wikidata: (query: URLSearchParams) => unknown;

  beforeEach(() => {
    urls = [];
    nhtsa = () => ({ Results: [] });
    wikidata = () => ({ query: { search: [] } });
    vi.stubGlobal('fetch', async (address: string) => {
      const url = new URL(address);
      urls.push(url);
      return answer((url.host.includes('nhtsa') ? nhtsa : wikidata)(url.searchParams));
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('filtra por modelo y pasa a mm', async () => {
    nhtsa = (query) => ({
      Results:
        query.get('make') === 'dodge'
          ? [car('DODGE', 'VIPER GTS', '449'), car('DODGE', 'NEON', '436'), car('DODGE', 'VAN', '')]
          : [],
    });
    const { specs, failed } = await new CarSpecsService().search('Dodge  Viper', 2000);
    expect(specs).toEqual([
      { name: 'DODGE VIPER GTS', lengthMm: 4490, wheelbaseMm: 2440, source: 'NHTSA' },
    ]);
    expect(failed).toEqual([]);
  });

  it('acepta el modelo sin marca y una versión que no existe', async () => {
    nhtsa = (query) => ({
      // Así contesta NHTSA cuando no encuentra nada.
      Results:
        query.get('model') === 'viper' ? [car('DODGE', 'VIPER GTS', '449')] : [{ Specs: null }],
    });
    expect((await new CarSpecsService().search('viper', 2000)).specs).toHaveLength(1);
    nhtsa = () => ({ Results: [car('FORD', 'FOCUS SE', '436'), car('FORD', 'FIESTA', '406')] });
    const { specs } = await new CarSpecsService().search('Ford Focus RS', 2016);
    expect(specs.map(({ name }) => name)).toEqual(['FORD FOCUS SE']);
  });

  it('lee Wikidata en cualquier unidad y descarta lo que no es un coche', async () => {
    const amount = (value: string, unit: string) => [
      { mainsnak: { datavalue: { value: { amount: value, unit: `http://x/entity/${unit}` } } } },
    ];
    wikidata = (query) =>
      query.get('action') === 'query'
        ? { query: { search: [{ title: 'Q1' }, { title: 'Q2' }] } }
        : {
            entities: {
              Q1: {
                labels: { en: { value: 'Renault R25' } },
                claims: { P2043: amount('+4.6', 'Q11573'), P3039: amount('+3100', 'Q174789') },
              },
              Q2: {
                labels: { en: { value: 'Barco' } },
                claims: { P2043: amount('+60', 'Q11573') },
              },
            },
          };
    const { specs } = await new CarSpecsService().search('renault r25', null);
    expect(specs).toEqual([
      { name: 'Renault R25', lengthMm: 4600, wheelbaseMm: 3100, source: 'Wikidata' },
    ]);
    expect(urls.every(({ host }) => !host.includes('nhtsa'))).toBe(true);
  });

  it('si un servicio falla, da los resultados del otro', async () => {
    nhtsa = () => ({ Results: [car('DODGE', 'VIPER', '449')] });
    wikidata = () => ({ error: { code: 'cirrussearch-too-busy-error' } });
    const { specs, failed } = await new CarSpecsService().search('dodge viper', 2000);
    expect(specs).toHaveLength(1);
    expect(failed).toEqual(['Wikidata']);
  });
});
