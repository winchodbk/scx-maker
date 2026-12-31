import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, linkedSignal } from '@angular/core';
import {
  type Axis,
  type AxleName,
  type GizmoTarget,
  type LengthAxis,
  WHEEL_MOUNTS,
  type WheelMount,
} from '../../core/models/car.model';
import { MOTORS, type PartsProfile } from '../../core/models/chassis.model';
import { EXAMPLES } from '../../core/models/example.model';
import { type ExportKind, PIECE_KINDS, type PieceKind } from '../../core/models/piece.model';
import {
  FIGURES,
  type FigureKind,
  GUIDE_STYLES,
  type GuideStyle,
} from '../../core/models/extras.model';
import { RIM_STYLES, type RimStyle } from '../../core/models/rim.model';
import { EditorService } from '../../core/services/editor.service';
import { PieceToolService, type PieceToolMode } from '../../core/services/piece-tool.service';
import { StateService } from '../../core/services/state.service';
import { TutorialService } from '../../core/services/tutorial.service';
import { LengthFinder } from '../length-finder/length-finder';
import { SliderField } from '../../shared/slider-field/slider-field';

const PRESETS: readonly number[] = [32, 24, 43];

@Component({
  selector: 'app-control-panel',
  imports: [DecimalPipe, LengthFinder, SliderField],
  templateUrl: './control-panel.html',
  styleUrl: './control-panel.scss',
})
export class ControlPanel {
  protected readonly state = inject(StateService);
  protected readonly editor = inject(EditorService);
  protected readonly tool = inject(PieceToolService);
  protected readonly tutorial = inject(TutorialService);

  protected readonly examples = EXAMPLES;
  protected readonly presets = PRESETS;
  protected readonly axes: readonly Axis[] = ['x', 'y', 'z'];
  protected readonly axles: readonly { name: AxleName; label: string }[] = [
    { name: 'front', label: 'Eje delantero' },
    { name: 'rear', label: 'Eje trasero' },
  ];
  protected readonly mounts = WHEEL_MOUNTS;
  protected readonly motors = MOTORS;
  protected readonly kinds = PIECE_KINDS;
  protected readonly exports: readonly { value: ExportKind; label: string }[] = [
    { value: 'body', label: 'Carrocería' },
    ...PIECE_KINDS.map(({ value, plural }) => ({ value, label: plural })),
    { value: 'chassis', label: 'Chasis' },
    { value: 'rim', label: 'Llantas' },
    { value: 'guide', label: 'Guía' },
    { value: 'interior', label: 'Interior' },
    { value: 'driver', label: 'Figura' },
  ];
  /** A partir de aquí la espera se nota y conviene avisar. */
  protected readonly slowTriangles = 500_000;
  protected readonly rimStyles = RIM_STYLES;
  protected readonly guideStyles = GUIDE_STYLES;
  protected readonly figures = FIGURES;
  protected readonly driverSides = [
    { value: 'left', label: 'Volante a la izquierda' },
    { value: 'right', label: 'Volante a la derecha' },
  ] as const;
  protected readonly parts: readonly { key: keyof PartsProfile; label: string }[] = [
    { key: 'axleHole', label: 'Agujero del eje' },
    { key: 'guideHole', label: 'Agujero de la guía' },
    { key: 'guidePostLength', label: 'Largo del vástago de la guía' },
    { key: 'guideSeatHeight', label: 'Altura del apoyo de la guía' },
    { key: 'motorLength', label: 'Largo del motor' },
    { key: 'motorWidth', label: 'Ancho del motor' },
    { key: 'motorHeight', label: 'Alto del motor' },
    { key: 'motorClearance', label: 'Holgura del motor' },
    { key: 'crownDiameter', label: 'Diámetro de la corona' },
    { key: 'crownSlotWidth', label: 'Ancho de ranura de corona' },
    { key: 'frontTyreDiameter', label: 'Rueda delantera, diámetro' },
    { key: 'rearTyreDiameter', label: 'Rueda trasera, diámetro' },
    { key: 'tyreWidth', label: 'Ancho de las ruedas' },
    { key: 'frontRimDiameter', label: 'Llanta delantera, diámetro' },
    { key: 'rearRimDiameter', label: 'Llanta trasera, diámetro' },
    { key: 'rimWidth', label: 'Ancho de la llanta' },
    { key: 'rimAxleHole', label: 'Agujero de la llanta' },
    { key: 'screwDiameter', label: 'Rosca del tornillo' },
    { key: 'guidePostDiameter', label: 'Vástago de la guía, diámetro' },
    { key: 'guideBladeLength', label: 'Largo de la pala' },
    { key: 'guideBladeDepth', label: 'Profundidad de la pala' },
    { key: 'guideBladeThickness', label: 'Grosor de la pala' },
    { key: 'magnetLength', label: 'Imán, a lo ancho del coche' },
    { key: 'magnetWidth', label: 'Imán, a lo largo del coche' },
    { key: 'magnetThickness', label: 'Imán, grosor' },
    { key: 'ledDiameter', label: 'Diámetro del LED' },
  ];
  protected readonly gizmoOptions: readonly { value: GizmoTarget; label: string }[] = [
    { value: 'none', label: 'Nada' },
    { value: 'car', label: 'Coche' },
    { value: 'front', label: 'Eje delantero' },
    { value: 'rear', label: 'Eje trasero' },
  ];

