import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { clamp } from "../../core/shared/math";
import type {
  SectorConnectionRecord,
  SectorSystemSummaryRecord,
  SectorTransitRecord,
  SectorUniverseState,
} from "../../core/gen/sectorTypes";
import type {
  SectorActionPreviewResult,
  SectorActionReceipt,
} from "../../core/sim/sector/sectorSimulation";
import { disposeChildren, disposeObjectTree } from "../threeLifecycle";

interface SectorNode {
  anchor: THREE.Object3D;
  mesh: THREE.Mesh;
  alertRing: THREE.Mesh;
  historyBadge: THREE.Mesh;
  glow: THREE.Sprite;
  label: THREE.Sprite;
}

export class SectorScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly root = new THREE.Group();
  private readonly connectionGroup = new THREE.Group();
  private readonly transitGroup = new THREE.Group();
  private readonly pointer = new THREE.Vector2();
  private readonly raycaster = new THREE.Raycaster();
  private readonly host: HTMLElement;
  private readonly nodes = new Map<string, SectorNode>();
  private readonly entityMeshMap = new Map<THREE.Object3D, string>();
  private readonly transitMeshes = new Map<string, THREE.Mesh>();
  private readonly selectionHalo: THREE.Sprite;
  private readonly commandHalo: THREE.Sprite;
  private readonly commandRing: THREE.Mesh;
  private readonly haloTexture: THREE.Texture;
  private readonly tempVectorA = new THREE.Vector3();
  private internalResolutionScale = 0.55;
  private sectorState: SectorUniverseState | null = null;
  private commandPreviewSystemId: string | null = null;
  private commandPreviewValid = false;
  private activeCommandFeedback:
    | {
        receipt: SectorActionReceipt;
        expiresAtMs: number;
      }
    | null = null;

  public constructor(host: HTMLElement) {
    this.host = host;
    this.scene = new THREE.Scene();
    this.scene.add(this.root, this.connectionGroup, this.transitGroup);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 500);
    this.camera.position.set(0, 44, 54);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.domElement.className = "world-canvas sector-canvas";
    this.host.append(this.renderer.domElement);

    this.haloTexture = this.createHaloTexture();

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.enableRotate = false;
    this.controls.minDistance = 18;
    this.controls.maxDistance = 120;
    this.controls.target.set(0, 0, 0);

    this.scene.add(new THREE.AmbientLight(0xaec4ff, 1.2));
    this.scene.add(this.createStarfield());

    const haloMaterial = new THREE.SpriteMaterial({
      map: this.haloTexture,
      color: 0x9de8ff,
      transparent: true,
      depthWrite: false,
    });
    this.selectionHalo = new THREE.Sprite(haloMaterial);
    this.selectionHalo.visible = false;
    this.scene.add(this.selectionHalo);

    const commandHaloMaterial = new THREE.SpriteMaterial({
      map: this.haloTexture,
      color: 0xf2bc5e,
      transparent: true,
      depthWrite: false,
      opacity: 0,
    });
    this.commandHalo = new THREE.Sprite(commandHaloMaterial);
    this.commandHalo.visible = false;
    this.scene.add(this.commandHalo);

    this.commandRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.08, 0.045, 8, 48),
      new THREE.MeshBasicMaterial({
        color: 0xf2bc5e,
        transparent: true,
        depthWrite: false,
        opacity: 0,
      }),
    );
    this.commandRing.rotation.x = Math.PI / 2;
    this.commandRing.visible = false;
    this.scene.add(this.commandRing);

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
    this.host.hidden = !visible;
    this.renderer.domElement.style.display = visible ? "block" : "none";
  }

  public setLowResolutionMode(enabled: boolean): void {
    this.internalResolutionScale = enabled ? 0.55 : 1;
    this.handleResize();
  }

  public setSector(state: SectorUniverseState): void {
    const signature = `${state.systems.length}:${state.connections.length}:${state.transits.length}:${state.activeSystemId ?? "none"}`;
    const previousSignature = this.sectorState
      ? `${this.sectorState.systems.length}:${this.sectorState.connections.length}:${this.sectorState.transits.length}:${this.sectorState.activeSystemId ?? "none"}`
      : "";
    this.sectorState = state;

    if (signature !== previousSignature || this.nodes.size !== state.systems.length) {
      this.rebuild(state);
    }

    this.updateNodes(state);
    this.updateTransits(state.transits, state.connections);
  }

  public setSelectedSystem(systemId: string | null): void {
    if (!systemId) {
      this.selectionHalo.visible = false;
      return;
    }

    const node = this.nodes.get(systemId);

    if (!node) {
      this.selectionHalo.visible = false;
      return;
    }

    this.selectionHalo.position.copy(node.anchor.position);
    this.selectionHalo.position.y += 0.08;
    this.selectionHalo.scale.setScalar(2.6);
    this.selectionHalo.visible = true;
  }

  public setCommandPreview(preview: SectorActionPreviewResult | null): void {
    this.commandPreviewSystemId = preview?.systemId ?? null;
    this.commandPreviewValid = preview?.valid ?? false;
    this.updateCommandOverlay(performance.now());
  }

  public triggerCommandFeedback(receipt: SectorActionReceipt): void {
    this.activeCommandFeedback = {
      receipt,
      expiresAtMs: performance.now() + 2600,
    };
    this.updateCommandOverlay(performance.now());
  }

  public pick(clientX: number, clientY: number): string | null {
    const bounds = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - bounds.left) / bounds.width) * 2 - 1;
    this.pointer.y = -((clientY - bounds.top) / bounds.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    const intersections = this.raycaster.intersectObjects([...this.entityMeshMap.keys()], false);

    for (const intersection of intersections) {
      const id = this.entityMeshMap.get(intersection.object);
      if (id) {
        return id;
      }
    }

    return null;
  }

  public render(frameTimeMs: number): void {
    this.controls.update();
    this.updateCommandOverlay(frameTimeMs);
    this.renderer.render(this.scene, this.camera);
  }

  private rebuild(state: SectorUniverseState): void {
    disposeChildren(this.root);
    disposeChildren(this.connectionGroup);
    disposeChildren(this.transitGroup);
    this.nodes.clear();
    this.entityMeshMap.clear();
    this.transitMeshes.clear();

    for (const connection of state.connections) {
      this.connectionGroup.add(this.createConnectionLine(state, connection));
    }

    for (const system of state.systems) {
      const anchor = new THREE.Group();
      anchor.position.set(system.position.x, 0, system.position.y);
      const mesh = this.createSystemMesh(system, state);
      const alertRing = this.createAlertRing(system);
      const historyBadge = this.createHistoryBadge();
      const glow = this.createSystemGlow(system, state);
      const label = this.createSystemLabel(system);
      anchor.add(glow, mesh, alertRing, historyBadge, label);
      this.root.add(anchor);
      this.nodes.set(system.id, { anchor, mesh, alertRing, historyBadge, glow, label });
      this.entityMeshMap.set(mesh, system.id);
    }

    for (const transit of state.transits) {
      const mesh = this.createTransitMesh(transit, state);
      this.transitGroup.add(mesh);
      this.transitMeshes.set(transit.id, mesh);
    }
  }

  private updateNodes(state: SectorUniverseState): void {
    for (const system of state.systems) {
      const node = this.nodes.get(system.id);
      if (!node) {
        continue;
      }

      const hotspot = this.getHotspotProfile(system);
      const isActive = system.id === state.activeSystemId;

      node.anchor.position.set(system.position.x, 0, system.position.y);
      const meshMaterial = node.mesh.material;
      if (meshMaterial instanceof THREE.MeshStandardMaterial) {
        meshMaterial.emissiveIntensity =
          (isActive ? 1.55 : 1.05) + hotspot.emissiveBoost;
        meshMaterial.emissive.set(hotspot.color);
      }

      const ringMaterial = node.alertRing.material;
      if (ringMaterial instanceof THREE.MeshBasicMaterial) {
        ringMaterial.opacity =
          system.conflictState === "openConflict"
            ? 0.95
            : system.conflictState === "skirmish"
              ? 0.72
            : hotspot.kind !== "quiet"
              ? hotspot.ringOpacity
              : system.instability > 0.56
                ? 0.58
                : 0.24;
        ringMaterial.color.set(
          system.conflictState === "openConflict"
            ? "#ff6c74"
            : system.conflictState === "skirmish"
              ? "#ffae68"
              : hotspot.color,
        );
      }
      node.alertRing.scale.setScalar(
        1 +
          (system.conflictState === "openConflict"
            ? 0.24
            : system.conflictState === "skirmish"
              ? 0.16
              : hotspot.ringScaleBoost > 0
                ? hotspot.ringScaleBoost
                : system.instability * 0.12),
      );

      node.glow.scale.setScalar(
        1.9 + system.tradeImportance * 0.72 + system.resourceRichness * 0.28 + (isActive ? 0.48 : 0),
      );
      const glowMaterial = node.glow.material;
      if (glowMaterial instanceof THREE.SpriteMaterial) {
        glowMaterial.opacity = clamp(0.22 + system.tradeImportance * 0.24 + hotspot.emissiveBoost, 0.18, 0.62);
        glowMaterial.color.set(isActive ? "#9de8ff" : hotspot.color);
      }

      const labelMaterial = node.label.material;
      if (labelMaterial instanceof THREE.SpriteMaterial) {
        labelMaterial.opacity = isActive || system.worthAttention || system.colonized ? 0.94 : 0.66;
      }

      node.historyBadge.visible = hotspot.kind !== "quiet";
      if (node.historyBadge.visible) {
        node.historyBadge.position.set(0, 0.92, 0);
        node.historyBadge.scale.setScalar(hotspot.badgeScale * 2);
        const badgeMaterial = node.historyBadge.material;
        if (badgeMaterial instanceof THREE.MeshBasicMaterial) {
          badgeMaterial.color.set(hotspot.color);
          badgeMaterial.opacity = hotspot.opacity;
        }
      }
    }
  }

  private updateTransits(
    transits: SectorTransitRecord[],
    connections: SectorConnectionRecord[],
  ): void {
    for (const transit of transits) {
      const mesh = this.transitMeshes.get(transit.id);
      const connection = connections.find(
        (entry) =>
          (entry.fromSystemId === transit.fromSystemId && entry.toSystemId === transit.toSystemId) ||
          (entry.fromSystemId === transit.toSystemId && entry.toSystemId === transit.fromSystemId),
      );
      const from = this.nodes.get(transit.fromSystemId)?.anchor.position;
      const to = this.nodes.get(transit.toSystemId)?.anchor.position;

      if (!mesh || !connection || !from || !to) {
        continue;
      }

      const progress = 1 - transit.remainingHours / Math.max(transit.totalHours, 1);
      this.tempVectorA.lerpVectors(from, to, clamp(progress, 0, 1));
      mesh.position.copy(this.tempVectorA);
      mesh.position.y = 0.18;
      mesh.rotation.y = Math.atan2(to.x - from.x, to.z - from.z);
    }
  }

  private updateCommandOverlay(frameTimeMs: number): void {
    const feedback =
      this.activeCommandFeedback && this.activeCommandFeedback.expiresAtMs > frameTimeMs
        ? this.activeCommandFeedback
        : null;

    if (!feedback) {
      this.activeCommandFeedback = null;
    }

    const systemId = feedback?.receipt.systemId ?? this.commandPreviewSystemId;

    if (!systemId) {
      this.commandHalo.visible = false;
      this.commandRing.visible = false;
      return;
    }

    const node = this.nodes.get(systemId);

    if (!node) {
      this.commandHalo.visible = false;
      this.commandRing.visible = false;
      return;
    }

    const pulse = 0.5 + Math.sin(frameTimeMs * 0.008) * 0.5;
    const color = feedback
      ? feedback.receipt.ok
        ? "#93f2a8"
        : "#ff8a7b"
      : this.commandPreviewValid
        ? "#f2bc5e"
        : "#ff8a7b";
    const remaining = feedback
      ? clamp((feedback.expiresAtMs - frameTimeMs) / 2600, 0, 1)
      : 1;

    this.commandHalo.position.copy(node.anchor.position);
    this.commandHalo.position.y += 0.1;
    this.commandHalo.scale.setScalar(
      feedback
        ? 3.0 + (1 - remaining) * 2.4 + pulse * 0.22
        : 2.85 + pulse * 0.34,
    );
    this.commandHalo.visible = true;

    const haloMaterial = this.commandHalo.material;
    if (haloMaterial instanceof THREE.SpriteMaterial) {
      haloMaterial.color.set(color);
      haloMaterial.opacity = feedback
        ? clamp(0.18 + remaining * 0.5 + pulse * 0.08, 0.12, 0.74)
        : this.commandPreviewValid
          ? 0.28 + pulse * 0.18
          : 0.2 + pulse * 0.12;
    }

    this.commandRing.position.copy(node.anchor.position);
    this.commandRing.position.y += 0.12;
    this.commandRing.scale.setScalar(
      feedback
        ? 1 + (1 - remaining) * 1.35
        : 1 + pulse * 0.08,
    );
    this.commandRing.visible = true;

    const ringMaterial = this.commandRing.material;
    if (ringMaterial instanceof THREE.MeshBasicMaterial) {
      ringMaterial.color.set(color);
      ringMaterial.opacity = feedback
        ? clamp(remaining * (0.62 + pulse * 0.18), 0, 0.86)
        : this.commandPreviewValid
          ? 0.48 + pulse * 0.16
          : 0.32 + pulse * 0.1;
    }
  }

  private createSystemMesh(
    summary: SectorSystemSummaryRecord,
    state: SectorUniverseState,
  ): THREE.Mesh {
    const dominantFactionId = summary.factionPresence[0]?.factionId;
    const dominantFaction = state.factions.find((faction) => faction.id === dominantFactionId);
    const geometry = new THREE.SphereGeometry(0.48 + summary.resourceRichness * 0.26, 20, 20);
    const material = new THREE.MeshStandardMaterial({
      color: dominantFaction?.color ?? "#f5e6a6",
      emissive: new THREE.Color(dominantFaction?.color ?? "#f5e6a6").multiplyScalar(0.5),
      emissiveIntensity:
        1.05 +
        Math.min(summary.legendIds.length * 0.08 + summary.aftermathMarkerIds.length * 0.05, 0.3),
      roughness: 0.45,
      metalness: 0.08,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.y = 0.02;
    return mesh;
  }

  private createSystemGlow(
    summary: SectorSystemSummaryRecord,
    state: SectorUniverseState,
  ): THREE.Sprite {
    const dominantFactionId = summary.factionPresence[0]?.factionId;
    const dominantFaction = state.factions.find((faction) => faction.id === dominantFactionId);
    const material = new THREE.SpriteMaterial({
      map: this.haloTexture,
      color: dominantFaction?.color ?? "#7dc3ff",
      transparent: true,
      opacity: clamp(0.22 + summary.tradeImportance * 0.22, 0.18, 0.54),
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.position.y = -0.02;
    sprite.scale.setScalar(1.9 + summary.tradeImportance * 0.72 + summary.resourceRichness * 0.28);
    return sprite;
  }

  private createSystemLabel(summary: SectorSystemSummaryRecord): THREE.Sprite {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 64;
    const context = canvas.getContext("2d");

    if (!context) {
      throw new Error("Unable to create sector label context.");
    }

    const detail =
      summary.conflictState === "openConflict"
        ? "WAR"
        : summary.conflictState === "skirmish"
          ? "SKIRMISH"
          : summary.colonized
            ? `${summary.colonyCount}C ${summary.stationCount}S`
            : summary.knownForTags[0]?.toUpperCase() ?? summary.starClass.toUpperCase();

    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "rgba(8, 12, 24, 0.68)";
    this.roundRect(context, 8, 10, 240, 44, 8);
    context.fill();
    context.strokeStyle = summary.worthAttention ? "rgba(255, 215, 122, 0.82)" : "rgba(132, 199, 255, 0.5)";
    context.lineWidth = 2;
    this.roundRect(context, 8, 10, 240, 44, 8);
    context.stroke();
    context.font = "700 18px system-ui, sans-serif";
    context.fillStyle = "rgba(238, 247, 255, 0.96)";
    context.fillText(this.fitLabel(summary.name, 18), 18, 30);
    context.font = "600 10px system-ui, sans-serif";
    context.fillStyle = "rgba(161, 215, 255, 0.88)";
    context.fillText(detail, 18, 45);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      opacity: summary.worthAttention || summary.colonized ? 0.9 : 0.66,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.position.set(0, 1.15, 0);
    sprite.scale.set(2.7, 0.68, 1);
    return sprite;
  }

  private createAlertRing(summary: SectorSystemSummaryRecord): THREE.Mesh {
    const geometry = new THREE.TorusGeometry(0.78, 0.05, 8, 32);
    const material = new THREE.MeshBasicMaterial({
      color:
        summary.conflictState === "openConflict"
          ? "#ff6c74"
          : summary.conflictState === "skirmish"
            ? "#ffae68"
            : summary.legendIds.length > 0
              ? "#ffd77a"
              : summary.aftermathMarkerIds.length > 0
                ? "#ff9f80"
            : summary.instability > 0.56
              ? "#ffd782"
              : "#7dc3ff",
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.x = Math.PI / 2;
    return mesh;
  }

  private createConnectionLine(
    state: SectorUniverseState,
    connection: SectorConnectionRecord,
  ): THREE.Line {
    const from = state.systems.find((summary) => summary.id === connection.fromSystemId);
    const to = state.systems.find((summary) => summary.id === connection.toSystemId);

    if (!from || !to) {
      throw new Error("Sector connection is missing one of its systems.");
    }

    const geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(from.position.x, 0, from.position.y),
      new THREE.Vector3(to.position.x, 0, to.position.y),
    ]);
    const material = new THREE.LineBasicMaterial({
      color: "#6f89c9",
      transparent: true,
      opacity: clamp(connection.tradeWeight * 0.75, 0.16, 0.72),
      depthWrite: false,
    });
    return new THREE.Line(geometry, material);
  }

  private createTransitMesh(
    transit: SectorTransitRecord,
    state: SectorUniverseState,
  ): THREE.Mesh {
    const faction = state.factions.find((entry) => entry.id === transit.factionId);
    const geometry = new THREE.ConeGeometry(0.12, 0.36, 3);
    const material = new THREE.MeshBasicMaterial({
      color: faction?.color ?? "#ffffff",
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.y = 0.18;
    const wake = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.haloTexture,
        color: faction?.color ?? "#ffffff",
        transparent: true,
        opacity: 0.3,
        depthWrite: false,
      }),
    );
    wake.scale.set(0.82, 0.42, 1);
    wake.position.set(0, -0.02, -0.15);
    mesh.add(wake);
    return mesh;
  }

  private createHistoryBadge(): THREE.Mesh {
    const geometry = new THREE.OctahedronGeometry(0.12, 0);
    const material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      opacity: 0,
    });
    const badge = new THREE.Mesh(geometry, material);
    badge.visible = false;
    badge.position.y = 0.92;
    return badge;
  }

  private getHotspotProfile(summary: SectorSystemSummaryRecord): {
    kind: "quiet" | "legendary" | "ruined" | "scarred" | "salvage";
    color: string;
    badgeScale: number;
    opacity: number;
    ringOpacity: number;
    ringScaleBoost: number;
    emissiveBoost: number;
  } {
    const markerCount = summary.aftermathMarkerIds.length;
    const ruinCount = summary.ruinMarkerIds.length;
    const legendCount = summary.legendIds.length;
    const activePressure = Math.max(summary.instability, summary.tradeImportance);
    const salvageScore = summary.salvageInterest;
    const hotspotScore = summary.historicalHotspotScore;

    if (legendCount > 0) {
      return {
        kind: "legendary",
        color: "#ffd76d",
        badgeScale: 0.64 + Math.min(legendCount * 0.04 + hotspotScore * 0.05, 0.14),
        opacity: 0.94,
        ringOpacity: 0.62,
        ringScaleBoost: 0.18,
        emissiveBoost: 0.18,
      };
    }

    if (ruinCount > 0) {
      return {
        kind: "ruined",
        color: "#ff946f",
        badgeScale: 0.6 + Math.min(ruinCount * 0.03 + summary.dangerScore * 0.08, 0.12),
        opacity: 0.9,
        ringOpacity: 0.58,
        ringScaleBoost: 0.16,
        emissiveBoost: 0.12,
      };
    }

    if (markerCount > 0) {
      return {
        kind: "scarred",
        color: "#ffbf73",
        badgeScale: 0.56 + Math.min(markerCount * 0.025 + summary.dangerScore * 0.06, 0.1),
        opacity: 0.82,
        ringOpacity: 0.52,
        ringScaleBoost: 0.12,
        emissiveBoost: 0.08,
      };
    }

    if (salvageScore > 0.2 || summary.relicInterest > 0.12 || hotspotScore > 0.42 || activePressure > 0.7) {
      return {
        kind: "salvage",
        color: "#8ec9ff",
        badgeScale: 0.54 + Math.min(salvageScore * 0.28 + summary.relicInterest * 0.18, 0.1),
        opacity: 0.72,
        ringOpacity: 0.48,
        ringScaleBoost: 0.1,
        emissiveBoost: 0.06,
      };
    }

    return {
      kind: "quiet",
      color: "#7dc3ff",
      badgeScale: 0,
      opacity: 0,
      ringOpacity: 0.24,
      ringScaleBoost: 0,
      emissiveBoost: 0,
    };
  }

  private createStarfield(): THREE.Points {
    const count = 900;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const random = this.createSeededRandom(0x5ec70a);

    for (let index = 0; index < count; index += 1) {
      const radius = 90 + random() * 80;
      const angle = random() * Math.PI * 2;
      const offset = index * 3;
      positions[offset] = Math.cos(angle) * radius;
      positions[offset + 1] = (random() - 0.5) * 18;
      positions[offset + 2] = Math.sin(angle) * radius;
      colors[offset] = 0.55 + random() * 0.35;
      colors[offset + 1] = 0.6 + random() * 0.28;
      colors[offset + 2] = 0.74 + random() * 0.22;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    return new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        size: 0.2,
        transparent: true,
        opacity: 0.85,
        vertexColors: true,
        depthWrite: false,
      }),
    );
  }

  private createHaloTexture(): THREE.Texture {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 128;
    const context = canvas.getContext("2d");

    if (!context) {
      throw new Error("Unable to create sector halo context.");
    }

    const gradient = context.createRadialGradient(64, 64, 6, 64, 64, 64);
    gradient.addColorStop(0, "rgba(166, 236, 255, 0.96)");
    gradient.addColorStop(0.32, "rgba(125, 195, 255, 0.54)");
    gradient.addColorStop(0.7, "rgba(125, 195, 255, 0.14)");
    gradient.addColorStop(1, "rgba(125, 195, 255, 0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);

    return new THREE.CanvasTexture(canvas);
  }

  private fitLabel(label: string, maxLength: number): string {
    return label.length > maxLength ? `${label.slice(0, maxLength - 1)}.` : label;
  }

  private roundRect(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number,
  ): void {
    context.beginPath();
    context.moveTo(x + radius, y);
    context.lineTo(x + width - radius, y);
    context.quadraticCurveTo(x + width, y, x + width, y + radius);
    context.lineTo(x + width, y + height - radius);
    context.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    context.lineTo(x + radius, y + height);
    context.quadraticCurveTo(x, y + height, x, y + height - radius);
    context.lineTo(x, y + radius);
    context.quadraticCurveTo(x, y, x + radius, y);
    context.closePath();
  }

  private createSeededRandom(seed: number): () => number {
    let state = seed >>> 0;

    return () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 0x100000000;
    };
  }

  private readonly handleResize = (): void => {
    const width = Math.max(this.host.clientWidth, 320);
    const height = Math.max(this.host.clientHeight, 240);
    const internalWidth = Math.max(1, Math.floor(width * this.internalResolutionScale));
    const internalHeight = Math.max(1, Math.floor(height * this.internalResolutionScale));

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(internalWidth, internalHeight, false);
    this.renderer.domElement.style.width = `${width}px`;
    this.renderer.domElement.style.height = `${height}px`;
  };
}
