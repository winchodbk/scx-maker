import { Injectable, effect, inject, signal } from '@angular/core';
import { strFromU8, strToU8, unzipSync, zipSync } from 'three/addons/libs/fflate.module.js';
import type { Preferences, ProjectSettings } from '../models/project.model';
import { StateService } from './state.service';

const PREFIX = 'scx-maker:';
const PREFERENCES = `${PREFIX}preferencias`;
const CAR = `${PREFIX}coche:`;
const INDEX = `${PREFIX}recientes`;
/** Coches cuyos ajustes se recuerdan; el almacén del navegador ronda los 5 MB. */
const MAX_CARS = 12;
const SAVE_DELAY = 600;
/** Unos 2 millones de triángulos en STL binario: con 1,5 ya se tarda más de un minuto. */
export const MAX_FILE_MB = 100;
const MAX_BYTES = MAX_FILE_MB * 1e6;

const MODEL_FILE = 'modelo.stl';
const SETTINGS_FILE = 'ajustes.json';

export interface OpenedFile {
  readonly name: string;
  readonly stl: ArrayBuffer;
  /** Solo si se abrió un proyecto. */
  readonly settings: ProjectSettings | null;
}

/**
 * Recuerda los ajustes de cada STL en el navegador y los empaqueta con el modelo en un
 * archivo de proyecto (.scx, un ZIP) para llevarlos a otro equipo.
 */
@Injectable({ providedIn: 'root' })
export class ProjectService {
  private readonly state = inject(StateService);
  private readonly file = signal<OpenedFile | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    const preferences = read<Preferences>(PREFERENCES);
    if (preferences) {
      this.state.applyPreferences(preferences);
    }
    effect(() => {
      const file = this.file();
      const settings = this.state.settings();
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.remember(file, settings), SAVE_DELAY);
    });
  }

  /** Lee un STL suelto o un proyecto. */
  async open(file: File): Promise<OpenedFile> {
    checkSize(file.size); // Antes de leerlo, para no llenar la memoria.
    const data = await file.arrayBuffer();
    if (!/\.scx$/i.test(file.name)) {
      return { name: file.name, stl: data, settings: null };
    }
    try {
      let modelSize = 0;
      const files = unzipSync(new Uint8Array(data), {
        filter: ({ name, originalSize }) => {
          if (name === MODEL_FILE) modelSize = originalSize;
          return originalSize <= MAX_BYTES;
        },
      });
      checkSize(modelSize);
      const { name, settings } = JSON.parse(strFromU8(files[SETTINGS_FILE])) as {
        name: string;
        settings: ProjectSettings;
      };
      if (!isUsable(settings)) throw new Error();
      return { name: String(name), stl: files[MODEL_FILE].slice().buffer, settings };
    } catch (error) {
      if (error instanceof FileTooBigError) throw error;
      throw new Error('El proyecto está dañado o es de otra versión de la aplicación.');
    }
  }

  /** Ajustes guardados la última vez que se abrió este mismo modelo. */
  recall(file: OpenedFile): ProjectSettings | null {
    const settings = read<ProjectSettings>(CAR + fingerprint(file));
    return settings && isUsable(settings) ? settings : null;
  }

  /** A partir de aquí, los cambios se guardan como ajustes de este archivo. */
  track(file: OpenedFile | null): void {
    this.file.set(file);
  }

  /** Archivo .scx con el modelo y sus ajustes, o `null` si no hay coche. */
  pack(): { readonly blob: Blob; readonly name: string } | null {
    const file = this.file();
    if (!file) {
      return null;
    }
    const settings = JSON.stringify({ name: file.name, settings: this.state.settings() });
    const data = zipSync({
      [MODEL_FILE]: new Uint8Array(file.stl),
      [SETTINGS_FILE]: strToU8(settings),
    }) as Uint8Array<ArrayBuffer>;
    return {
      blob: new Blob([data], { type: 'application/zip' }),
      name: `${file.name.replace(/\.stl$/i, '')}.scx`,
    };
  }

  private remember(file: OpenedFile | null, settings: ProjectSettings): void {
    const { withChassis, rimStyle, partsProfile, colors, extras } = settings;
    write(PREFERENCES, { withChassis, rimStyle, partsProfile, colors, extras });
    if (!file) {
      return;
    }
    const id = fingerprint(file);
    const recent = [id, ...(read<string[]>(INDEX) ?? []).filter((other) => other !== id)];
    recent.splice(MAX_CARS).forEach((old) => localStorage.removeItem(CAR + old));
    // Si no cabe, se olvida el coche más antiguo y se reintenta.
    while (!write(CAR + id, settings) && recent.length > 1) {
      localStorage.removeItem(CAR + recent.pop());
    }
    write(INDEX, recent);
  }
}

class FileTooBigError extends Error {}

function checkSize(bytes: number): void {
  if (bytes > MAX_BYTES) {
    throw new FileTooBigError(
      `El modelo ocupa ${Math.ceil(bytes / 1e6)} MB y el máximo es ${MAX_FILE_MB} MB. ` +
        'Ábrelo en tu laminador, usa la opción «Simplificar modelo», expórtalo como STL y vuelve a probar.',
    );
  }
}

/** Identifica un modelo por su contenido (FNV-1a de una muestra) y su tamaño. */
function fingerprint({ stl }: OpenedFile): string {
  const bytes = new Uint8Array(stl);
  const step = Math.max(1, Math.floor(bytes.length / 20_000));
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += step) {
    hash = Math.imul(hash ^ bytes[i], 0x01000193);
  }
  return `${bytes.length}-${(hash >>> 0).toString(16)}`;
}

function isUsable(settings: ProjectSettings): boolean {
  return (
    settings?.version === 1 &&
    Array.isArray(settings.pieces) &&
    Array.isArray(settings.turns) &&
    Number.isFinite(settings.wheels?.front?.position) &&
    Number.isFinite(settings.wheels?.rear?.position) &&
    Number.isFinite(settings.shell?.thickness) &&
    settings.scale?.denominator > 0
  );
}

function read<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null; // Sin almacén o con datos ilegibles se empieza de cero.
  }
}

function write(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
