import { Component, DOCUMENT, afterRenderEffect, computed, inject } from '@angular/core';
import { StateService } from '../../core/services/state.service';
import { TutorialService } from '../../core/services/tutorial.service';
import { TUTORIAL_STEPS } from './tutorial-steps';

/** Tarjeta que guía paso a paso y señala en el panel el apartado del que habla. */
@Component({
  selector: 'app-tutorial',
  template: `
    @if (step(); as step) {
      <section aria-labelledby="tutorial-titulo">
        <header>
          <span class="count">Paso {{ index() + 1 }} de {{ steps.length }}</span>
          <button type="button" class="plain" (click)="tutorial.close()">Cerrar</button>
        </header>
        <progress [value]="index() + 1" [max]="steps.length" aria-hidden="true"></progress>
        <div aria-live="polite">
          <h2 id="tutorial-titulo">{{ step.title }}</h2>
          @for (line of step.text; track line) {
            <p>{{ line }}</p>
          }
          @if (tip(); as tip) {
            <p class="tip">{{ tip }}</p>
          }
        </div>
        <footer>
          <button type="button" [disabled]="index() === 0" (click)="tutorial.goTo(index() - 1)">
            Anterior
          </button>
          @if (index() < steps.length - 1) {
            <button
              type="button"
              class="next"
              [disabled]="!state.source()"
              (click)="tutorial.goTo(index() + 1)"
            >
              Siguiente
            </button>
          } @else {
            <button type="button" class="next" (click)="tutorial.close()">Terminar</button>
          }
        </footer>
      </section>
    }
  `,
  styleUrl: './tutorial.scss',
})
export class Tutorial {
  protected readonly state = inject(StateService);
  protected readonly tutorial = inject(TutorialService);
  protected readonly steps = TUTORIAL_STEPS;
  /** Sin coche abierto solo tiene sentido el primer paso. */
  protected readonly index = computed(() =>
    this.state.source() ? (this.tutorial.step() ?? 0) : 0,
  );
  protected readonly step = computed(() =>
    this.tutorial.step() === null ? null : TUTORIAL_STEPS[this.index()],
  );
  protected readonly tip = computed(() => this.step()?.tip?.(this.state) ?? null);

  constructor() {
    const document = inject(DOCUMENT);
    afterRenderEffect((onCleanup) => {
      const target = this.step()?.target;
      const element = target ? document.getElementById(target) : null;
      if (!element) {
        return;
      }
      if (element instanceof HTMLDetailsElement) {
        element.open = true; // Cierra el que estuviera abierto.
      }
      element.classList.add('tutorial-target');
      element.scrollIntoView({ block: 'nearest' });
      onCleanup(() => element.classList.remove('tutorial-target'));
    });
  }
}
