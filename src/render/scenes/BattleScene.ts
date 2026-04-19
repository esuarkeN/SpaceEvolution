import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { disposeChildren, disposeObjectTree } from "../threeLifecycle";
import type {
  BattleExpansionPayload,
  BattleShipGroupPayload,
} from "../../core/sim/battles/battleSimulation";

interface GroupVisual {
  root: THREE.Group;
  ships: THREE.InstancedMesh;
  shield: THREE.Mesh;
  debris: THREE.Points;
  config: BattleShipGroupPayload;
  offsets: THREE.Vector3[];
  activeShipCount: number;
  idHash: number;
  fleetHash: number;
}

interface ProjectileVisual {
  line: THREE.Line;
  linePositions: THREE.BufferAttribute;
}

type PlaybackMode = "live" | "replay";

export interface BattleSceneDiagnostics {
  lastEnterCostMs: number;
  lastFrameCostMs: number;
  averageFrameCostMs: number;
  averageVisualUpdateMs: number;
  rebuildCount: number;
  activeProjectileCount: number;
  visibleGroupCount: number;
}

const SHIP_INSTANCE_MATRIX = new THREE.Matrix4();
const SHIP_INSTANCE_ROTATION = new THREE.Euler();
const SHIP_INSTANCE_QUATERNION = new THREE.Quaternion();
const SHIP_INSTANCE_SCALE = new THREE.Vector3(1, 1, 1);
const SHIP_INSTANCE_HIDDEN_POSITION = new THREE.Vector3(999, 999, 999);
const SHIP_INSTANCE_HIDDEN_SCALE = new THREE.Vector3(0.001, 0.001, 0.001);
const SHIP_INSTANCE_OFFSET = new THREE.Vector3();
const GEOMETRY_CACHE = new Map<BattleShipGroupPayload["shipStyle"], THREE.BufferGeometry>();
const SHIELD_GEOMETRY = new THREE.SphereGeometry(0.22, 12, 12);
const PROJECTILE_POOL_SIZE = 24;
const VISUAL_UPDATE_STEP_SECONDS = 1 / 30;
let sharedDebrisGeometry: THREE.BufferGeometry | null = null;

SHIELD_GEOMETRY.userData.sharedResource = true;

