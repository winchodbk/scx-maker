type Triple = readonly [number, number, number];

/** Rejilla regular. La celda (x, y, z) es el índice `x + nx * (y + ny * z)`. */
export interface Grid {
  /** Lado de la celda, en mm. */
  readonly cell: number;
  /** Esquina mínima. */
  readonly origin: Triple;
  readonly size: Triple;
}

/** Malla con vértices compartidos. */
export interface IndexedMesh {
  readonly vertices: Float32Array;
  readonly faces: readonly number[];
}

/**
 * Recorre las celdas que toca cada triángulo (`triangle` es su posición en `body`). Para cada eje se buscan los cruces de
 * los triángulos con las rectas que unen centros de celda; así es imposible pasar
 * de una celda a su vecina atravesando la superficie sin tocar una marcada.
 */
export function forEachSurfaceCell(
  { cell, origin, size }: Grid,
  body: Float32Array,
  visit: (index: number, triangle: number) => void,
): void {
  const stride = [1, size[0], size[0] * size[1]];
  const p = new Float64Array(9);

  for (let t = 0; t < body.length; t += 9) {
    // Coordenadas de rejilla, con los centros de celda en los enteros.
    for (let k = 0; k < 9; k++) {
      p[k] = (body[t + k] - origin[k % 3]) / cell - 0.5;
    }
    for (let axis = 0; axis < 3; axis++) {
      const u = (axis + 1) % 3;
      const v = (axis + 2) % 3;
      const [au, av, bu, bv, cu, cv] = [p[u], p[v], p[3 + u], p[3 + v], p[6 + u], p[6 + v]];
      const area = (bu - au) * (cv - av) - (bv - av) * (cu - au);
      if (Math.abs(area) < 1e-12) {
        continue;
      }
      const u0 = Math.max(0, Math.ceil(Math.min(au, bu, cu) - 1e-9));
      const u1 = Math.min(size[u] - 1, Math.floor(Math.max(au, bu, cu) + 1e-9));
      const v0 = Math.max(0, Math.ceil(Math.min(av, bv, cv) - 1e-9));
      const v1 = Math.min(size[v] - 1, Math.floor(Math.max(av, bv, cv) + 1e-9));
      for (let j = v0; j <= v1; j++) {
        for (let i = u0; i <= u1; i++) {
          const wb = ((i - au) * (cv - av) - (j - av) * (cu - au)) / area;
          const wc = ((bu - au) * (j - av) - (bv - av) * (i - au)) / area;
          if (wb < -1e-7 || wc < -1e-7 || wb + wc > 1 + 1e-7) {
            continue;
          }
          const depth = p[axis] + wb * (p[3 + axis] - p[axis]) + wc * (p[6 + axis] - p[axis]);
          const d = Math.round(depth);
          if (d >= 0 && d < size[axis]) {
            visit(i * stride[u] + j * stride[v] + d * stride[axis], t);
          }
        }
      }
    }
  }
}

/** Relleno por inundación con vecindad de 6 celdas. */
export function floodFill(
  { size: [nx, ny, nz] }: Grid,
  isSeed: (x: number, y: number, z: number, index: number) => boolean,
  isOpen: (index: number, y: number) => boolean,
): Uint8Array {
  const filled = new Uint8Array(nx * ny * nz);
  const queue = new Int32Array(nx * ny * nz);
  let tail = 0;
  for (let z = 0, i = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++, i++) {
        if (isSeed(x, y, z, i)) {
          filled[i] = 1;
          queue[tail++] = i;
        }
      }
    }
  }

  const visit = (i: number, y: number) => {
    if (filled[i] === 0 && isOpen(i, y)) {
      filled[i] = 1;
      queue[tail++] = i;
    }
  };
  for (let head = 0; head < tail; head++) {
    const i = queue[head];
    const x = i % nx;
    const y = Math.floor(i / nx) % ny;
    const z = Math.floor(i / (nx * ny));
    if (x > 0) visit(i - 1, y);
    if (x < nx - 1) visit(i + 1, y);
    if (y > 0) visit(i - nx, y - 1);
    if (y < ny - 1) visit(i + nx, y + 1);
    if (z > 0) visit(i - nx * ny, y);
    if (z < nz - 1) visit(i + nx * ny, y);
  }
  return filled;
}

/** Amplía una máscara `steps` celdas por las que estén libres. */
export function spread(
  { size: [nx, ny, nz] }: Grid,
  mask: Uint8Array,
  steps: number,
  isOpen: (index: number, y: number) => boolean,
): void {
  let front: number[] = [];
  const reach = (i: number, y: number, next: number[]) => {
    if (mask[i] === 0 && isOpen(i, y)) {
      mask[i] = 1;
      next.push(i);
    }
  };
  for (let i = 0; i < mask.length; i++) if (mask[i] === 1) front.push(i);
  for (let step = 0; step < steps; step++) {
    const next: number[] = [];
    for (const i of front) {
      const x = i % nx;
      const y = Math.floor(i / nx) % ny;
      const z = Math.floor(i / (nx * ny));
      if (x > 0) reach(i - 1, y, next);
      if (x < nx - 1) reach(i + 1, y, next);
      if (y > 0) reach(i - nx, y - 1, next);
      if (y < ny - 1) reach(i + nx, y + 1, next);
      if (z > 0) reach(i - nx * ny, y, next);
      if (z < nz - 1) reach(i + nx * ny, y, next);
    }
    front = next;
  }
}

