import { Injectable, inject } from '@angular/core';
import { buildFitTest } from '../geometry/chassis';
import { buildGuide, placeGuide } from '../geometry/guide';
import { bakePlacement, geometryFromPositions } from '../geometry/mesh.utils';
import { arrangeForPrinting, layOutForPrinting } from '../geometry/print-layout';
import { buildTestRim, buildWheels } from '../geometry/rims';
import { placeRegion } from '../geometry/skin';
import type { ExampleCar } from '../models/example.model';
import type { BusyState } from '../models/car.model';
import {
  type BuiltPiece,
  type ExportKind,
  FILAMENT_FIT,
  type PartKind,
} from '../models/piece.model';
import { GeometryCsgService } from './geometry-csg.service';
import { PieceToolService } from './piece-tool.service';
import { ProjectService } from './project.service';
import { StateService } from './state.service';
import { StlIoService } from './stl-io.service';

const FILE_SUFFIX = {
  all: 'completo',
  body: 'carroceria',
  glass: 'lunas',
  headlight: 'faros',
  taillight: 'pilotos',
  indicator: 'intermitentes',
  grille: 'rejillas',
  chassis: 'chasis',
  guide: 'guia',
  interior: 'interior',
  driver: 'piloto-figura',
  rim: 'llantas',
} as const;

/** Piezas que pueden llevar un LED detrás. */
const LAMPS: readonly PartKind[] = ['headlight', 'taillight', 'indicator'];

/** Casos de uso de la aplicación: coordina estado, lectura/escritura y CSG. */
@Injectable({ providedIn: 'root' })
export class EditorService {
  private readonly state = inject(StateService);
  private readonly stl = inject(StlIoService);
  private readonly csg = inject(GeometryCsgService);
  private readonly pieceTool = inject(PieceToolService);
  private readonly project = inject(ProjectService);

  loadFile(file: File): Promise<void> {
    return this.run('loading', () => this.open(file));
  }

  /** Abre uno de los coches que trae la aplicación. */
  loadExample({ file, realLengthMm, figure }: ExampleCar): Promise<void> {
    return this.run('loading', async () => {
      const response = await fetch(`ejemplos/${file}`).catch(() => null);
      if (!response?.ok) {
        throw new Error('No se ha podido descargar el coche de ejemplo.');
      }
      await this.open(new File([await response.blob()], file), realLengthMm);
      if (!this.state.restored()) {
        this.state.updateExtras({ figure });
      }
    });
  }

  private async open(file: File, realLengthMm?: number): Promise<void> {
    const opened = await this.project.open(file);
    const geometry = this.stl.parse(opened.stl);
    this.project.track(null); // Los cambios de la carga no son del coche anterior.
    this.state.loadCar(opened.name, geometry);
    const settings = opened.settings ?? this.project.recall(opened);
    if (settings) {
      this.state.restore(settings);
    } else if (realLengthMm) {
      this.state.updateScale({ realLengthMm });
    }
    this.state.restored.set(settings !== null);
    this.project.track(opened);
  }

  /** Olvida lo guardado de este coche y vuelve a la detección automática. */
  startOver(): Promise<void> {
    return this.run('loading', async () => {
      this.state.reload();
      this.state.restored.set(false);
    });
  }

  /** Reconoce lunas, luces y parrilla y las añade a las ya marcadas. */
  findPieces(): Promise<void> {
    return this.run('searching', async () => this.pieceTool.findAll());
  }

  saveProject(): void {
    const project = this.project.pack();
    if (project) {
      this.stl.save(project.blob, project.name);
    }
  }

