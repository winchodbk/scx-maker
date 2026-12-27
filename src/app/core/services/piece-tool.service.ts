import { Injectable, computed, inject, signal } from '@angular/core';
import { Box3, Vector3 } from 'three';
import { findPieces } from '../geometry/find-pieces';
import { Skin, type SkinHit, mirrorRegion } from '../geometry/skin';
import type { CarSource, Vec3 } from '../models/car.model';
import type { PieceKind, SkinRegion } from '../models/piece.model';
import { StateService } from './state.service';

/** `click`: zona que rodea al punto señalado. `draw`: contorno marcado punto a punto. */
export type PieceToolMode = 'off' | 'click' | 'draw';

/** Herramienta para señalar lunas y luces sobre el coche antes de añadirlas. */
@Injectable({ providedIn: 'root' })
export class PieceToolService {
  private readonly state = inject(StateService);

  private readonly _mode = signal<PieceToolMode>('off');
  private readonly _hits = signal<readonly SkinHit[]>([]);
  /** Modelo sobre el que se señaló: si cambia, la selección deja de valer. */
  private readonly source = signal<CarSource | null>(null);

  readonly kind = signal<PieceKind>('glass');
  /** Ángulo (grados) a partir del cual una arista se considera borde de la pieza. */
  readonly angle = signal(10);
  readonly curved = signal(true);

  private readonly search = signal<{ source: CarSource; added: number } | null>(null);
  /** Piezas añadidas en la última búsqueda de este coche, o `null` si no se ha hecho. */
  readonly found = computed(() => {
    const search = this.search();
    return search && search.source === this.state.source() ? search.added : null;
  });

  readonly mode = computed<PieceToolMode>(() =>
    this.source() === this.state.source() && this.state.result() === null ? this._mode() : 'off',
  );
  /** Puntos marcados al dibujar, en unidades del STL. */
  readonly points = computed<readonly Vec3[]>(() =>
    this.mode() === 'draw' ? this._hits().map((hit) => hit.point) : [],
  );

  private readonly skin = computed(() => {
    const source = this.state.source();
    return source ? new Skin(source.geometry) : null;
  });

  /** Zona señalada, pendiente de añadir. */
  readonly region = computed<SkinRegion | null>(() => {
    const skin = this.skin();
    const hits = this._hits();
    if (!skin || hits.length === 0) {
      return null;
    }
    switch (this.mode()) {
      case 'click':
        return skin.regionFromTriangles(skin.grow(hits[0].triangle, this.angle()));
      case 'draw':
        return skin.regionFromPoints(hits, this.curved());
      default:
        return null;
    }
  });
  readonly path = computed<readonly Vec3[]>(() => {
    const region = this.region();
    return region ? this.skin()!.pathOf(region) : [];
  });

  /** Reconoce lunas, luces y parrilla y añade como piezas las que no estén ya marcadas. */
  findAll(): void {
    const skin = this.skin();
    const source = this.state.source();
    if (!skin || !source) {
      return;
    }
    const forward = this.state.forward();
    const axis = this.state.lengthAxis();
    const marked = this.state.pieces().map(({ path }) => boxOf(path));
    let added = 0;
    for (const { kind, region } of findPieces(
      skin,
      source.size,
      axis,
      forward[axis] > 0 ? 1 : -1,
    )) {
      const path = skin.pathOf(region);
      const box = boxOf(path);
      if (!marked.some((other) => isSamePlace(box, other))) {
        this.state.addPieces(kind, [{ ...region, path }]);
        added++;
      }
    }
    this.search.set({ source, added });
  }

  start(mode: PieceToolMode): void {
    this.source.set(this.state.source());
    this._hits.set([]);
    this._mode.set(mode);
  }

  /** Rayo del ratón, en unidades del STL. */
  pick(origin: Parameters<Skin['raycast']>[0], direction: Parameters<Skin['raycast']>[1]): void {
    const hit = this.skin()?.raycast(origin, direction);
    if (hit) {
      this._hits.update((hits) => (this.mode() === 'draw' ? [...hits, hit] : [hit]));
    }
  }

  undoPoint(): void {
    this._hits.update((hits) => hits.slice(0, -1));
  }

  /** Añade la zona y, si está a un lado del coche, también su simétrica. */
  add(): void {
    const region = this.region();
    const skin = this.skin();
    if (!region || !skin) {
      return;
    }
    const mirrored = mirrorRegion(region, this.state.lengthAxis());
    this.state.addPieces(
      this.kind(),
      [region, ...(mirrored ? [mirrored] : [])].map((r) => ({ ...r, path: skin.pathOf(r) })),
    );
    this._hits.set([]);
  }
}

/** Caja que encierra un contorno, y su centro. */
function boxOf(path: readonly Vec3[]) {
  const box = new Box3().setFromPoints(path.map(({ x, y, z }) => new Vector3(x, y, z)));
  return { box, center: box.getCenter(new Vector3()) };
}

/** Si una de las dos zonas tiene su centro dentro de la otra. */
function isSamePlace(a: ReturnType<typeof boxOf>, b: ReturnType<typeof boxOf>): boolean {
  return a.box.containsPoint(b.center) || b.box.containsPoint(a.center);
}