export class BattleScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly host: HTMLElement;
  private readonly root = new THREE.Group();
  private readonly groupVisuals = new Map<string, GroupVisual>();
  private readonly projectilePool: ProjectileVisual[] = [];
  private readonly arenaMarker: THREE.Mesh;
  private readonly starfield: THREE.Points;
  private readonly playbackScratchA = new THREE.Vector3();
  private readonly playbackScratchB = new THREE.Vector3();
  private readonly playbackScratchC = new THREE.Vector3();
  private battlePayload: BattleExpansionPayload | null = null;
  private visible = false;
  private playbackMode: PlaybackMode = "replay";
  private lastFrameTime = performance.now();
  private localElapsedHours = 0;
  private activeProjectileCount = 0;
  private visualUpdateAccumulatorSeconds = 0;
  private battleVisualsDirty = true;
  private diagnostics: BattleSceneDiagnostics = {
    lastEnterCostMs: 0,
    lastFrameCostMs: 0,
    averageFrameCostMs: 0,
    averageVisualUpdateMs: 0,
    rebuildCount: 0,
    activeProjectileCount: 0,
    visibleGroupCount: 0,
  };
  private renderSampleCount = 0;

  public constructor(host: HTMLElement) {
    this.host = host;
    this.scene = new THREE.Scene();
    this.scene.add(this.root);

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.01, 160);
    this.camera.position.set(0, 1.4, 5.4);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setClearColor(0x05070d, 1);
    this.renderer.domElement.className = "world-canvas battle-canvas";
    this.host.append(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = 2.6;
    this.controls.maxDistance = 12;
    this.controls.maxPolarAngle = Math.PI * 0.74;

    this.starfield = this.createStarfield();
    this.scene.add(this.starfield);

    this.arenaMarker = new THREE.Mesh(
      new THREE.RingGeometry(0.8, 1.08, 64),
      new THREE.MeshBasicMaterial({
        color: 0x37506f,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.arenaMarker.rotation.x = Math.PI / 2;
    this.scene.add(this.arenaMarker);

    for (let index = 0; index < PROJECTILE_POOL_SIZE; index += 1) {
      this.projectilePool.push(this.createProjectileVisual());
    }

    this.setVisible(false);
    window.addEventListener("resize", this.handleResize);
    this.handleResize();
  }

  public dispose(): void {
    window.removeEventListener("resize", this.handleResize);
    this.controls.dispose();
    disposeObjectTree(this.scene);
    this.scene.clear();
    this.renderer.dispose();
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    this.host.hidden = !visible;
    this.renderer.domElement.style.display = visible ? "block" : "none";
  }

  public setBattle(payload: BattleExpansionPayload, playbackMode: PlaybackMode): void {
    const isSameBattle = this.battlePayload?.battleId === payload.battleId;
    this.battlePayload = payload;
    this.playbackMode = playbackMode;

    if (!isSameBattle) {
      const rebuildStart = performance.now();
      this.localElapsedHours =
        playbackMode === "live" ? payload.authoritativeElapsedHours : 0;
      this.rebuild(payload);
      this.visualUpdateAccumulatorSeconds = VISUAL_UPDATE_STEP_SECONDS;
      this.battleVisualsDirty = true;
      this.diagnostics.lastEnterCostMs = Number((performance.now() - rebuildStart).toFixed(3));
      this.diagnostics.rebuildCount += 1;
    } else if (playbackMode === "live") {
      this.localElapsedHours = Math.max(
        this.localElapsedHours,
        Math.min(payload.authoritativeElapsedHours, payload.playbackDurationHours),
      );
      this.battleVisualsDirty = true;
    }

    this.arenaMarker.scale.setScalar(payload.arenaRadius);
  }

  public getDiagnostics(): BattleSceneDiagnostics {
    return { ...this.diagnostics };
  }

  public render(frameTimeMs: number): void {
    if (!this.visible || !this.battlePayload) {
      return;
    }

    const frameStart = performance.now();
    const deltaSeconds = Math.min((frameTimeMs - this.lastFrameTime) / 1000, 0.1);
    this.lastFrameTime = frameTimeMs;
    this.advancePlayback(deltaSeconds);
    this.visualUpdateAccumulatorSeconds += deltaSeconds;
    let visualUpdateMs = 0;
    if (this.battleVisualsDirty || this.visualUpdateAccumulatorSeconds >= VISUAL_UPDATE_STEP_SECONDS) {
      const updateStart = performance.now();
      this.updateBattleVisuals();
      visualUpdateMs = performance.now() - updateStart;
      this.visualUpdateAccumulatorSeconds = 0;
      this.battleVisualsDirty = false;
    }
    this.controls.update();
    this.starfield.rotation.y = frameTimeMs * 0.000012;
    this.renderer.render(this.scene, this.camera);
    const frameCost = performance.now() - frameStart;
    this.renderSampleCount += 1;
    this.diagnostics.lastFrameCostMs = Number(frameCost.toFixed(3));
    this.diagnostics.averageFrameCostMs = Number(
      (
        (this.diagnostics.averageFrameCostMs * (this.renderSampleCount - 1) + frameCost) /
        this.renderSampleCount
      ).toFixed(3),
    );
    this.diagnostics.averageVisualUpdateMs = Number(
      (
        (this.diagnostics.averageVisualUpdateMs * (this.renderSampleCount - 1) + visualUpdateMs) /
        this.renderSampleCount
      ).toFixed(3),
    );
  }

  private rebuild(payload: BattleExpansionPayload): void {
    this.groupVisuals.clear();
    this.activeProjectileCount = 0;
    disposeChildren(this.root);

    for (const group of payload.shipGroups) {
      const visual = this.createGroupVisual(group);
      this.groupVisuals.set(group.id, visual);
      this.root.add(visual.root);
    }

    this.battleVisualsDirty = true;
  }

  private createGroupVisual(group: BattleShipGroupPayload): GroupVisual {
    const maxInstances = Math.max(group.shipCount, 4);
    const geometry = getGeometryForStyle(group.shipStyle);
    const material = new THREE.MeshBasicMaterial({
      color: group.color,
    });
    const ships = new THREE.InstancedMesh(geometry, material, maxInstances);
    ships.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const offsets = buildFormationOffsets(group);

    const shield = new THREE.Mesh(
      SHIELD_GEOMETRY,
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(group.color).lerp(new THREE.Color("#dff4ff"), 0.5),
        transparent: true,
        opacity: 0.08,
        wireframe: true,
        depthWrite: false,
      }),
    );

    const debris = this.createDebrisCloud(group);
    const root = new THREE.Group();
    root.add(ships, shield, debris);

    return {
      root,
      ships,
      shield,
      debris,
      config: group,
      offsets,
      activeShipCount: group.shipCount,
      idHash: hashNumber(group.id),
      fleetHash: hashNumber(group.fleetId),
    };
  }

  private createDebrisCloud(group: BattleShipGroupPayload): THREE.Points {
    const material = new THREE.PointsMaterial({
      color: group.color,
      transparent: true,
      opacity: 0.45,
      size: 0.04,
      depthWrite: false,
    });

    const debris = new THREE.Points(getSharedDebrisGeometry(), material);
    debris.visible = false;
    return debris;
  }

  private createProjectileVisual(): ProjectileVisual {
    const lineGeometry = new THREE.BufferGeometry();
    const linePositions = new THREE.BufferAttribute(new Float32Array(6), 3);
    lineGeometry.setAttribute("position", linePositions);
    const line = new THREE.Line(
      lineGeometry,
      new THREE.LineBasicMaterial({
        color: 0xffdba8,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );
    this.scene.add(line);
    return { line, linePositions };
  }

  private advancePlayback(deltaSeconds: number): void {
    if (!this.battlePayload) {
      return;
    }

    const playbackSpeedHoursPerSecond = 0.65;
    const targetElapsed =
      this.playbackMode === "live"
        ? this.battlePayload.authoritativeElapsedHours
        : this.battlePayload.playbackDurationHours;

    this.localElapsedHours = Math.min(
      this.battlePayload.playbackDurationHours,
      this.localElapsedHours + deltaSeconds * playbackSpeedHoursPerSecond,
    );

    if (this.playbackMode === "live" && targetElapsed > this.localElapsedHours) {
      this.localElapsedHours += Math.min(
        deltaSeconds * playbackSpeedHoursPerSecond * 1.6,
        targetElapsed - this.localElapsedHours,
      );
    }
  }

  private updateBattleVisuals(): void {
    if (!this.battlePayload) {
      return;
    }

    const phase = resolvePhase(this.battlePayload.phaseTimeline, this.localElapsedHours);
    const combatPhase =
      phase.phase === "exchange" || phase.phase === "collapse" || phase.phase === "retreat";
    const intensity = phase.intensity;
    let poolIndex = 0;

    for (const visual of this.groupVisuals.values()) {
      this.computeGroupPosition(
        visual.config,
        this.battlePayload,
        phase,
        this.localElapsedHours,
        visual.idHash,
        visual.fleetHash,
        visual.root.position,
      );

      const displayedLossFactor = getDisplayedLossFactor(
        visual.config,
        phase,
        this.localElapsedHours,
      );
      const activeShipCount = Math.max(
        1,
        Math.round(visual.config.shipCount * (1 - displayedLossFactor)),
      );
      visual.activeShipCount = activeShipCount;
      updateShipInstances(visual, activeShipCount, this.localElapsedHours, intensity);

      const shieldMaterial = visual.shield.material;
      if (shieldMaterial instanceof THREE.MeshBasicMaterial) {
        shieldMaterial.opacity =
          0.05 +
          Math.sin(this.localElapsedHours * 5 + hashNumber(visual.config.id)) * 0.02 +
          visual.config.shieldBias * 0.04;
      }

      const debrisMaterial = visual.debris.material;
      visual.debris.visible = displayedLossFactor > 0.3 || phase.phase === "aftermath";
      if (debrisMaterial instanceof THREE.PointsMaterial) {
        debrisMaterial.opacity =
          displayedLossFactor > 0.3
            ? Math.min(0.6, 0.2 + displayedLossFactor * 0.6)
            : 0.14;
      }
      visual.debris.rotation.y = this.localElapsedHours * 0.7;
      visual.debris.position.set(0, 0, 0);
    }

    for (let index = 0; index < this.activeProjectileCount; index += 1) {
      const projectile = this.projectilePool[index];
      if (projectile) {
        setProjectileVisible(projectile, false);
      }
    }

    for (const visual of this.groupVisuals.values()) {
      if (!visual.config.targetGroupId) {
        continue;
      }

      const target = this.groupVisuals.get(visual.config.targetGroupId);
      const start = visual.root.position;
      const end = target?.root.position;

      if (!target || !start || !end) {
        continue;
      }

      const cycle = this.localElapsedHours * visual.config.fireRate + visual.idHash * 0.013;
      const pulse = cycle - Math.floor(cycle);
      const isFiring = combatPhase && pulse < 0.18 && poolIndex < this.projectilePool.length;

      if (!isFiring) {
        continue;
      }

      const projectile = this.projectilePool[poolIndex]!;
      poolIndex += 1;
      const shotProgress = pulse / 0.18;
      updateProjectile(projectile, visual.config, start, end, shotProgress);
      flashShield(target, shotProgress);
    }

    this.activeProjectileCount = poolIndex;
    this.diagnostics.activeProjectileCount = poolIndex;
    this.diagnostics.visibleGroupCount = this.groupVisuals.size;
  }

  private computeGroupPosition(
    group: BattleShipGroupPayload,
    payload: BattleExpansionPayload,
    phase: BattleExpansionPayload["phaseTimeline"][number],
    elapsedHours: number,
    idHash: number,
    fleetHash: number,
    target: THREE.Vector3,
  ): THREE.Vector3 {
    this.playbackScratchA.set(group.startPosition.x, group.startPosition.y, group.startPosition.z);
    this.playbackScratchB.set(group.engagePosition.x, group.engagePosition.y, group.engagePosition.z);
    this.playbackScratchC.set(
      group.engagePosition.x + group.retreatVector.x,
      group.engagePosition.y + group.retreatVector.y,
      group.engagePosition.z + group.retreatVector.z,
    );
    const wobble = Math.sin(elapsedHours * 1.8 + idHash) * 0.05;
    const lateral = Math.cos(elapsedHours * 1.1 + fleetHash) * 0.08;

    if (phase.phase === "forming") {
      const progress = getPhaseProgress(phase, elapsedHours);
      target.copy(this.playbackScratchA).lerp(this.playbackScratchB, progress * 0.3);
      target.z += wobble;
      return target;
    }

    if (phase.phase === "exchange") {
      const advance = group.sideIndex === 0 ? 1 : -1;
      target.copy(this.playbackScratchB);
      target.x += advance * group.aggression * 0.18 * Math.sin(elapsedHours * 0.9);
      target.z += lateral * 0.2;
      return target;
    }

    if (phase.phase === "collapse") {
      const favoredSide = phase.favoredFactionId === group.factionId;
      const direction = group.sideIndex === 0 ? 1 : -1;
      target.copy(this.playbackScratchB);
      target.x += favoredSide ? direction * 0.28 : -direction * 0.24;
      target.z += favoredSide ? lateral * 0.12 : lateral * 0.3;
      return target;
    }

    if (phase.phase === "retreat" || phase.phase === "aftermath") {
      const displayedLoss = getDisplayedLossFactor(group, phase, elapsedHours);
      const losingSide =
        payload.outcome.winnerFactionId !== null &&
        payload.outcome.winnerFactionId !== group.factionId;
      const progress = phase.phase === "aftermath" ? 1 : getPhaseProgress(phase, elapsedHours);

      if (losingSide) {
        target.copy(this.playbackScratchB).lerp(this.playbackScratchC, progress);
        target.z += wobble;
        return target;
      }

      target.copy(this.playbackScratchB);
      target.x += (group.sideIndex === 0 ? 1 : -1) * 0.12 * (1 - displayedLoss);
      target.z += lateral * 0.1;
      return target;
    }

    return target.copy(this.playbackScratchB);
  }

  private createStarfield(): THREE.Points {
    const starCount = 520;
    const positions = new Float32Array(starCount * 3);
    const colors = new Float32Array(starCount * 3);

    for (let index = 0; index < starCount; index += 1) {
      const radius = 22 + Math.random() * 48;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const offset = index * 3;
      positions[offset] = radius * Math.sin(phi) * Math.cos(theta);
      positions[offset + 1] = radius * Math.cos(phi);
      positions[offset + 2] = radius * Math.sin(phi) * Math.sin(theta);
      const tint = Math.random();
      colors[offset] = 0.56 + tint * 0.4;
      colors[offset + 1] = 0.62 + tint * 0.2;
      colors[offset + 2] = 0.74 + tint * 0.22;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    return new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        size: 0.1,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        vertexColors: true,
      }),
    );
  }

  private readonly handleResize = (): void => {
    const width = Math.max(this.host.clientWidth, 320);
    const height = Math.max(this.host.clientHeight, 240);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = `${width}px`;
    this.renderer.domElement.style.height = `${height}px`;
  };
}

