// Genera los coches de ejemplo de `public/ejemplos`. Son diseños inventados.
//   npm run ejemplos            los tres
//   npm run ejemplos -- rally   solo uno
import { mkdirSync, writeFileSync } from 'node:fs';
import {
  ball,
  box,
  cabin,
  circle,
  curve,
  hull,
  line,
  mirror,
  prism,
  recess,
  rect,
  rod,
  rounded,
  subtract,
  toStl,
  union,
  wheel,
  wing,
} from './modelado.mjs';

const SIDES = [1, -1];
/** Prisma a los dos lados del coche, desde z0 hacia fuera. */
const both = (points, z0, z1) => [prism('z', points, z0, z1), prism('z', points, -z1, -z0)];

/** Berlina de tres volúmenes de los 70 preparada para rallies. */
function rally() {
  const [front, rear] = [1300, -1120];
  const spec = {
    from: -2010,
    to: 2010,
    n: 11,
    round: 45,
    steps: 44,
    around: 72,
    w: curve([-2010, 770], [-1200, 808], [1000, 808], [2010, 765]),
    bottom: curve([-2010, 300], [-1500, 200], [1650, 200], [2010, 270]),
    top: (x, z) =>
      curve([-2010, 835], [-1300, 870], [700, 880], [1300, 845], [2010, 765])(x) +
      14 * (1 - (z / 800) ** 2),
    side: (v) => 1 - 0.035 * (2 * v - 1.15) ** 2,
  };
  const house = {
    y0: 820,
    y1: 1400,
    corner: 90,
    round: 55,
    back: line([820, -1290], [1400, -870]),
    front: line([820, 800], [1400, 340]),
    w: line([820, 745], [1400, 595]),
  };
  const inner = hull(spec, 14);
  const groove = (points) => both(points, 500, 1000);
  const seam = 11;
  const doorway = (x0, x1) => [
    ...groove([
      [x0, 300],
      [x0 + seam, 300],
      [x0 + seam, 840],
      [x0, 840],
    ]),
    ...groove([
      [x1, 300],
      [x1 + seam, 300],
      [x1 + seam, 840],
      [x1, 840],
    ]),
    ...groove([
      [x0, 290],
      [x1 + seam, 290],
      [x1 + seam, 290 + seam],
      [x0, 290 + seam],
    ]),
  ];
  let body = recess(
    hull(spec),
    inner,
    doorway(-260, 610),
    prism(
      'z',
      [
        [-930, 480],
        [-930 + seam, 480],
        [-930 + seam, 840],
        [-930, 840],
      ],
      500,
      1000,
    ),
    prism(
      'z',
      [
        [-930, 480],
        [-930 + seam, 480],
        [-930 + seam, 840],
        [-930, 840],
      ],
      -1000,
      -500,
    ),
    // Capó y maletero.
    ...[840, -1370].map((x) =>
      prism(
        'y',
        [
          [x, -640],
          [x + seam, -640],
          [x + seam, 640],
          [x, 640],
        ],
        780,
        1000,
      ),
    ),
    ...SIDES.map((s) =>
      prism(
        'y',
        [
          [850, s * 640],
          [1960, s * 620],
          [1960, s * 620 + seam],
          [850, s * 640 + seam],
        ],
        700,
        1000,
      ),
    ),
    // Parrilla.
    prism('x', rect(-400, 400, 500, 690, 25), 1900, 2100),
  );
  const roof = recess(
    cabin(house),
    cabin(house, 15),
    prism(
      'x',
      rounded(
        [
          [-650, 915],
          [650, 915],
          [545, 1335],
          [-545, 1335],
        ],
        50,
      ),
      300,
      900,
    ),
    prism(
      'x',
      rounded(
        [
          [-630, 925],
          [630, 925],
          [535, 1325],
          [-535, 1325],
        ],
        50,
      ),
      -1400,
      -750,
    ),
    both(
      rounded(
        [
          [-215, 915],
          [560, 915],
          [325, 1310],
          [-215, 1310],
        ],
        35,
      ),
      400,
      900,
    ),
    both(
      rounded(
        [
          [-300, 915],
          [-300, 1310],
          [-800, 1310],
          [-960, 1120],
          [-960, 915],
        ],
        35,
      ),
      400,
      900,
    ),
  );
  body = union(body, roof);
  // Aletines ensanchados y pasos de rueda.
  for (const x of [front, rear]) body = union(body, ...both(circle(x, 305, 375, 56), 640, 838));
  body = subtract(body, box(-3000, 3000, -200, 203, -900, 900));
  for (const x of [front, rear]) body = subtract(body, ...both(circle(x, 300, 335, 64), 545, 1000));
  const lamp = (y, z, r, x0, x1) =>
    union(prism('x', circle(z, y, r, 36), x0, x1), ball(x1 - 4, y, z, r * 0.86, 0.22, 1, 1));
  const bar = (y0, y1, x0, x1, half) =>
    prism(
      'y',
      rounded(
        [
          [x0, -half],
          [x1, -half],
          [x1, half],
          [x0, half],
        ],
        40,
      ),
      y0,
      y1,
    );
  body = union(
    body,
    ...SIDES.flatMap((s) => [
      lamp(597, s * 585, 100, 1900, 2030),
      lamp(500, s * 235, 92, 2015, 2120),
      rod([1990, 400, s * 235], [2070, 440, s * 235], 22),
      prism('x', rect(s * 640 - 85, s * 640 + 85, 520, 690, 18), -2028, -1900),
      box(-1545, -1520, 75, 330, ...(s > 0 ? [590, 800] : [-800, -590])),
      box(885, 910, 75, 330, ...(s > 0 ? [590, 800] : [-800, -590])),
      box(-215, -95, 745, 765, ...(s > 0 ? [780, 822] : [-822, -780])),
      ball(610, 965, s * 800, 62, 0.6, 1, 1.25),
      rod([600, 860, s * 730], [610, 950, s * 790], 14),
      // Dorsal.
      prism('z', circle(170, 570, 215, 48), ...(s > 0 ? [740, 816] : [-816, -740])),
    ]),
    bar(355, 440, 1940, 2045, 770),
    bar(375, 460, -2045, -1940, 770),
    ...[-1, 0, 1].map((k) => box(1950, 1999, 545 + k * 45 + 45, 555 + k * 45 + 45, -399, 399)),
    rod([-2070, 250, -430], [-1700, 250, -430], 32),
  );
  return [
    body,
    ...[front, rear].flatMap((x) =>
      SIDES.map((side) => wheel({ x, r: 300, z0: 590, z1: 795, rim: 190, spokes: 8, side })),
    ),
  ];
}

