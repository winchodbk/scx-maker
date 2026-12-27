import { Component } from '@angular/core';
import { ControlPanel } from './features/control-panel/control-panel';
import { Tutorial } from './features/tutorial/tutorial';
import { Viewport3d } from './features/viewport-3d/viewport-3d';

@Component({
  selector: 'app-root',
  imports: [ControlPanel, Tutorial, Viewport3d],
  template: `
    <app-control-panel />
    <main>
      <app-viewport-3d />
      <app-tutorial />
    </main>
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: 340px minmax(0, 1fr);
      height: 100dvh;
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
        grid-template-rows: 45dvh minmax(0, 1fr);
      }

      main {
        order: -1;
      }
    }
  `,
})
export class App {}