function buildFormationOffsets(group: BattleShipGroupPayload): THREE.Vector3[] {
  const offsets: THREE.Vector3[] = [];
  const spread = group.formation === "swarm" ? 0.1 : group.formation === "screen" ? 0.16 : 0.12;

  for (let index = 0; index < group.shipCount; index += 1) {
    const row = Math.floor(index / 4);
    const column = index % 4;
    const centeredColumn = column - 1.5;
    let x = centeredColumn * spread;
    let z = row * spread * 0.9;

    if (group.formation === "wedge") {
      x = (centeredColumn + (row % 2 === 0 ? 0.5 : -0.5)) * spread;
      z = row * spread * 0.7;
    } else if (group.formation === "line") {
      z = (row - 1) * spread * 0.48;
    } else if (group.formation === "swarm") {
      x += Math.sin(index * 1.7) * 0.05;
      z += Math.cos(index * 1.2) * 0.05;
    }

    offsets.push(new THREE.Vector3(x, 0, z));
  }

  return offsets;
}

function updateShipInstances(
  visual: GroupVisual,
  activeShipCount: number,
  localElapsedHours: number,
  intensity: number,
): void {
  SHIP_INSTANCE_ROTATION.set(Math.PI / 2.3, localElapsedHours * 0.35, 0);
  SHIP_INSTANCE_QUATERNION.setFromEuler(SHIP_INSTANCE_ROTATION);

  for (let index = 0; index < visual.offsets.length; index += 1) {
    if (index < activeShipCount) {
      const offset = visual.offsets[index]!;
      SHIP_INSTANCE_OFFSET.set(
        offset.x + Math.sin(localElapsedHours * 2 + index) * 0.01 * intensity,
        0,
        offset.z + Math.cos(localElapsedHours * 1.7 + index) * 0.01 * intensity,
      );
      SHIP_INSTANCE_MATRIX.compose(
        SHIP_INSTANCE_OFFSET,
        SHIP_INSTANCE_QUATERNION,
        SHIP_INSTANCE_SCALE,
      );
    } else {
      SHIP_INSTANCE_MATRIX.compose(
        SHIP_INSTANCE_HIDDEN_POSITION,
        SHIP_INSTANCE_QUATERNION,
        SHIP_INSTANCE_HIDDEN_SCALE,
      );
    }

    visual.ships.setMatrixAt(index, SHIP_INSTANCE_MATRIX);
  }

  visual.ships.instanceMatrix.needsUpdate = true;
}