/** Prototipo cerrado de resistencia de principios de los 2000. */
function endurance() {
  const [front, rear] = [1380, -1330];
  const hill = (x, c, a, b) => Math.exp(-(((x - c) / (x > c ? a : b)) ** 2));
  const flank = (z, from, to) => {
    const t = Math.min(1, Math.max(0, (Math.abs(z) - from) / (to - from)));
    return t * t * (3 - 2 * t);
  };
  const deck = curve(
    [-2280, 610],
    [-1300, 640],
    [0, 570],
    [900, 550],
    [1450, 520],
    [1850, 390],
    [2320, 215],
  );
  const spec = {
    from: -2280,
    to: 2320,
    n: 9,
    round: 70,
    steps: 84,
    around: 120,
    w: curve(
      [-2280, 940],
      [-1500, 995],
      [-600, 975],
      [300, 950],
      [1400, 990],
      [2000, 930],
      [2320, 760],
    ),
    bottom: () => 125,
    top: (x, z) =>
      deck(x) +
      (850 - deck(front)) * hill(x, front + 40, 600, 700) * flank(z, 330, 565) +
      (845 - deck(rear)) * hill(x, rear + 40, 760, 900) * flank(z, 300, 520),
  };
  const canopy = {
    from: -1750,
    to: 1080,
    n: 3.4,
    round: 40,
    steps: 60,
    around: 72,
    w: curve([-1750, 90], [-900, 330], [-100, 500], [500, 500], [1080, 330]),
    bottom: () => 90,
    top: (x) =>
      curve([-1750, 640], [-900, 860], [-200, 985], [150, 985], [600, 800], [1080, 440])(x),
  };
  const inner = hull(spec, 18);
  let body = recess(
    hull(spec),
    inner,
    // Faros, tras el borde delantero de las aletas.
    ...SIDES.map((s) =>
      prism(
        'x',
        (s > 0 ? (p) => p : mirror)(
          rounded(
            [
              [600, 440],
              [890, 420],
              [870, 570],
              [640, 620],
            ],
            40,
          ),
        ),
        1650,
        2300,
      ),
    ),
    // Salidas de aire detrás de las ruedas delanteras y pilotos.
    ...both(
      rounded(
        [
          [520, 250],
          [800, 250],
          [860, 480],
          [600, 440],
        ],
        30,
      ),
      700,
      1100,
    ),
    ...SIDES.map((s) => prism('x', rect(s * 720 - 150, s * 720 + 150, 480, 570, 25), -2400, -2100)),
  );
  // Bocas del morro.
  body = recess(body, hull(spec, 90), prism('x', rect(-330, 330, 165, 250, 30), 2100, 2400));
  const cockpit = recess(
    hull(canopy),
    hull(canopy, 16),
    prism(
      'y',
      rounded(
        [
          [210, -420],
          [860, -330],
          [860, 330],
          [210, 420],
        ],
        60,
      ),
      560,
      1100,
    ),
    both(
      rounded(
        [
          [-420, 640],
          [150, 640],
          [150, 850],
          [-300, 860],
        ],
        40,
      ),
      250,
      700,
    ),
  );
  body = union(body, cockpit);
  body = union(
    body,
    // Toma de aire del techo.
    subtract(
      hull({
        from: -900,
        to: -60,
        n: 4,
        round: 20,
        steps: 14,
        around: 32,
        w: curve([-900, 60], [-60, 135]),
        bottom: () => 700,
        top: (x) => curve([-900, 850], [-60, 1060])(x),
      }),
      prism('x', rect(-100, 100, 975, 1035, 20), -200, 0),
    ),
    prism(
      'y',
      rounded(
        [
          [1700, -900],
          [2360, -720],
          [2360, 720],
          [1700, 900],
        ],
        120,
      ),
      118,
      178,
    ),
    prism(
      'y',
      rounded(
        [
          [-2340, -850],
          [-1700, -850],
          [-1700, 850],
          [-2340, 850],
        ],
        40,
      ),
      135,
      180,
    ),
    ...SIDES.flatMap((s) => [
      ball(690, 740, s * 700, 75, 0.7, 0.8, 1.3),
      rod([640, 640, s * 440], [690, 735, s * 680], 20),
      box(-2130, -1960, 560, 905, ...(s > 0 ? [290, 312] : [-312, -290])),
      prism(
        'z',
        rounded(
          [
            [-2325, 760],
            [-1880, 760],
            [-1860, 960],
            [-2325, 1010],
          ],
          30,
        ),
        ...(s > 0 ? [905, 930] : [-930, -905]),
      ),
      box(-2200, -2000, 600, 790, ...(s > 0 ? [906, 929] : [-929, -906])),
    ]),
    wing({ x0: -2310, x1: -1900, y: 900, lift: 70, thick: 55, z: 915 }),
  );
  body = subtract(
    body,
    ...both(circle(front, 335, 365, 64), 600, 1200),
    ...both(circle(rear, 345, 378, 64), 560, 1200),
  );
  return [
    body,
    ...SIDES.flatMap((side) => [
      wheel({ x: front, r: 335, z0: 660, z1: 965, rim: 230, spokes: 10, side }),
      wheel({ x: rear, r: 345, z0: 620, z1: 970, rim: 235, spokes: 10, side }),
    ]),
  ];
}