/** Distancia euclídea exacta (mm) de cada celda a la celda marcada más próxima. */
export function distanceToMask({ cell, size }: Grid, mask: Uint8Array): Float32Array {
  const [nx, ny, nz] = size;
  // Cota mayor que cualquier distancia real, pero finita para poder operar con ella.
  const far = nx * nx + ny * ny + nz * nz + 1;
  const field = new Float32Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    field[i] = mask[i] !== 0 ? 0 : far;
  }

  const longest = Math.max(nx, ny, nz);
  const line = new Float64Array(longest);
  const vertex = new Int32Array(longest);
  const limit = new Float64Array(longest + 1);

  // Felzenszwalb y Huttenlocher: envolvente inferior de parábolas, eje a eje.
  const transform = (start: number, step: number, count: number) => {
    for (let q = 0; q < count; q++) {
      line[q] = field[start + q * step];
    }
    let k = 0;
    vertex[0] = 0;
    limit[0] = -Infinity;
    limit[1] = Infinity;
    for (let q = 1; q < count; q++) {
      const cross = () =>
        (line[q] + q * q - line[vertex[k]] - vertex[k] * vertex[k]) / (2 * (q - vertex[k]));
      let s = cross();
      while (s <= limit[k]) {
        k--;
        s = cross();
      }
      k++;
      vertex[k] = q;
      limit[k] = s;
      limit[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < count; q++) {
      while (limit[k + 1] < q) {
        k++;
      }
      field[start + q * step] = (q - vertex[k]) ** 2 + line[vertex[k]];
    }
  };

  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) transform(nx * (y + ny * z), 1, nx);
    for (let x = 0; x < nx; x++) transform(x + nx * ny * z, nx, ny);
  }
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) transform(x + nx * y, nx * ny, nz);
  }
  for (let i = 0; i < field.length; i++) {
    field[i] = Math.sqrt(field[i]) * cell;
  }
  return field;
}

/** Suaviza el campo con un filtro [1 2 1] por eje; disimula el escalonado de la rejilla. */
export function smooth({ size: [nx, ny, nz] }: Grid, field: Float32Array): Float32Array {
  const stride = [1, nx, nx * ny];
  const count = [nx, ny, nz];
  for (let axis = 0; axis < 3; axis++) {
    const step = stride[axis];
    const last = count[axis] - 1;
    for (let start = 0; start < field.length; start++) {
      if (Math.floor(start / step) % count[axis] !== 0) continue;
      let previous = field[start];
      for (let q = 0, i = start; q <= last; q++, i += step) {
        const current = field[i];
        field[i] = (previous + 2 * current + (q < last ? field[i + step] : current)) / 4;
        previous = current;
      }
    }
  }
  return field;
}

/**
 * Malla de la superficie donde `field` cambia de signo, con
 * las caras mirando hacia el lado negativo. El borde de la rejilla debe ser negativo.
 */
export function surfaceNets({ cell, origin, size }: Grid, field: Float32Array): IndexedMesh {
  const [nx, ny, nz] = size;
  const stride = [1, nx, nx * ny];
  const vertexOf = new Int32Array(field.length).fill(-1);
  const vertices: number[] = [];

  // Un vértice por cubo de 8 centros vecinos: la media de los cruces de sus aristas.
  for (let z = 0; z < nz - 1; z++) {
    for (let y = 0; y < ny - 1; y++) {
      for (let x = 0; x < nx - 1; x++) {
        const base = x + nx * (y + ny * z);
        let inside = 0;
        for (let c = 0; c < 8; c++) {
          if (field[base + (c & 1) + ((c >> 1) & 1) * nx + (c >> 2) * nx * ny] > 0) inside++;
        }
        if (inside === 0 || inside === 8) {
          continue;
        }
        const sum = [0, 0, 0];
        let crossings = 0;
        for (let c = 0; c < 8; c++) {
          const corner = [c & 1, (c >> 1) & 1, c >> 2];
          const a = field[base + corner[0] + corner[1] * nx + corner[2] * nx * ny];
          for (let axis = 0; axis < 3; axis++) {
            if (corner[axis] === 1) continue;
            const b = field[base + corner[0] + corner[1] * nx + corner[2] * nx * ny + stride[axis]];
            if (a > 0 === b > 0) continue;
            for (let k = 0; k < 3; k++) sum[k] += corner[k];
            sum[axis] += a / (a - b);
            crossings++;
          }
        }
        vertexOf[base] = vertices.length / 3;
        vertices.push(
          origin[0] + (x + 0.5 + sum[0] / crossings) * cell,
          origin[1] + (y + 0.5 + sum[1] / crossings) * cell,
          origin[2] + (z + 0.5 + sum[2] / crossings) * cell,
        );
      }
    }
  }

  // Una cara por arista de la rejilla que cruza la superficie.
  const faces: number[] = [];
  for (let z = 0; z < nz - 1; z++) {
    for (let y = 0; y < ny - 1; y++) {
      for (let x = 0; x < nx - 1; x++) {
        const i = x + nx * (y + ny * z);
        const position = [x, y, z];
        for (let axis = 0; axis < 3; axis++) {
          // En el borde de los otros dos ejes no hay cruces: el campo es negativo.
          if (position[(axis + 1) % 3] === 0 || position[(axis + 2) % 3] === 0) continue;
          const inside = field[i] > 0;
          if (inside === field[i + stride[axis]] > 0) continue;
          const u = stride[(axis + 1) % 3];
          const v = stride[(axis + 2) % 3];
          const [a, b, c, d] = [i - u - v, i - v, i, i - u].map((cube) => vertexOf[cube]);
          if (inside) faces.push(a, b, c, a, c, d);
          else faces.push(a, c, b, a, d, c);
        }
      }
    }
  }

  return { vertices: new Float32Array(vertices), faces };
}
