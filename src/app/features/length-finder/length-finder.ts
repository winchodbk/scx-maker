import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import type { CarSpec, CarSpecSearch } from '../../core/models/car-spec.model';
import type { CarSource } from '../../core/models/car.model';
import { CarSpecsService } from '../../core/services/car-specs.service';
import { StateService } from '../../core/services/state.service';

/** Diferencia entre la distancia entre ejes del modelo y la real que merece un aviso. */
const WHEELBASE_TOLERANCE = 0.04;

/** Busca en internet la longitud del coche real y la pone en la escala. */
@Component({
  selector: 'app-length-finder',
  imports: [DecimalPipe],
  templateUrl: './length-finder.html',
  styleUrl: './length-finder.scss',
})
export class LengthFinder {
  private readonly specs = inject(CarSpecsService);
  protected readonly state = inject(StateService);

  protected readonly searching = signal(false);
  protected readonly result = signal<(CarSpecSearch & { withYear: boolean }) | null>(null);
  private readonly picked = signal<{ spec: CarSpec; source: CarSource | null } | null>(null);
  /** El elegido deja de valer si se abre otro coche o se escribe otra longitud. */
  protected readonly chosen = computed(() => {
    const picked = this.picked();
    return picked?.source === this.state.source() &&
      picked?.spec.lengthMm === this.state.scale().realLengthMm
      ? picked!.spec
      : null;
  });
  /** Distancia entre ejes del modelo a tamaño real, si no cuadra con la del coche. */
  protected readonly mismatch = computed(() => {
    const real = this.chosen()?.wheelbaseMm;
    const model = this.state.wheelbase() * this.state.scale().denominator;
    return real && Math.abs(model / real - 1) > WHEELBASE_TOLERANCE ? { real, model } : null;
  });

  protected async search(event: Event, text: string, year: number): Promise<void> {
    event.preventDefault();
    if (this.searching() || text.trim() === '') {
      return;
    }
    this.searching.set(true);
    this.result.set(null);
    const withYear = Number.isFinite(year);
    const found = await this.specs.search(text, withYear ? year : null);
    this.result.set({ ...found, withYear });
    this.searching.set(false);
  }

  protected pick(spec: CarSpec): void {
    this.state.updateScale({ realLengthMm: spec.lengthMm });
    this.picked.set({ spec, source: this.state.source() });
  }
}
