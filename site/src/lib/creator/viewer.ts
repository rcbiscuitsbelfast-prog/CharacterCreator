/**
 * The creator's three.js core: one scene, one character, driven entirely by a
 * CharacterState object. Framework-free on purpose — React only calls in.
 */

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

import { applyWeights, computeWeights, resetWeights } from "./morphs";
import { applySkinTone, prepareSkinTone, type SkinTint } from "./skin";
import { FaceBaker, setFacePhoto } from "./faceBake";
import { HeadConform } from "./faceConform";
import { attachPart, BodyZones, skinnedParts } from "./attach";
import { DEFAULT_ALIGN, OutfitBaker, type OutfitAlign } from "./outfitBake";
import { gradeObject } from "./grade";
import {
  findClothing,
  findHair,
  loadManifests,
  type ClothingItem,
  type HairStyle,
  type Manifests,
} from "./manifest";
import type { CharacterEquipped, CharacterState } from "./state";

export type ViewMode = "full" | "head";
export type ViewerStatus = "loading" | "ready" | "error";

export interface ViewerCallbacks {
  onStatus?: (status: ViewerStatus, detail?: string) => void;
  onHairStyles?: (styles: HairStyle[]) => void;
  onClothingItems?: (items: ClothingItem[]) => void;
  onEquippedChange?: (equipped: CharacterEquipped) => void;
}

interface CameraTween {
  fromPosition: THREE.Vector3;
  toPosition: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  elapsed: number;
  duration: number;
}

