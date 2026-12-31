import { Component } from '@angular/core';
import { ControlPanel } from './features/control-panel/control-panel';
import { RaceLoader } from './features/race-loader/race-loader';
import { Tutorial } from './features/tutorial/tutorial';
import { Viewport3d } from './features/viewport-3d/viewport-3d';

@Component({
  selector: 'app-root',
  imports: [ControlPanel, RaceLoader, Tutorial, Viewport3d],
  template: `
    <app-control-panel />
    <div class="kerb"></div>
    <main>
      <app-viewport-3d />
      <app-race-loader />
      <app-tutorial />
    </main>
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: 400px 10px minmax(0, 1fr);
      height: 100dvh;
    }

    /* Piano rojo y blanco entre el menú y la escena. */
    .kerb {
      background: repeating-linear-gradient(
        var(--along, 180deg),
        #e8eaee 0 18px,
        #d8433b 18px 36px
      );
    }

    main {
      position: relative;
      min-height: 0;
    }

    app-viewport-3d {
      height: 100%;
    }

    @media (max-width: 760px) {
      :host {
        grid-template-columns: minmax(0, 1fr);
        grid-template-rows: 45dvh 8px minmax(0, 1fr);
      }

      main {
        order: -2;
      }

      .kerb {
        --along: 90deg;
        order: -1;
      }
    }
  `,
})
export class App {}