function getDisplayedLossFactor(
  group: BattleShipGroupPayload,
  phase: BattleExpansionPayload["phaseTimeline"][number],
  elapsedHours: number,
): number {
  if (phase.phase === "forming") {
    return 0;
  }

  if (phase.phase === "exchange") {
    return group.destroyedFraction * 0.35 * getPhaseProgress(phase, elapsedHours);
  }

  if (phase.phase === "collapse") {
    return group.destroyedFraction * (0.4 + getPhaseProgress(phase, elapsedHours) * 0.42);
  }

  if (phase.phase === "retreat") {
    return group.destroyedFraction * (0.78 + getPhaseProgress(phase, elapsedHours) * 0.18);
  }

  return group.destroyedFraction;
}

function updateProjectile(
  projectile: ProjectileVisual,
  group: BattleShipGroupPayload,
  start: THREE.Vector3,
  end: THREE.Vector3,
  shotProgress: number,
): void {
  const material = projectile.line.material;

  if (material instanceof THREE.LineBasicMaterial) {
    projectile.linePositions.setXYZ(0, start.x, start.y, start.z);
    projectile.linePositions.setXYZ(1, end.x, end.y, end.z);
    projectile.linePositions.needsUpdate = true;
    material.color.set(group.weaponStyle === "beam" ? "#ffd18a" : group.color);
    material.opacity =
      group.weaponStyle === "beam"
        ? 0.24 + (1 - shotProgress) * 0.12
        : 0.11 + (1 - shotProgress) * 0.05;
  }

  projectile.line.visible = true;
}

