# SCX Maker

Aplicación web, 100 % en el navegador, que convierte un modelo 3D de un coche (`.stl`) en una
carrocería imprimible para slot. Los archivos no salen del equipo.

## Desarrollo

Requiere Node 24 (ver `.nvmrc`).

```bash
npm install
npm start        # http://localhost:4200
npm test
npm run build
```

Para GitHub Pages, activa «GitHub Actions» como origen en los ajustes de Pages del repositorio:
`.github/workflows/pages.yml` pasa los tests y publica con cada `push` a `main` o `master`. A mano:

```bash
npm run build -- --base-href /scx-maker/   # la web queda en dist/scx-maker/browser
```

## Arquitectura

```
src/app/
├── core/
│   ├── models/      Interfaces: coche, escala, ruedas, herramientas de corte
│   ├── geometry/    Funciones puras sobre mallas y CSG (sin Angular)
│   ├── workers/     Web Worker que ejecuta el CSG
│   └── services/
│       ├── state.service         Signals: única fuente de verdad
│       ├── scene.service         Three.js: refleja el estado, renderiza bajo demanda
│       ├── geometry-csg.service  Lanza el worker
│       ├── stl-io.service        Lectura y exportación de STL
│       ├── project.service       Guarda y recupera los ajustes de cada coche
│       ├── piece-tool.service    Selección de lunas y luces sobre el modelo
│       ├── tutorial.service      Paso actual del tutorial
│       └── editor.service        Casos de uso: cargar, generar, exportar
├── features/        control-panel, length-finder, tutorial, viewport-3d
└── shared/          slider-field
```

- Escena en mm y con Y arriba. El STL exportado se gira a Z arriba.
- La geometría cargada se guarda en unidades del STL, centrada y apoyada en Y = 0; escala y posición
  se aplican al mostrar y al cortar.
- CSG con `three-bvh-csg` en modo CDT: admite mallas abiertas y, si la entrada es estanca, la salida
  también. `manifold-3d` es más estricta: rechaza las mallas que no son estancas.
- El vaciado (`geometry/cavity.ts`) conserva la piel original y le resta una cavidad calculada con una
  rejilla de vóxeles: aire exterior por inundación, distancia a ese aire y ajuste exacto del grosor.
  El aire de los pasos de rueda y de debajo del suelo no cuenta como exterior, para que la carrocería
  quede abierta por abajo y sin paredes entre las ruedas.
- Ruedas: cada eje es de un tipo (`WheelMount`). `arch` corta el costado con un cilindro; `covered`
  (carenada) abre el hueco solo por dentro, sin tocar la aleta; `open` (fórmula) quita únicamente las
  ruedas y usa un chasis estrecho propio, con la carrocería recortada donde estorba.
- Reconstrucción (`geometry/rebuild.ts`): las mallas que no encierran un volumen, y todos los fórmulas,
  se rehacen con vóxeles de 0,35 mm a partir de la piel visible. Pierde los detalles menores que eso.
  También se usa si el corte normal pierde las paredes interiores, algo que puede pasar con volúmenes
  solapados (`keepsLining` en `geometry/csg.ts`). `geometry/join-parts.ts` une con puentes las piezas
  que quedan sueltas, como un alerón.
- Lunas y luces: `geometry/skin.ts` convierte un clic o un contorno dibujado en una zona de la piel;
  `geometry/csg.ts` la corta como tapón enrasado con pestaña interior, para meterla desde dentro y
  pegarla. Holguras para filamento en `FILAMENT_FIT` (`models/piece.model.ts`).
- Chasis (`geometry/chassis.ts`): placa con el contorno interior de la carrocería, cuna de motor en
  línea, soportes de ejes, alojamiento de guía y apoyos para tornillos. Las medidas de las piezas
  están en `models/chassis.model.ts` y son **provisionales** hasta comprobarlas con piezas reales;
  «Descargar prueba de encaje» genera una pieza pequeña para hacerlo.
- Detección (`geometry/detect.ts`): al cargar un STL se prueban las cuatro posturas posibles y se elige
  aquella en la que la silueta apoya en dos ruedas; el centro de cada eje sale de ajustar un círculo
  al neumático. Si el modelo no trae ruedas, se usan los arcos de los costados. El morro se deduce de
  la posición de la cabina y puede fallar en coches de motor central.
- Llantas (`geometry/rims.ts`): se imprimen con la cara vista contra la cama, sin soportes. Los
  neumáticos de la vista previa no se exportan.
- Extremos del chasis (`geometry/end-bend.ts`): los bajos suelen subir detrás del eje trasero y en el
  morro. El chasis se calcula como si la placa fuera plana y luego se doblan sus extremos.
- Guía (`geometry/guide.ts`), interior con piloto (`geometry/interior.ts`), hueco para imán y
  alojamientos de LED: opcionales, se eligen en `ExtraSettings` (`models/extras.model.ts`).
- Tamaño máximo de archivo: 100 MB, unos 2 millones de triángulos (`MAX_FILE_MB` en
  `services/project.service.ts`). Medido: 1,5 millones tardan unos 27 s en cargar y 53 s en generar.
- Proyectos (`services/project.service.ts`): los ajustes de los últimos 12 coches se guardan en
  `localStorage`, identificados por el contenido del STL. Un `.scx` es un ZIP con el STL y los ajustes.
- Reconocimiento de lunas, luces y parrilla (`geometry/find-pieces.ts`), solo con el botón «Buscar
  lunas y luces»: la superficie se divide por
  sus aristas marcadas y cada zona se clasifica por posición, tamaño, inclinación y simetría. Solo
  funciona si el modelo separa esas zonas con una arista; si no, se señalan a mano.
- Longitud real (`services/car-specs.service.ts`): bajo demanda, busca en la API de NHTSA (coches
  vendidos en Canadá desde 1971; necesita el año) y en Wikidata. Son gratuitas y sin clave. Solo se
  envía el texto de la búsqueda.
- Coches de ejemplo (`public/ejemplos`): tres diseños inventados que genera `npm run ejemplos`
  (`scripts/coches-ejemplo.mjs`).
- Figuras (`geometry/driver.ts`): calle, rally, rally con copiloto y fórmula. Se imprimen de pie y sin
  soportes: los brazos bajan macizos hasta la base y los salientes llevan la cara inferior a 45°.
- Sellado (`geometry/seal.ts`): antes de entregar cada malla se funden vértices, se casan aristas y se
  tapan huecos, para que el laminador no pida repararla. `badEdges` cuenta las que señalaría.
- Exportación 3MF (`geometry/three-mf.ts`): un objeto por pieza, con nombre y color.
- Reparto del trabajo (`services/geometry-csg.service.ts`): primero se calculan la cavidad y el
  chasis; después, la carrocería y las piezas a la vez, en varios workers.
