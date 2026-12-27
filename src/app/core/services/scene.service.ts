import { DestroyRef, Injectable, effect, inject } from '@angular/core';
import {
  Box3,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  DirectionalLight,
  DoubleSide,
  GridHelper,
  Group,
  HemisphereLight,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  Sphere,
  SphereGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { createCylinder } from '../geometry/csg';
import type { Vec3 } from '../models/car.model';
import type { CylinderTool } from '../models/csg.model';
import type { ExportKind } from '../models/piece.model';
import { PieceToolService } from './piece-tool.service';
import { StateService } from './state.service';

/** Materiales de cada parte generada; el color lo pone el estado. */
const partMaterial = (roughness: number) =>
  new MeshStandardMaterial({ roughness, side: DoubleSide });
const PART_MATERIALS: Record<ExportKind, MeshStandardMaterial> = {
  body: partMaterial(0.55),
  chassis: partMaterial(0.7),
  glass: new MeshStandardMaterial({
    roughness: 0.15,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  }),
  headlight: partMaterial(0.4),
  taillight: partMaterial(0.4),
  indicator: partMaterial(0.4),
  grille: partMaterial(0.6),
  rim: partMaterial(0.35),
  guide: partMaterial(0.6),
  interior: partMaterial(0.8),
  driver: partMaterial(0.5),
};
const TYRE_MATERIAL = new MeshStandardMaterial({
  color: 0x24272c,
  roughness: 0.9,
  side: DoubleSide,
});
const PENDING_MATERIAL = new MeshBasicMaterial({ color: 0xff4fa3 });

/** Vacía un grupo liberando las geometrías; los materiales son compartidos. */
function clearGroup(group: Object3D): void {
  group.children.forEach((child) => (child as Mesh).geometry.dispose());
  group.clear();
}

function createAxleMesh(color: number): Mesh {
  return new Mesh(
    undefined,
    new MeshBasicMaterial({ color, transparent: true, opacity: 0.45, depthWrite: false }),
  );
}

/**
 * Refleja el estado en la escena de Three.js. No hay bucle continuo: solo se
 * pide un fotograma cuando algo cambia, así que en reposo no consume GPU.
 */
@Injectable({ providedIn: 'root' })
export class SceneService {
  private readonly state = inject(StateService);
  private readonly pieceTool = inject(PieceToolService);

  private readonly canvas = document.createElement('canvas');
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(40, 1, 0.1, 5000);
  private readonly orbit = new OrbitControls(this.camera, this.canvas);
  private readonly gizmo = new TransformControls(this.camera, this.canvas);

  // DoubleSide: los STL con normales invertidas también deben verse.
  private readonly bodyMaterial = new MeshStandardMaterial({
    color: 0xc4cad4,
    roughness: 0.65,
    metalness: 0.05,
    side: DoubleSide,
  });
  private readonly body = new Mesh(new BufferGeometry(), this.bodyMaterial);
  private readonly result = new Mesh(new BufferGeometry(), PART_MATERIALS.body);
  private readonly axles = {
    front: createAxleMesh(0xff8a3d),
    rear: createAxleMesh(0x4da3ff),
  };
  /** Contornos de las lunas y luces; cuelga de `body` para seguir su escala y posición. */
  private readonly outlines = new Group();
  private readonly builtPieces = new Group();
  private readonly basePlane = new Mesh(
    new PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({
      color: 0x57d38c,
      transparent: true,
      opacity: 0.35,
      side: DoubleSide,
      depthWrite: false,
    }),
  );
  private readonly grid = new GridHelper(40, 40, 0x5b6473, 0x2f3540);

  private renderer: WebGLRenderer | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private frame = 0;

  constructor() {
    this.buildScene();
    this.connectControls();
    this.connectPicking();
    this.syncWithState();
    inject(DestroyRef).onDestroy(() => this.detach());
  }

  attach(host: HTMLElement): void {
    try {
      this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: true });
    } catch {
      this.state.error.set('Este navegador no puede iniciar WebGL.');
      return;
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    host.appendChild(this.canvas);
    this.resizeObserver = new ResizeObserver(() => this.resize(host));
    this.resizeObserver.observe(host);
    this.resize(host);
  }

  detach(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.resizeObserver?.disconnect();
    this.renderer?.dispose();
    this.renderer = null;
    this.canvas.remove();
  }

  fitView(): void {
    const target = this.state.result() ? this.result : this.body;
    const sphere = new Box3().setFromObject(target).getBoundingSphere(new Sphere());
    if (sphere.radius <= 0) {
      return;
    }
    const vertical = (this.camera.fov * Math.PI) / 360;
    const horizontal = Math.atan(Math.tan(vertical) * this.camera.aspect);
    const distance = (sphere.radius / Math.sin(Math.min(vertical, horizontal))) * 1.1;
    const direction = this.camera.position.clone().sub(this.orbit.target).normalize();

    this.orbit.target.copy(sphere.center);
    this.camera.position.copy(sphere.center).addScaledVector(direction, distance);
    this.camera.near = distance / 200;
    this.camera.far = distance * 50;
    this.camera.updateProjectionMatrix();
    this.orbit.update();
    this.invalidate();
  }

  private buildScene(): void {
    this.scene.background = new Color(0x15181d);
    this.camera.position.set(130, 90, 150);

    const key = new DirectionalLight(0xffffff, 2);
    key.position.set(0.4, 0.8, 1);
    this.camera.add(key); // Luz solidaria con la cámara: siempre ilumina lo que se mira.

    this.body.add(this.outlines);
    this.scene.add(
      this.camera,
      new HemisphereLight(0xffffff, 0x39404c, 1.4),
      this.grid,
      this.body,
      this.result,
      this.axles.front,
      this.axles.rear,
      this.basePlane,
      this.builtPieces,
      this.gizmo.getHelper(),
    );
  }

  private connectControls(): void {
    this.orbit.enableDamping = true;
    this.orbit.addEventListener('change', () => this.invalidate());
    this.gizmo.addEventListener('change', () => this.invalidate());
    this.gizmo.addEventListener('dragging-changed', ({ value }) => {
      this.orbit.enabled = !value;
    });
    this.gizmo.addEventListener('objectChange', () => {
      const target = this.state.gizmo();
      if (target === 'car') {
        const { x, y, z } = this.body.position;
        this.state.moveCar({ x, y, z });
      } else if (target !== 'none') {
        const { position } = this.axles[target];
        this.state.updateAxle(target, {
          position: position.dot(this.state.forward()),
          height: position.y,
        });
      }
    });
  }

  /** Un clic sin arrastrar señala un punto; arrastrar sigue girando la vista. */
  private connectPicking(): void {
    const start = new Vector2();
    this.canvas.addEventListener('pointerdown', (event) => {
      if (event.button === 0) start.set(event.clientX, event.clientY);
    });
    this.canvas.addEventListener('pointerup', (event) => {
      const moved = start.distanceTo(new Vector2(event.clientX, event.clientY));
      const idle = this.state.busy() === 'idle' && this.pieceTool.mode() !== 'off';
      if (event.button !== 0 || moved > 4 || !idle || this.gizmo.dragging) {
        return;
      }
      const box = this.canvas.getBoundingClientRect();
      const pointer = new Vector2(
        ((event.clientX - box.left) / box.width) * 2 - 1,
        1 - ((event.clientY - box.top) / box.height) * 2,
      );
      const caster = new Raycaster();
      caster.setFromCamera(pointer, this.camera);
      // La piel está en unidades del STL: se lleva el rayo a ese sistema.
      const ray = caster.ray.applyMatrix4(this.body.matrixWorld.clone().invert());
      this.pieceTool.pick(ray.origin, ray.direction);
    });
  }

  private addOutline(path: readonly Vec3[], radius: number, material: Material): void {
    if (path.length < 3) {
      return;
    }
    const curve = new CatmullRomCurve3(
      path.map(({ x, y, z }) => new Vector3(x, y, z)),
      true,
      'centripetal',
    );
    this.outlines.add(
      new Mesh(new TubeGeometry(curve, path.length * 2, radius, 6, true), material),
    );
  }

  private syncWithState(): void {
    effect(() => {
      const source = this.state.source();
      this.replaceGeometry(this.body, source?.geometry);
      this.invalidate();
    });

    effect(() => {
      const { x, y, z } = this.state.carPosition();
      this.body.scale.setScalar(this.state.factor());
      this.body.position.set(x, y, z);
      this.invalidate();
    });

    effect(() => {
      const [front, rear] = this.state.axleTools();
      this.placeAxle(this.axles.front, front);
      this.placeAxle(this.axles.rear, rear);
      this.invalidate();
    });

    effect(() => {
      const { cutBase, baseHeight } = this.state.shell();
      const size = this.state.dimensions();
      const { x, z } = this.state.carPosition();
      this.basePlane.visible = cutBase && size !== null && this.state.result() === null;
      if (size) {
        this.basePlane.position.set(x, baseHeight, z);
        this.basePlane.scale.set(size.x * 1.15, 1, size.z * 1.15);
      }
      this.invalidate();
    });

    effect(() => {
      const colors = this.state.colors();
      for (const kind of Object.keys(colors) as ExportKind[]) {
        PART_MATERIALS[kind].color.set(colors[kind]);
      }
      this.invalidate();
    });

    effect(() => {
      const result = this.state.result();
      const hasSource = this.state.source() !== null;
      this.replaceGeometry(this.result, result?.body);
      clearGroup(this.builtPieces);
      result?.pieces.forEach(({ kind, geometry }) =>
        this.builtPieces.add(new Mesh(geometry, PART_MATERIALS[kind])),
      );
      result?.tyres.forEach((geometry) => this.builtPieces.add(new Mesh(geometry, TYRE_MATERIAL)));
      this.result.visible = result !== null;
      this.body.visible = hasSource && result === null;
      this.axles.front.visible = this.body.visible;
      this.axles.rear.visible = this.body.visible;
      this.invalidate();
    });

    effect(() => {
      const target = this.state.gizmo();
      const editable =
        this.state.source() !== null &&
        this.state.result() === null &&
        this.state.busy() === 'idle';
      const carAxis = this.state.lengthAxis();
      if (!editable || target === 'none') {
        this.gizmo.detach();
      } else {
        this.gizmo.attach(target === 'car' ? this.body : this.axles[target]);
        this.gizmo.showX = target === 'car' || carAxis === 'x';
        this.gizmo.showZ = target === 'car' || carAxis === 'z';
      }
      this.invalidate();
    });

    effect(() => {
      const pieces = this.state.pieces();
      const pending = this.pieceTool.path();
      const points = this.pieceTool.points();
      const factor = this.state.factor();
      clearGroup(this.outlines);
      // La escena está en mm, pero estos objetos heredan la escala del coche.
      const radius = this.state.carLength() / 600 / factor;
      const highlighted = this.state.highlighted();
      pieces.forEach(({ id, path, kind }) =>
        id === highlighted
          ? this.addOutline(path, radius * 2, PENDING_MATERIAL)
          : this.addOutline(path, radius, PART_MATERIALS[kind]),
      );
      this.addOutline(pending, radius, PENDING_MATERIAL);
      points.forEach((point) => {
        const marker = new Mesh(new SphereGeometry(radius * 2.5, 12, 8), PENDING_MATERIAL);
        marker.position.copy(point);
        this.outlines.add(marker);
      });
      this.invalidate();
    });

    effect(() => {
      this.canvas.style.cursor = this.pieceTool.mode() === 'off' ? '' : 'crosshair';
    });

    // Va el último: necesita la geometría y la escala ya aplicadas arriba.
    effect(() => {
      const size = this.state.dimensions();
      if (!size) {
        return;
      }
      // Cuadrícula de 10 mm; crece en potencias de 10 si el modelo es mayor.
      const largest = Math.max(size.x, size.y, size.z);
      this.grid.scale.setScalar(10 * 10 ** Math.max(0, Math.ceil(Math.log10(largest / 400))));
      this.fitView();
    });
  }

  private placeAxle(mesh: Mesh, tool: CylinderTool): void {
    mesh.position.copy(tool.center);
    this.replaceGeometry(mesh, createCylinder(tool));
  }

  private replaceGeometry(mesh: Mesh, geometry = new BufferGeometry()): void {
    if (mesh.geometry !== geometry) {
      mesh.geometry.dispose();
      mesh.geometry = geometry;
    }
  }

  private resize(host: HTMLElement): void {
    const { clientWidth: width, clientHeight: height } = host;
    if (!this.renderer || width === 0 || height === 0) {
      return;
    }
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  private invalidate(): void {
    if (this.frame !== 0 || !this.renderer) {
      return;
    }
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      // Con inercia, update() emite 'change' y encadena el siguiente fotograma.
      this.orbit.update();
      this.renderer?.render(this.scene, this.camera);
    });
  }
}