function flashShield(target: GroupVisual, shotProgress: number): void {
  if (shotProgress < 0.82) {
    return;
  }

  const material = target.shield.material;

  if (material instanceof THREE.MeshBasicMaterial) {
    material.opacity = Math.min(0.42, material.opacity + 0.16);
  }
}

function setProjectileVisible(projectile: ProjectileVisual, visible: boolean): void {
  projectile.line.visible = visible;

  const lineMaterial = projectile.line.material;
  if (lineMaterial instanceof THREE.LineBasicMaterial && !visible) {
    lineMaterial.opacity = 0;
  }
}

function resolvePhase(
  timeline: readonly BattleExpansionPayload["phaseTimeline"][number][],
  elapsedHours: number,
): BattleExpansionPayload["phaseTimeline"][number] {
  for (let index = timeline.length - 1; index >= 0; index -= 1) {
    const phase = timeline[index]!;

    if (elapsedHours >= phase.startOffsetHours) {
      return phase;
    }
  }

  return timeline[0]!;
}

function getPhaseProgress(
  phase: BattleExpansionPayload["phaseTimeline"][number],
  elapsedHours: number,
): number {
  return Math.min(
    1,
    Math.max(0, (elapsedHours - phase.startOffsetHours) / Math.max(phase.durationHours, 0.001)),
  );
}