  buildModel(): Promise<void> {
    return this.run('cutting', async () => {
      const source = this.state.source();
      if (!source) {
        return;
      }
      const factor = this.state.factor();
      const position = this.state.carPosition();
      const extras = this.state.extras();
      const pieces = this.state.pieces().map((piece) => ({
        kind: piece.kind,
        name: piece.name,
        region: placeRegion(piece, factor, position),
      }));
      const result = await this.csg.buildModel({
        body: bakePlacement(source.geometry, factor, position),
        tools: this.state.cutTools(),
        hollow: this.state.hollow(),
        rebuild: this.state.shell().rebuild,
        pieces: pieces.map(({ region }) => region),
        fit: FILAMENT_FIT,
        chassis: this.state.chassis(),
        interior: this.state.interior(),
        led: extras.leds
          ? {
              diameter: this.state.partsProfile().ledDiameter,
              pieces: pieces.flatMap(({ kind }, i) => (LAMPS.includes(kind) ? [i] : [])),
            }
          : null,
      });
      if (result.body.length === 0) {
        throw new Error('El corte ha eliminado toda la carrocería. Revisa las medidas.');
      }
      const warnings = [...result.warnings];
      const parts: BuiltPiece[] = [];
      result.pieces.forEach((positions, i) => {
        const { kind, name, region } = pieces[i];
        if (positions.length === 0) {
          warnings.push(`${name}: no ha quedado material. Quítala y vuelve a generar.`);
        } else {
          const geometry = geometryFromPositions(positions);
          parts.push({ kind, name, geometry, printUp: region.frame.n });
        }
      });
      if (result.chassis) {
        parts.push({
          kind: 'chassis',
          name: 'Chasis',
          geometry: geometryFromPositions(result.chassis),
          printUp: { x: 0, y: 1, z: 0 },
        });
      }
      if (result.interior) {
        const { tray, driver } = result.interior;
        const isPair = extras.figure === 'rallyPair' && !this.state.openWheels();
        const upright = { printUp: { x: 0, y: 1, z: 0 } };
        if (tray.length > 0) {
          parts.push({
            kind: 'interior',
            name: 'Interior',
            geometry: geometryFromPositions(tray),
            ...upright,
          });
        }
        if (driver) {
          const geometry = geometryFromPositions(driver);
          parts.push({
            kind: 'driver',
            name: isPair ? 'Piloto y copiloto' : 'Piloto',
            geometry,
            ...upright,
          });
        }
      }
      const mechanics = this.state.mechanics();
      if (extras.guide) {
        parts.push({
          kind: 'guide',
          name: 'Guía',
          geometry: geometryFromPositions(placeGuide(extras.guide, mechanics)),
          // Tumbada de lado: el vástago y la pala salen más resistentes.
          printUp: mechanics.carAxis === 'x' ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 },
        });
      }
      const style = this.state.rimStyle();
      const wheels = style ? buildWheels(style, mechanics) : [];
      wheels.forEach(({ rim, inward }, i) => {
        // Con la cara vista contra la cama no hacen falta soportes.
        parts.push({
          kind: 'rim',
          name: `Llanta ${i < 2 ? 'delantera' : 'trasera'} ${(i % 2) + 1}`,
          geometry: geometryFromPositions(rim),
          printUp: inward,
        });
      });
      this.state.setResult({
        body: geometryFromPositions(result.body),
        pieces: parts,
        tyres: wheels.map(({ tyre }) => geometryFromPositions(tyre)),
        warnings,
      });
    });
  }

  /** Descarga la pieza de prueba con los alojamientos de motor, ejes y guía, una llanta y la guía. */
  exportFitTest(): Promise<void> {
    return this.run('cutting', async () => {
      const profile = this.state.partsProfile();
      const mounts = geometryFromPositions(buildFitTest(profile));
      const guide = geometryFromPositions(
        buildGuide(this.state.extras().guide ?? 'standard', profile),
      );
      const rim = buildTestRim({
        style: this.state.rimStyle() ?? 'five',
        diameter: profile.rearRimDiameter,
        width: profile.rimWidth,
        axleHole: profile.rimAxleHole,
      });
      this.stl.download(
        arrangeForPrinting(
          [mounts],
          [
            { geometry: rim, printUp: { x: 0, y: 1, z: 0 } },
            { geometry: guide, printUp: { x: 1, y: 0, z: 0 } },
          ],
        ),
        'prueba-de-encaje.stl',
      );
    });
  }

  /** Descarga un 3MF con todas las partes separadas, con su nombre y su color. */
  export3mf(): Promise<void> {
    return this.run('exporting', async () => {
      const result = this.state.result();
      if (!result) {
        return;
      }
      const colors = this.state.colors();
      const parts = [{ kind: 'body' as const, name: 'Carrocería' }, ...result.pieces];
      const meshes = layOutForPrinting([result.body], result.pieces);
      this.stl.download3mf(
        parts.map(({ kind, name }, i) => ({ name, color: colors[kind], positions: meshes[i] })),
        `${this.baseName()}.3mf`,
      );
    });
  }

  /** Descarga la carrocería, las piezas de un tipo o todo junto, listo para la cama. */
  exportStl(content: 'all' | ExportKind): void {
    const result = this.state.result();
    if (!result) {
      return;
    }
    const body = content === 'all' || content === 'body' ? [result.body] : [];
    const pieces = result.pieces.filter(({ kind }) => content === 'all' || content === kind);
    this.stl.download(
      arrangeForPrinting(body, pieces),
      `${this.baseName()}_${FILE_SUFFIX[content]}.stl`,
    );
  }

  private baseName(): string {
    const { realLengthMm, denominator } = this.state.scale();
    const base = this.state.source()?.fileName.replace(/\.stl$/i, '') ?? 'coche';
    return realLengthMm === null ? base : `${base}_1-${denominator}`;
  }

  private async run(kind: BusyState, task: () => Promise<void>): Promise<void> {
    if (this.state.busy() !== 'idle') {
      return;
    }
    this.state.busy.set(kind);
    this.state.error.set(null);
    try {
      // Deja que se pinte el estado "ocupado" antes de empezar el trabajo pesado.
      await new Promise((resolve) => setTimeout(resolve, 30));
      await task();
    } catch (error) {
      this.state.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.state.busy.set('idle');
    }
  }
}
