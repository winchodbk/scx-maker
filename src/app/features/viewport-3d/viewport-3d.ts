import { Component, ElementRef, afterNextRender, inject } from '@angular/core';
import { SceneService } from '../../core/services/scene.service';
import { StateService } from '../../core/services/state.service';

@Component({
  selector: 'app-viewport-3d',
  template: `
    @if (!state.source()) {
      <p class="hint">Carga un archivo STL para empezar</p>
    } @else {
      <button type="button" (click)="scene.fitView()">Encuadrar</button>
    }
  `,
  styleUrl: './viewport-3d.scss',
})
export class Viewport3d {
  protected readonly state = inject(StateService);
  protected readonly scene = inject(SceneService);

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() => this.scene.attach(host));
  }
}