function getGeometryForStyle(style: BattleShipGroupPayload["shipStyle"]): THREE.BufferGeometry {
  const cached = GEOMETRY_CACHE.get(style);

  if (cached) {
    return cached;
  }

  let geometry: THREE.BufferGeometry;

  switch (style) {
    case "spike":
      geometry = new THREE.TetrahedronGeometry(0.046, 0);
      break;
    case "carrier":
      geometry = new THREE.BoxGeometry(0.085, 0.028, 0.13);
      break;
    case "dart":
      geometry = new THREE.ConeGeometry(0.038, 0.1, 4);
      break;
    case "bulwark":
      geometry = new THREE.CylinderGeometry(0.03, 0.055, 0.1, 5);
      break;
    default:
      geometry = new THREE.BoxGeometry(0.064, 0.022, 0.09);
      break;
  }

  geometry.userData.sharedResource = true;
  GEOMETRY_CACHE.set(style, geometry);
  return geometry;
}

function getSharedDebrisGeometry(): THREE.BufferGeometry {
  if (sharedDebrisGeometry) {
    return sharedDebrisGeometry;
  }

  const pointCount = 18;
  const positions = new Float32Array(pointCount * 3);

  for (let index = 0; index < pointCount; index += 1) {
    const angle = (index / pointCount) * Math.PI * 2;
    const radius = 0.1 + (index % 5) * 0.03;
    const offset = index * 3;
    positions[offset] = Math.cos(angle) * radius;
    positions[offset + 1] = ((index % 3) - 1) * 0.04;
    positions[offset + 2] = Math.sin(angle) * radius;
  }

  sharedDebrisGeometry = new THREE.BufferGeometry();
  sharedDebrisGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  sharedDebrisGeometry.userData.sharedResource = true;
  return sharedDebrisGeometry;
}

function hashNumber(input: string): number {
  let hash = 0;

  for (let index = 0; index < input.length; index += 1) {
    hash = (hash * 31 + input.charCodeAt(index)) >>> 0;
  }

  return hash / 4294967295;
}
