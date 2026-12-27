import { Injectable, signal } from '@angular/core';

const SEEN = 'scx-maker:tutorial';

/** Paso del tutorial que se está viendo; se ofrece solo la primera vez. */
@Injectable({ providedIn: 'root' })
export class TutorialService {
  private readonly _step = signal<number | null>(wasSeen() ? null : 0);
  readonly step = this._step.asReadonly();

  open(): void {
    this._step.set(0);
  }

  goTo(step: number): void {
    this._step.set(step);
  }

  close(): void {
    this._step.set(null);
    try {
      localStorage.setItem(SEEN, '1');
    } catch {
      // Sin almacén, se volverá a ofrecer la próxima vez.
    }
  }
}

function wasSeen(): boolean {
  try {
    return localStorage.getItem(SEEN) !== null;
  } catch {
    return false;
  }
}
