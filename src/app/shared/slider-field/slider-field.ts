import { Component, booleanAttribute, computed, input, output } from '@angular/core';

/** Slider con campo numérico: el slider es rápido y el campo admite valores fuera de rango. */
@Component({
  selector: 'app-slider-field',
  template: `
    <label>
      <span>{{ label() }}</span>
      <input type="number" step="0.1" [value]="shown()" (change)="commit($event)" />
      <span class="unit">{{ unit() }}</span>
    </label>
    <input
      type="range"
      step="0.1"
      [attr.aria-label]="label()"
      [min]="min()"
      [max]="max()"
      [value]="shown()"
      (input)="commit($event)"
    />
  `,
  styleUrl: './slider-field.scss',
})
export class SliderField {
  readonly label = input.required<string>();
  readonly value = input.required<number>();
  readonly min = input.required<number>();
  readonly max = input.required<number>();
  readonly unit = input('mm');
  /** Si es true, los valores deben ser mayores que cero. */
  readonly positive = input(false, { transform: booleanAttribute });
  readonly valueChange = output<number>();

  protected readonly shown = computed(() => this.value().toFixed(1));

  protected commit(event: Event): void {
    const field = event.target as HTMLInputElement;
    const value = field.valueAsNumber;
    if (Number.isFinite(value) && (!this.positive() || value > 0)) {
      this.valueChange.emit(value);
    } else {
      field.value = this.shown();
    }
  }
}
