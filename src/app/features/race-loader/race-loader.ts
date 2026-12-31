import {
  afterNextRender,
  Component,
  computed,
  type ElementRef,
  inject,
  viewChildren,
} from '@angular/core';
import { StateService } from '../../core/services/state.service';
import { lanePath, lapPoints } from './infinity-track';

const LANE = 6;
/** Carril y duración de la vuelta de cada coche, en ms. */
const CARS = [
  { lane: -LANE, lap: 2600, color: '#ff8a3d' },
  { lane: LANE, lap: 3100, color: '#4da3ff' },
];

const TEXTS = {
  idle: '',
  loading: 'Leyendo el modelo…',
  searching: 'Buscando lunas y luces…',
  cutting: 'Fabricando tu coche… puede tardar un minuto',
  exporting: 'Preparando los archivos…',
};

/** Circuito en forma de infinito con dos coches dando vueltas. */
@Component({
  selector: 'app-infinity-circuit',
  template: `
    <svg viewBox="0 0 320 150" aria-hidden="true">
      <path class="kerb" [attr.d]="center" />
      <path class="road" [attr.d]="center" />
      @for (path of lanes; track $index) {
        <path class="rail" [attr.d]="path" />
        <path class="slot" [attr.d]="path" />
      }
    </svg>
    @for (car of cars; track car.lane) {
      <span #car class="car" [style.--paint]="car.color"></span>
    }
  `,
  styleUrl: './race-loader.scss',
})
export class InfinityCircuit {
  protected readonly center = lanePath(0);
  protected readonly lanes = CARS.map(({ lane }) => lanePath(lane));
  protected readonly cars = CARS;
  private readonly elements = viewChildren<ElementRef<HTMLElement>>('car');

  constructor() {
    afterNextRender(() => {
      const isStill = matchMedia('(prefers-reduced-motion: reduce)').matches;
      // Solo se anima `transform`: así los coches no se paran aunque la página esté ocupada.
      this.elements().forEach(({ nativeElement }, i) => {
        const { lane, lap } = CARS[i];
        const frames = lapPoints(lane, 90).map(({ x, y, heading }) => ({
          transform: `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) rotate(${heading.toFixed(4)}rad)`,
        }));
        const run = nativeElement.animate(frames, { duration: lap, iterations: Infinity });
        if (isStill) run.pause();
      });
    });
  }
}

/** Animación sobre la escena mientras hay un trabajo en marcha. */
@Component({
  selector: 'app-race-loader',
  imports: [InfinityCircuit],
  template: `
    @if (state.busy() !== 'idle') {
      <div class="card">
        <app-infinity-circuit />
        <p role="status">{{ text() }}</p>
      </div>
    }
  `,
  styleUrl: './race-loader.scss',
})
export class RaceLoader {
  protected readonly state = inject(StateService);
  protected readonly text = computed(() => TEXTS[this.state.busy()]);
}
