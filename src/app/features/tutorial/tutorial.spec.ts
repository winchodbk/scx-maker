import { TestBed } from '@angular/core/testing';
import { BoxGeometry } from 'three';
import { StateService } from '../../core/services/state.service';
import { ControlPanel } from '../control-panel/control-panel';
import { Tutorial } from './tutorial';
import { TUTORIAL_STEPS } from './tutorial-steps';

describe('tutorial', () => {
  beforeEach(() => localStorage.clear());

  it('se ofrece la primera vez y no avanza sin coche', async () => {
    const fixture = TestBed.createComponent(Tutorial);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const button = (text: string) =>
      [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
    expect(root.textContent).toContain('Paso 1 de');
    expect(button('Siguiente').disabled).toBe(true);

    TestBed.inject(StateService).loadCar('coche.stl', new BoxGeometry(140, 40, 60));
    await fixture.whenStable();
    button('Siguiente').click();
    await fixture.whenStable();
    expect(root.textContent).toContain('Paso 2 de');
    button('Cerrar').click();
    await fixture.whenStable();
    expect(root.querySelector('section')).toBeNull();
    expect(localStorage.getItem('scx-maker:tutorial')).not.toBeNull();
  });

  it('cada paso señala un apartado que existe', async () => {
    TestBed.inject(StateService).loadCar('coche.stl', new BoxGeometry(140, 40, 60));
    const fixture = TestBed.createComponent(ControlPanel);
    await fixture.whenStable();
    for (const { target } of TUTORIAL_STEPS) {
      if (target) expect(fixture.nativeElement.querySelector(`#${target}`), target).not.toBeNull();
    }
  });
});