const MODEL_ROOT = "/models";
const EASE = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class CharacterViewer {
  private host: HTMLElement;
  private callbacks: ViewerCallbacks;

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private loader = new GLTFLoader();
  private clock = new THREE.Clock();

  private root = new THREE.Group();
  private bodyMesh: THREE.SkinnedMesh | null = null;
  private bodyParts: THREE.SkinnedMesh[] = [];
  private headBone: THREE.Bone | null = null;
  private neckBone: THREE.Bone | null = null;
  private zones: BodyZones | null = null;
  private skinTint: SkinTint | null = null;
  private headConform: HeadConform | null = null;
  private faceBaker: FaceBaker | null = null;

  private manifests: Manifests | null = null;
  private hairItems = new Map<string, THREE.SkinnedMesh[]>();
  private clothingItems = new Map<string, THREE.SkinnedMesh[]>();
  /** Photo projection, per garment mesh, keyed by manifest item id. */
  private outfitBakers = new Map<THREE.SkinnedMesh, OutfitBaker>();
  private outfitPhotos = new Map<string, { canvas: HTMLCanvasElement; align: OutfitAlign }>();
  private equipSeq = 0;
  /** In-flight wardrobe load, so an export can wait for the outfit to land. */
  private equipPromise: Promise<void> = Promise.resolve();

  private state: CharacterState | null = null;
  private weights = new Map<string, number>();

  private tween: CameraTween | null = null;
  private view: ViewMode = "full";

  private envTexture: THREE.Texture | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private raf = 0;
  private disposed = false;

  constructor(host: HTMLElement, callbacks: ViewerCallbacks = {}) {
    this.host = host;
    this.callbacks = callbacks;

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x0b0d10, 1);

    const canvas = this.renderer.domElement;
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.touchAction = "none";
    host.appendChild(canvas);

    this.camera = new THREE.PerspectiveCamera(32, 1, 0.05, 50);
    this.camera.position.set(0, 1.05, 3.4);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.rotateSpeed = 0.85;
    this.controls.zoomSpeed = 0.8;
    this.controls.minDistance = 0.35;
    this.controls.maxDistance = 8;
    this.controls.target.set(0, 0.9, 0);
    this.controls.update();

    this.buildScene();
    this.observeSize();
    this.tick();
  }

  // ---------------------------------------------------------------- lifecycle

  async start(state: CharacterState): Promise<void> {
    this.state = state;
    this.callbacks.onStatus?.("loading");

    try {
      const [manifests, bodyGltf] = await Promise.all([
        loadManifests(),
        this.loader.loadAsync(`${MODEL_ROOT}/${state.base}.glb`),
      ]);
      if (this.disposed) return;

      this.manifests = manifests;
      this.callbacks.onHairStyles?.(manifests.hairStyles);
      this.callbacks.onClothingItems?.(manifests.clothingItems);

      this.installBody(bodyGltf.scene);
      (globalThis as { __gritface?: CharacterViewer }).__gritface = this;
      this.applyState(state);
      this.setView("full", true);
      this.callbacks.onStatus?.("ready");
    } catch (error) {
      if (this.disposed) return;
      this.callbacks.onStatus?.("error", error instanceof Error ? error.message : String(error));
    }
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    this.controls.dispose();

    this.root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry?.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        if (!material) continue;
        for (const value of Object.values(material)) {
          if (value && (value as THREE.Texture).isTexture) (value as THREE.Texture).dispose();
        }
        material.dispose();
      }
    });

    this.envTexture?.dispose();
    this.faceBaker?.dispose();
    for (const baker of this.outfitBakers.values()) baker.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.hairItems.clear();
    this.clothingItems.clear();
    this.outfitBakers.clear();
    this.outfitPhotos.clear();
  }

  // ------------------------------------------------------------------- state

  setState(state: CharacterState): void {
    this.state = state;
    this.applyState(state);
  }

  private applyState(state: CharacterState): void {
    if (!this.bodyMesh) return;

    const available = new Set(Object.keys(this.bodyMesh.morphTargetDictionary ?? {}));
    this.weights = computeWeights(state.morphs, available);

    for (const part of this.bodyParts) applyWeights(part, this.weights);
    for (const meshes of this.hairItems.values()) for (const m of meshes) applyWeights(m, this.weights);
    for (const meshes of this.clothingItems.values())
      for (const m of meshes) applyWeights(m, this.weights);

    applySkinTone(this.skinTint, state.morphs.skin_tone);
    // Face shape is baked into base positions, so it is re-derived from the
    // cached rest pose every time rather than accumulated.
    this.headConform?.apply(state.face?.metrics ?? null);
    // The projection reads those conformed positions, so it follows the head.
    this.faceBaker?.apply(state.face, state.morphs.skin_tone);
    this.equipPromise = this.syncEquipped();
  }

  // ------------------------------------------------------------------ export

  /** Hand the prepared selfie to the baker, and re-bake if one is already in use. */
  setProjectionSource(photo: HTMLCanvasElement | null): void {
    setFacePhoto(photo);
    if (this.state) this.faceBaker?.apply(this.state.face, this.state.morphs.skin_tone);
  }

  /**
   * Put a photo of a real garment on the item's texture, or take it off with
   * `null`. Alignment is applied live, so dragging a slider re-projects.
   */
  setOutfitPhoto(itemId: string, photo: HTMLCanvasElement | null, align: OutfitAlign = DEFAULT_ALIGN): void {
    if (photo) this.outfitPhotos.set(itemId, { canvas: photo, align: { ...align } });
    else this.outfitPhotos.delete(itemId);
    this.applyOutfitPhoto(itemId);
  }

  /** How the photo currently sits on the garment, for the UI to re-open. */
  getOutfitPhoto(itemId: string): { canvas: HTMLCanvasElement; align: OutfitAlign } | undefined {
    return this.outfitPhotos.get(itemId);
  }

  private applyOutfitPhoto(itemId: string): void {
    const entry = this.outfitPhotos.get(itemId);
    const meshes = this.clothingItems.get(itemId) ?? [];
    for (const mesh of meshes) {
      const baker = this.outfitBakers.get(mesh);
      baker?.apply(entry?.canvas ?? null, entry?.align ?? DEFAULT_ALIGN);
    }
  }

  /** What the scene is about to write: visible meshes, skin roots, unique bones. */
  getSceneStats(): { meshes: number; skinned: number; bones: number } {
    let meshes = 0;
    let skinned = 0;
    const bones = new Set<string>();
    this.root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh && mesh.visible) meshes++;
      const skinnedMesh = object as THREE.SkinnedMesh;
      if (skinnedMesh.isSkinnedMesh) {
        skinned++;
        for (const bone of skinnedMesh.skeleton.bones) bones.add(bone.name);
      }
    });
    return { meshes, skinned, bones: bones.size };
  }

  /** One rigged `.glb` of the character as it stands: body, face, hair, outfit. */
  async exportGLB(): Promise<ArrayBuffer> {
    if (!this.bodyMesh || !this.state) throw new Error("the character is still loading");
    // The wardrobe loads in the background; wait for it and re-apply so the
    // baked face texture is current before anything is written.
    await this.equipPromise;
    this.applyState(this.state);
    await this.equipPromise;

    const { exportCharacter } = await import("./exportGlb");
    return exportCharacter(this.root);
  }

  /**
   * Reload check: parse the bytes we just wrote and report what came back, so an
   * export can be proved to open before it is handed over.
   */
  async verifyExport(
    bytes: ArrayBuffer,
  ): Promise<{ meshes: number; skinned: number; bones: number; morphTargets: number }> {
    const gltf = await this.loader.parseAsync(bytes, "");
    let meshes = 0;
    let skinned = 0;
    let morphTargets = 0;
    const bones = new Set<string>();

    gltf.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) {
        meshes++;
        morphTargets += mesh.geometry?.morphAttributes?.position?.length ?? 0;
      }
      const skinnedMesh = object as THREE.SkinnedMesh;
      if (skinnedMesh.isSkinnedMesh) {
        skinned++;
        for (const bone of skinnedMesh.skeleton.bones) bones.add(bone.name);
      }
    });

    return { meshes, skinned, bones: bones.size, morphTargets };
  }

  // -------------------------------------------------------------------- load

  private installBody(scene: THREE.Object3D): void {
    this.root.add(scene);

    this.bodyParts = skinnedParts(scene);
    this.bodyMesh =
      (scene.getObjectByName("Body") as THREE.SkinnedMesh | undefined) ??
      this.bodyParts[0] ??
      null;
    if (!this.bodyMesh) throw new Error("base body has no skinned mesh");

    for (const part of this.bodyParts) {
      part.frustumCulled = false;
      part.castShadow = true;
      part.receiveShadow = true;
      // The GLB writes all 92 morph targets at weight 1, which stacks every
      // MakeHuman macro into a mangled figure. Rest first, then the state.
      resetWeights(part);
    }

    // The grade lands on the shipped albedos here, before anything composites
    // over them, so the face bake inherits graded skin and never re-grades it.
    gradeObject(scene);

    this.headBone = this.bodyMesh.skeleton.bones.find((b) => b.name === "head") ?? null;
    this.neckBone = this.bodyMesh.skeleton.bones.find((b) => b.name === "neck_01") ?? null;

    this.zones = new BodyZones(this.bodyParts as unknown as THREE.Mesh[]);
    this.skinTint = prepareSkinTone(this.bodyParts as unknown as THREE.Mesh[]);
    this.headConform = new HeadConform(this.bodyParts);
    this.faceBaker = this.skinTint
      ? new FaceBaker(this.bodyMesh, this.skinTint.material)
      : null;

    this.root.updateMatrixWorld(true);
  }

  private async loadItem(file: string, projectable = false): Promise<THREE.SkinnedMesh[]> {
    const gltf = await this.loader.loadAsync(`${MODEL_ROOT}/${file}`);
    const body = this.bodyMesh;
    if (!body) throw new Error("body not ready");

    const meshes = attachPart(gltf.scene, body);
    for (const mesh of meshes) {
      // Hair and garments get the same grade as the body, once, on install.
      gradeObject(mesh);
      resetWeights(mesh);
      applyWeights(mesh, this.weights);
      mesh.visible = false;
      // Garments can wear a photo; hair cannot.
      if (projectable) {
        const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        if (material && (material as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
          this.outfitBakers.set(mesh, new OutfitBaker(mesh, material as THREE.MeshStandardMaterial));
        }
      }
    }
    return meshes;
  }

  private async syncEquipped(): Promise<void> {
    const manifests = this.manifests;
    const state = this.state;
    if (!manifests || !state) return;

    const seq = ++this.equipSeq;
    const equipped = state.equipped;

    const hair = findHair(manifests, equipped.hair);
    const worn = [equipped.underwear, equipped.top, equipped.bottom, equipped.feet]
      .map((id) => findClothing(manifests, id))
      .filter((item): item is ClothingItem => Boolean(item));

    const jobs: Promise<void>[] = [];
    if (hair && !this.hairItems.has(hair.id)) {
      jobs.push(
        this.loadItem(hair.file)
          .then((meshes) => void this.hairItems.set(hair.id, meshes))
          .catch((error) => console.warn(`hair ${hair.id} failed`, error)),
      );
    }
    for (const item of worn) {
      if (this.clothingItems.has(item.id)) continue;
      jobs.push(
        this.loadItem(item.file, item.projectable === true)
          .then((meshes) => void this.clothingItems.set(item.id, meshes))
          .catch((error) => console.warn(`clothing ${item.id} failed`, error)),
      );
    }
    if (jobs.length) await Promise.all(jobs);
    if (this.disposed || seq !== this.equipSeq) return;

    for (const [id, meshes] of this.hairItems) {
      const shown = id === equipped.hair;
      for (const mesh of meshes) mesh.visible = shown;
    }

    const wornIds = new Set(worn.map((item) => item.id));
    for (const [id, meshes] of this.clothingItems) {
      const shown = wornIds.has(id);
      for (const mesh of meshes) mesh.visible = shown;
    }

    // A garment loaded this round has no texture yet: project its photo now
    // that the mesh exists.
    for (const item of worn) this.applyOutfitPhoto(item.id);

    let mask = 0;
    for (const item of worn) {
      for (const zone of item.hidesBodyZones ?? []) {
        mask |= manifests.clothing.bodyZones[zone] ?? 0;
      }
    }
    this.zones?.setMask(mask);

    this.callbacks.onEquippedChange?.(equipped);
  }

  // ------------------------------------------------------------------ camera

  setView(mode: ViewMode, instant = false): void {
    this.view = mode;
    if (!this.bodyMesh) return;

    const { target, distance } = this.frame(mode);

    const direction = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
    if (direction.lengthSq() < 1e-6) direction.set(0, 0.08, 1);
    direction.normalize();
    direction.y = THREE.MathUtils.clamp(direction.y, -0.12, 0.3);
    direction.normalize();

    const position = target.clone().addScaledVector(direction, distance);

    if (instant) {
      this.camera.position.copy(position);
      this.controls.target.copy(target);
      this.controls.enabled = true;
      this.controls.update();
      return;
    }

    this.controls.enabled = false;
    this.tween = {
      fromPosition: this.camera.position.clone(),
      toPosition: position,
      fromTarget: this.controls.target.clone(),
      toTarget: target,
      elapsed: 0,
      duration: 0.85,
    };
  }

  getView(): ViewMode {
    return this.view;
  }

  private frame(mode: ViewMode): { target: THREE.Vector3; distance: number } {
    this.root.updateMatrixWorld(true);

    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const aspect = Math.max(this.camera.aspect, 0.01);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);

    const box = new THREE.Box3().setFromObject(this.root);
    if (box.isEmpty() && this.bodyMesh) {
      const point = new THREE.Vector3();
      for (const bone of this.bodyMesh.skeleton.bones) box.expandByPoint(bone.getWorldPosition(point));
    }

    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const height = Math.max(size.y, 0.2);

    if (mode === "head" && this.headBone) {
      const head = this.headBone.getWorldPosition(new THREE.Vector3());
      const neck = this.neckBone ? this.neckBone.getWorldPosition(new THREE.Vector3()) : null;
      const headSize = THREE.MathUtils.clamp(neck ? (head.y - neck.y) * 2.6 : height * 0.17, 0.22, 0.36);
      // The head bone sits at the skull base, so aim above it and keep enough
      // distance for the whole head plus a little neck.
      const distance = (headSize * 0.5 * 1.95) / Math.tan(vFov / 2);
      const target = new THREE.Vector3(head.x, head.y + headSize * 0.34, head.z);
      return { target, distance };
    }

    // Full figure, head to toe. The width is capped so a wide stance or
    // outstretched arms never push the camera back.
    const width = Math.min(Math.max(size.x, size.z), height * 0.55);
    const byHeight = (height * 0.5 * 1.14) / Math.tan(vFov / 2);
    const byWidth = (width * 0.5 * 1.3) / Math.tan(hFov / 2);
    const distance = Math.max(byHeight, byWidth);
    const target = new THREE.Vector3(center.x, center.y, center.z);
    return { target, distance };
  }

  // ------------------------------------------------------------------ scene

  private buildScene(): void {
    this.scene.background = new THREE.Color(0x0b0d10);
    this.scene.add(this.root);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x444455, 1.1));

    const key = new THREE.DirectionalLight(0xfff4e8, 2.2);
    key.position.set(2, 3.2, 3);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, {
      left: -1.2,
      right: 1.2,
      top: 2.6,
      bottom: -0.2,
      near: 0.5,
      far: 10,
    });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 4;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0xdde6ff, 1.1);
    rim.position.set(-2.5, 2.5, -2.5);
    this.scene.add(rim);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(6, 6),
      new THREE.ShadowMaterial({ opacity: 0.32 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0.001;
    ground.receiveShadow = true;
    this.scene.add(ground);
  }

  private observeSize(): void {
    const resize = () => {
      const width = this.host.clientWidth || 1;
      const height = this.host.clientHeight || 1;
      this.renderer.setSize(width, height, false);
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
    };
    resize();
    this.resizeObserver = new ResizeObserver(resize);
    this.resizeObserver.observe(this.host);
  }

  private tick = (): void => {
    this.raf = requestAnimationFrame(this.tick);
    if (this.disposed) return;

    const dt = Math.min(this.clock.getDelta(), 0.1);

    if (this.tween) {
      const tween = this.tween;
      tween.elapsed += dt;
      const t = Math.min(1, tween.elapsed / tween.duration);
      const k = EASE(t);
      this.camera.position.lerpVectors(tween.fromPosition, tween.toPosition, k);
      this.controls.target.lerpVectors(tween.fromTarget, tween.toTarget, k);
      if (t >= 1) {
        this.tween = null;
        this.controls.enabled = true;
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };
}