/** Monoplaza de principios de los 90, con morro elevado y ruedas anchas. */
function formula() {
  const [front, rear] = [1330, -1560];
  const tub = {
    from: -1250,
    to: 2130,
    n: 4.5,
    round: 40,
    steps: 60,
    around: 56,
    w: curve([-1250, 230], [-200, 290], [350, 265], [1100, 200], [1800, 125], [2130, 80]),
    bottom: curve([-1250, 60], [650, 60], [1250, 260], [2130, 300]),
    top: (x) =>
      curve([-1250, 560], [-300, 620], [350, 640], [700, 620], [1400, 570], [2130, 390])(x),
  };
  const pods = {
    from: -1300,
    to: 330,
    n: 7,
    round: 45,
    steps: 34,
    around: 60,
    w: curve([-1300, 385], [-800, 570], [-200, 690], [330, 690]),
    bottom: () => 55,
    top: (x) => curve([-1300, 570], [-600, 610], [0, 590], [330, 540])(x),
  };
  const cover = {
    from: -1750,
    to: -230,
    n: 3.2,
    round: 25,
    steps: 34,
    around: 48,
    w: curve([-1750, 90], [-1200, 130], [-600, 175], [-230, 140]),
    bottom: () => 300,
    top: (x) => curve([-1750, 600], [-1200, 700], [-650, 890], [-230, 960])(x),
  };
  const sidepods = recess(
    hull(pods),
    hull(pods, 110),
    ...SIDES.map((s) => prism('x', rect(s * 480 - 165, s * 480 + 165, 150, 450, 40), 100, 400)),
  );
  let body = union(sidepods, hull(tub));
  const airbox = recess(
    hull(cover),
    hull(cover, 90),
    prism('x', circle(0, 850, 88, 32), -400, -150),
  );
  body = union(body, airbox);
  body = subtract(
    body,
    prism(
      'y',
      rounded(
        [
          [-70, -185],
          [300, -200],
          [560, -110],
          [560, 110],
          [300, 200],
          [-70, 185],
        ],
        90,
      ),
      445,
      1300,
    ),
  );
  body = union(
    body,
    // Fondo plano y difusor.
    prism(
      'y',
      rounded(
        [
          [560, -300],
          [560, 300],
          [250, 705],
          [-1140, 705],
          [-1180, 560],
          [-1960, 480],
          [-1960, -480],
          [-1180, -560],
          [-1140, -705],
          [250, -705],
        ],
        40,
      ),
      32,
      64,
    ),
    hull({
      from: -2080,
      to: -1100,
      n: 5,
      round: 30,
      steps: 10,
      around: 32,
      w: curve([-2080, 90], [-1100, 170]),
      bottom: () => 58,
      top: () => 390,
    }),
    // Alerón delantero.
    wing({ x0: 1790, x1: 2110, y: 118, lift: 45, thick: 42, z: 690 }),
    wing({ x0: 1700, x1: 1812, y: 190, lift: 55, thick: 26, z: 688 }),
    // Alerón trasero.
    wing({ x0: -2150, x1: -1850, y: 800, lift: 60, thick: 45, z: 500 }),
    wing({ x0: -2240, x1: -2110, y: 890, lift: 65, thick: 28, z: 498 }),
    wing({ x0: -2150, x1: -1980, y: 430, lift: 30, thick: 34, z: 499 }),
    box(-2100, -1960, 300, 815, -22, 22),
    // Une el alerón con la tapa del motor.
    box(-2000, -1700, 500, 560, -30, 30),
    ...SIDES.flatMap((s) => [
      prism(
        'z',
        rounded(
          [
            [1660, 62],
            [2150, 62],
            [2150, 190],
            [1960, 300],
            [1660, 300],
          ],
          25,
        ),
        ...(s > 0 ? [680, 700] : [-700, -680]),
      ),
      box(1880, 2020, 125, 360, ...(s > 0 ? [58, 78] : [-78, -58])),
      prism(
        'z',
        rounded(
          [
            [-2270, 390],
            [-1830, 390],
            [-1800, 960],
            [-2270, 1000],
          ],
          30,
        ),
        ...(s > 0 ? [490, 512] : [-512, -490]),
      ),
      ball(470, 640, s * 370, 55, 0.6, 0.75, 1.35),
      rod([430, 540, s * 200], [470, 635, s * 350], 13),
      // Suspensión.
      ...[
        [front + 200, 510],
        [front - 240, 520],
      ].map(([x, y]) => rod([x, y, s * 90], [front, 440, s * 830], 27, 0.85)),
      rod([front - 20, 500, s * 90], [front, 330, s * 830], 25),
      ...[
        [rear + 300, 590],
        [rear - 110, 550],
      ].map(([x, y]) => rod([x, y, s * 60], [rear, 450, s * 760], 28, 0.85)),
    ]),
  );
  return [
    body,
    ...SIDES.flatMap((side) => [
      wheel({ x: front, r: 320, z0: 745, z1: 1035, rim: 190, spokes: 5, side }),
      wheel({ x: rear, r: 330, z0: 665, z1: 1070, rim: 190, spokes: 5, side }),
    ]),
  ];
}

const CARS = { rally, resistencia: endurance, formula };
const wanted = process.argv.slice(2);
const folder = new URL('../public/ejemplos/', import.meta.url);
mkdirSync(folder, { recursive: true });
for (const [name, build] of Object.entries(CARS)) {
  if (wanted.length > 0 && !wanted.includes(name)) continue;
  const data = toStl(build());
  writeFileSync(new URL(`${name}.stl`, folder), data);
  console.log(
    `${name}.stl`,
    data.readUInt32LE(80),
    'triángulos,',
    Math.round(data.length / 1024),
    'KB',
  );
}