  protected readonly customScale = linkedSignal(
    () => !PRESETS.includes(this.state.scale().denominator),
  );
  protected readonly archesTooNarrow = computed(() => {
    const { front, rear } = this.state.wheels();
    return [front, rear].some(
      ({ mount, width }) => mount === 'arch' && width <= this.state.carWidth(),
    );
  });
  protected readonly hasGlass = computed(() =>
    this.state.pieces().some(({ kind }) => kind === 'glass'),
  );
  /** Posición en la lista del motor elegido, o -1 si las medidas son otras. */
  protected readonly motor = computed(() => {
    const profile = this.state.partsProfile();
    return MOTORS.findIndex(
      (motor) =>
        motor.motorLength === profile.motorLength &&
        motor.motorWidth === profile.motorWidth &&
        motor.motorHeight === profile.motorHeight,
    );
  });

  protected loadFile(event: Event): void {
    const field = event.target as HTMLInputElement;
    const file = field.files?.[0];
    field.value = ''; // Permite volver a elegir el mismo archivo.
    if (file) {
      void this.editor.loadFile(file);
    }
  }

  protected setRealLength(event: Event): void {
    const field = event.target as HTMLInputElement;
    if (field.value === '' && !field.validity.badInput) {
      this.state.updateScale({ realLengthMm: null });
    } else if (field.valueAsNumber > 0) {
      this.state.updateScale({ realLengthMm: field.valueAsNumber });
    } else {
      field.value = String(this.state.scale().realLengthMm ?? '');
    }
  }

  protected selectScale(event: Event): void {
    const { value } = event.target as HTMLSelectElement;
    if (value === 'custom') {
      this.customScale.set(true);
    } else {
      this.state.updateScale({ denominator: Number(value) });
      this.customScale.set(false);
    }
  }

  protected setDenominator(event: Event): void {
    const field = event.target as HTMLInputElement;
    if (field.valueAsNumber > 0) {
      this.state.updateScale({ denominator: field.valueAsNumber });
      this.customScale.set(true);
    } else {
      field.value = String(this.state.scale().denominator);
    }
  }

  protected removePiece(id: number): void {
    this.state.highlighted.set(null);
    this.state.removePiece(id);
  }

  protected setPieceKind(id: number, event: Event): void {
    this.state.setPieceKind(id, (event.target as HTMLSelectElement).value as PieceKind);
  }

  protected startTool(mode: PieceToolMode, kind: PieceKind): void {
    this.state.gizmo.set('none'); // El gizmo capturaría los clics.
    this.tool.kind.set(kind);
    this.tool.start(mode);
  }

  protected setMount(axle: AxleName, event: Event): void {
    this.state.setMount(axle, (event.target as HTMLSelectElement).value as WheelMount);
  }

  protected setMotor(event: Event): void {
    const motor = MOTORS[Number((event.target as HTMLSelectElement).value)];
    if (motor) {
      const { motorLength, motorWidth, motorHeight } = motor;
      this.state.updateParts({ motorLength, motorWidth, motorHeight });
    }
  }

  protected setRimStyle(event: Event): void {
    const { value } = event.target as HTMLSelectElement;
    this.state.setRimStyle(value === '' ? null : (value as RimStyle));
  }

  protected setFigure(event: Event): void {
    const figure = (event.target as HTMLSelectElement).value as FigureKind;
    this.state.updateExtras({ figure });
  }

  protected setGuide(event: Event): void {
    const { value } = event.target as HTMLSelectElement;
    this.state.updateExtras({ guide: value === '' ? null : (value as GuideStyle) });
  }

  protected startOver(): void {
    if (confirm('Se perderán los ajustes y las piezas de este coche. ¿Empezar de cero?')) {
      void this.editor.startOver();
    }
  }

  protected setPart(key: keyof PartsProfile, event: Event): void {
    const field = event.target as HTMLInputElement;
    if (field.valueAsNumber > 0) {
      this.state.updateParts({ [key]: field.valueAsNumber });
    } else {
      field.value = String(this.state.partsProfile()[key]);
    }
  }

  protected has(kind: ExportKind): boolean {
    const pieces = this.state.result()?.pieces ?? [];
    return kind === 'body' || pieces.some((piece) => piece.kind === kind);
  }

  protected setColor(kind: ExportKind, event: Event): void {
    this.state.setColor(kind, (event.target as HTMLInputElement).value);
  }

  protected readonly rimLabel = computed(
    () => RIM_STYLES.find(({ value }) => value === this.state.rimStyle())?.label ?? 'Ninguna',
  );

  /** Al cerrar el apartado, el ratón vuelve a servir solo para girar la vista. */
  protected stopOnClose(event: Event): void {
    if (!(event.target as HTMLDetailsElement).open) {
      this.tool.start('off');
      this.state.gizmo.set('none');
    }
  }

  protected isChecked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  protected setLengthAxis(event: Event): void {
    this.state.setLengthAxis((event.target as HTMLSelectElement).value as LengthAxis);
  }
}
