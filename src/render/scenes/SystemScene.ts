import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { clamp } from "../../core/shared/math";
import { resolveFleetWorldPosition } from "../../core/sim/fleets/fleetPosition";
import { getLocalOrbitPosition } from "../../core/sim/orbits/orbitMath";
import {
  getCurrentSystemSolarFlareIntensity,
} from "../../core/sim/powers/godPowerSystem";
import type {
  GodPowerApplicationResult,
  GodPowerPreviewResult,
} from "../../core/sim/powers/powerTypes";
import type {
  BattleRecord,
  FleetRecord,
  OrbitalBodyRecord,
  StarSystemState,
  StationRecord,
  TradeRouteRecord,
} from "../../core/gen/systemTypes";
import type { AftermathMarkerRecord } from "../../core/history/historyTypes";
import { createFleetIntentLine, updateFleetIntentLine } from "../overlays/createFleetIntentLine";
import { createOrbitLine } from "../overlays/createOrbitLine";
import { createTradeRouteLine, updateTradeRouteLine } from "../overlays/createTradeRouteLine";
import { disposeChildren, disposeObjectTree } from "../threeLifecycle";

interface VisualNode {
  anchor: THREE.Object3D;
  mesh: THREE.Object3D;
  orbitLine?: THREE.LineLoop;
}

export class SystemScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly root = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly entityMeshMap = new Map<THREE.Object3D, string>();
  private readonly nodes = new Map<string, VisualNode>();
  private readonly tradeOverlayGroup = new THREE.Group();
  private readonly tradeLines = new Map<string, THREE.Line>();
  private readonly fleetIntentGroup = new THREE.Group();
  private readonly fleetIntentLines = new Map<string, THREE.Line>();
  private readonly battleMarkerGroup = new THREE.Group();
  private readonly historicalMarkerGroup = new THREE.Group();
  private readonly host: HTMLElement;
  private readonly selectionHalo: THREE.Sprite;
  private readonly glowTexture: THREE.Texture;
  private readonly starfield: THREE.Points;
  private readonly selectionBox = new THREE.Box3();
  private readonly selectionSphere = new THREE.Sphere();
  private readonly worldPosition = new THREE.Vector3();
  private readonly tempVectorA = new THREE.Vector3();
  private readonly tempVectorB = new THREE.Vector3();
  private systemState: StarSystemState | null = null;
  private internalResolutionScale = 0.55;
  private tradeOverlayVisible = true;
  private structureSignature = "";
  private historicalMarkerSignature = "";
  private powerPreviewHighlightIds = new Set<string>();
  private powerFeedbackHighlightIds = new Set<string>();
  private modifierStyleByEntity = new Map<string, { color: string; intensity: number }>();
  private blessedFleetIds = new Set<string>();
  private historicalMarkers: AftermathMarkerRecord[] = [];
  private activePowerFeedback:
    | {
        result: GodPowerApplicationResult;
        expiresAtMs: number;
      }
    | null = null;

  public constructor(host: HTMLElement) {
    this.host = host;
    this.scene = new THREE.Scene();
    this.scene.add(
      this.root,
      this.tradeOverlayGroup,
      this.fleetIntentGroup,
      this.battleMarkerGroup,
      this.historicalMarkerGroup,
    );

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 200);
    this.camera.position.set(0, 2.4, 6.8);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.domElement.className = "world-canvas";
    this.host.append(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.8;
    this.controls.maxDistance = 18;

    const ambientLight = new THREE.AmbientLight(0x8ba4ff, 1.15);
    const keyLight = new THREE.PointLight(0xffd48b, 4.8, 40, 2);
    keyLight.position.set(0, 0, 0);
    this.scene.add(ambientLight, keyLight);

    this.starfield = this.createStarfield();
    this.scene.add(this.starfield);

    const haloTexture = this.createHaloTexture();
    this.glowTexture = haloTexture;
    const haloMaterial = new THREE.SpriteMaterial({
      map: haloTexture,
      color: 0xffd68a,
      transparent: true,
      depthWrite: false,
    });
    this.selectionHalo = new THREE.Sprite(haloMaterial);
    this.selectionHalo.visible = false;
    this.scene.add(this.selectionHalo);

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

  public setTradeOverlayVisible(enabled: boolean): void {
    this.tradeOverlayVisible = enabled;
    this.tradeOverlayGroup.visible = enabled;
  }

  public setPowerPreview(preview: GodPowerPreviewResult | null): void {
    this.powerPreviewHighlightIds = new Set(preview?.highlightEntityIds ?? []);
  }

  public setHistoricalMarkers(markers: AftermathMarkerRecord[]): void {
    this.historicalMarkers = markers;
    const signature = markers.map((marker) => marker.markerId).join("|");

    if (signature !== this.historicalMarkerSignature) {
      this.historicalMarkerSignature = signature;
      if (this.systemState) {
        this.rebuildHistoricalMarkers(this.systemState);
      }
    }
  }

  public triggerPowerFeedback(result: GodPowerApplicationResult): void {
    this.activePowerFeedback = {
      result,
      expiresAtMs: performance.now() + 2400,
    };
    this.powerFeedbackHighlightIds = new Set(result.highlightEntityIds ?? []);
  }

  public setSystem(state: StarSystemState): void {
    const structureSignature = this.buildStructureSignature(state);
    const expectedNodeCount =
      state.bodies.length + state.stations.length + state.fleets.length + state.battles.length;
    const needsRebuild =
      !this.systemState ||
      this.systemState.id !== state.id ||
      this.nodes.size !== expectedNodeCount ||
      this.tradeLines.size !== state.tradeRoutes.length ||
      this.fleetIntentLines.size !== state.fleets.length ||
      this.structureSignature !== structureSignature;

    this.systemState = state;
    this.structureSignature = structureSignature;

    if (needsRebuild) {
      this.rebuildScene(state);
    }

    this.refreshPowerCaches(state);
    this.updateBodyTransforms(state);
    this.updateFleetTransforms(state);
    this.updateBattleMarkers(state);
    this.updateHistoricalMarkerTransforms(state);
    this.updateTradeRoutes(state.tradeRoutes);
    this.updateFleetIntentRoutes(state);
    this.updatePowerVisuals(state, performance.now());
  }

  public setSelectedEntity(entityId: string | null): void {
    if (!entityId) {
      this.selectionHalo.visible = false;
      return;
    }

    const node = this.nodes.get(entityId);

    if (!node) {
      this.selectionHalo.visible = false;
      return;
    }

    this.selectionBox.setFromObject(node.mesh).getBoundingSphere(this.selectionSphere);
    this.selectionHalo.position.copy(node.anchor.getWorldPosition(this.worldPosition));
    this.selectionHalo.scale.setScalar(Math.max(this.selectionSphere.radius * 3, 0.16));
    this.selectionHalo.visible = true;
  }

  public pick(clientX: number, clientY: number): string | null {
    const bounds = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - bounds.left) / bounds.width) * 2 - 1;
    this.pointer.y = -((clientY - bounds.top) / bounds.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    const intersections = this.raycaster.intersectObjects([...this.entityMeshMap.keys()], false);

    for (const intersection of intersections) {
      const entityId = this.entityMeshMap.get(intersection.object);
      if (entityId) {
        return entityId;
      }
    }

    return null;
  }

  public render(frameTimeMs: number): void {
    this.controls.update();
    this.starfield.rotation.y = frameTimeMs * 0.00001;
    if (this.systemState) {
      this.updatePowerVisuals(this.systemState, frameTimeMs);
    }
    this.renderer.render(this.scene, this.camera);
  }

  private rebuildScene(state: StarSystemState): void {
    this.entityMeshMap.clear();
    this.nodes.clear();
    this.tradeLines.clear();
    this.fleetIntentLines.clear();
    disposeChildren(this.root);
    disposeChildren(this.tradeOverlayGroup);
    disposeChildren(this.fleetIntentGroup);
    disposeChildren(this.battleMarkerGroup);
    disposeChildren(this.historicalMarkerGroup);

    const bodyLookup = new Map<string, OrbitalBodyRecord>();
    for (const body of state.bodies) {
      bodyLookup.set(body.id, body);
    }

    const star = bodyLookup.get(state.starId);
    if (!star) {
      throw new Error("System is missing its star.");
    }

    const starAnchor = new THREE.Group();
    this.root.add(starAnchor);
    const starNode = {
      anchor: starAnchor,
      mesh: this.createBodyMesh(star),
    };
    this.nodes.set(star.id, starNode);
    starAnchor.add(starNode.mesh);
    this.entityMeshMap.set(starNode.mesh, star.id);

    for (const body of state.bodies.filter((record) => record.id !== star.id)) {
      this.attachOrbitalRecord(body);
    }

    for (const station of state.stations) {
      this.attachStationRecord(station);
    }

    for (const fleet of state.fleets) {
      this.attachFleetRecord(fleet);
    }

    for (const battle of state.battles) {
      this.attachBattleMarker(battle);
    }

    for (const route of state.tradeRoutes) {
      this.attachTradeRoute(route);
    }

    this.rebuildHistoricalMarkers(state);
    this.tradeOverlayGroup.visible = this.tradeOverlayVisible;
  }

  private attachOrbitalRecord(body: OrbitalBodyRecord): void {
    const parentAnchor = this.resolveParentAnchor(body.parentId);
    const anchor = new THREE.Group();
    const mesh = this.createBodyMesh(body);
    anchor.add(mesh);
    parentAnchor.add(anchor);

    const visualNode: VisualNode = { anchor, mesh };

    if (body.orbit) {
      const orbitLine = createOrbitLine(
        body.orbit,
        body.color,
        body.kind === "moon" ? 0.28 : 0.38,
      );
      orbitLine.userData.baseOpacity = body.kind === "moon" ? 0.28 : 0.38;
      orbitLine.userData.baseColorHex = new THREE.Color(body.color).getHex();
      parentAnchor.add(orbitLine);
      visualNode.orbitLine = orbitLine;
    }

    this.nodes.set(body.id, visualNode);
    this.entityMeshMap.set(mesh, body.id);
  }

  private attachStationRecord(station: StationRecord): void {
    const parentAnchor = this.resolveParentAnchor(station.parentId);
    const anchor = new THREE.Group();
    const mesh = this.createStationMesh(station);
    anchor.add(mesh);
    parentAnchor.add(anchor);

    const orbitLine = createOrbitLine(station.orbit, station.color, 0.22);
    orbitLine.userData.baseOpacity = 0.22;
    orbitLine.userData.baseColorHex = new THREE.Color(station.color).getHex();
    parentAnchor.add(orbitLine);

    this.nodes.set(station.id, { anchor, mesh, orbitLine });
    this.entityMeshMap.set(mesh, station.id);
  }

  private attachFleetRecord(fleet: FleetRecord): void {
    const anchor = new THREE.Group();
    const mesh = this.createFleetMesh(fleet);
    anchor.add(mesh);
    this.root.add(anchor);
    this.nodes.set(fleet.id, { anchor, mesh });
    this.entityMeshMap.set(mesh, fleet.id);

    const intentLine = createFleetIntentLine(fleet);
    this.fleetIntentGroup.add(intentLine);
    this.fleetIntentLines.set(fleet.id, intentLine);
  }

  private attachBattleMarker(battle: BattleRecord): void {
    const anchor = new THREE.Group();
    const mesh = this.createBattleMarkerMesh(battle);
    anchor.add(mesh);
    this.battleMarkerGroup.add(anchor);
    this.nodes.set(battle.id, { anchor, mesh });
    this.entityMeshMap.set(mesh, battle.id);
  }

  private updateBodyTransforms(state: StarSystemState): void {
    const timeDays = state.simulationTimeHours / 24;

    for (const body of state.bodies) {
      const node = this.nodes.get(body.id);
      if (!node) {
        continue;
      }

      if (body.orbit) {
        const position = getLocalOrbitPosition(body.orbit, timeDays);
        node.anchor.position.set(position.x, position.y, position.z);
      } else {
        node.anchor.position.set(0, 0, 0);
      }
    }

    for (const station of state.stations) {
      const node = this.nodes.get(station.id);

      if (!node) {
        continue;
      }

      const position = getLocalOrbitPosition(station.orbit, timeDays);
      node.anchor.position.set(position.x, position.y, position.z);
      const pulse = 1 + Math.sin(timeDays * Math.PI * 0.8) * 0.06;
      node.mesh.scale.setScalar(pulse);
    }
  }

  private updateFleetTransforms(state: StarSystemState): void {
    const timeDays = state.simulationTimeHours / 24;
    const orbitLookup = this.createOrbitLookup(state);

    for (const fleet of state.fleets) {
      const node = this.nodes.get(fleet.id);

      if (!node) {
        continue;
      }

      const position = resolveFleetWorldPosition(fleet, orbitLookup, timeDays);
      const offset = this.getFleetOffset(fleet.id);
      node.anchor.position.set(position.x + offset.x, position.y + offset.y, position.z + offset.z);
      const pulse = 0.92 + fleet.strength / 170 + Math.sin(timeDays * 1.7 + offset.x * 8) * 0.04;
      node.mesh.scale.setScalar(pulse);
    }
  }

  private updateBattleMarkers(state: StarSystemState): void {
    const orbitLookup = this.createOrbitLookup(state);
    const timeDays = state.simulationTimeHours / 24;

    for (const battle of state.battles) {
      const node = this.nodes.get(battle.id);
      if (!node) {
        continue;
      }

      const position = resolveFleetWorldPosition(
        {
          id: battle.id,
          name: battle.locationName,
          ownerFactionId: battle.participatingFactionIds[0] ?? "",
          color: "#ffffff",
          doctrine: "line",
          homeEntityId: battle.locationEntityId,
          currentEntityId: battle.locationEntityId,
          originEntityId: battle.locationEntityId,
          destinationEntityId: null,
          missionType: "hold",
          mode: "orbiting",
          strength: 0,
          supply: 0,
          morale: 0,
          readiness: 0,
          sensorStrength: 0,
          bombardmentStrength: 0,
          blockadeStrength: 0,
          escortWeight: 0,
          transitProgress: 0,
          etaHours: 0,
          transitTotalHours: 0,
          routeEntityIds: [battle.locationEntityId],
          intentLabel: "",
          recentAction: "",
        },
        orbitLookup,
        timeDays,
      );
      node.anchor.position.set(position.x, position.y, position.z);
      node.mesh.scale.setScalar(1 + Math.sin(timeDays * 2.2) * 0.1);
      const material = (node.mesh as THREE.Mesh).material;
      if (material instanceof THREE.MeshBasicMaterial) {
        material.color.set(
          battle.battleState === "resolved" || battle.battleState === "archived"
            ? "#ffd38c"
            : "#ff6d72",
        );
        material.opacity =
          battle.battleState === "resolved" || battle.battleState === "archived" ? 0.58 : 0.88;
      }
    }
  }

  private rebuildHistoricalMarkers(state: StarSystemState): void {
    disposeChildren(this.historicalMarkerGroup);

    for (const marker of this.historicalMarkers) {
      const mesh = this.createHistoricalMarkerMesh(marker);
      mesh.name = marker.markerId;
      this.historicalMarkerGroup.add(mesh);
    }

    this.updateHistoricalMarkerTransforms(state);
  }

  private updateHistoricalMarkerTransforms(state: StarSystemState): void {
    const targetByMarker = new Map<string, string>();

    for (const marker of this.historicalMarkers) {
      let targetId = marker.locationId;

      if (!this.nodes.has(targetId)) {
        const colony = state.colonies.find((entry) => entry.id === marker.locationId);
        if (colony) {
          targetId = colony.locationEntityId;
        } else if (marker.locationScope === "system") {
          targetId = state.starId;
        }
      }

      targetByMarker.set(marker.markerId, targetId);
    }

    const worldPosition = this.worldPosition;
    for (const child of this.historicalMarkerGroup.children) {
      const targetId = targetByMarker.get(child.name);
      const targetNode = targetId ? this.nodes.get(targetId) : null;

      if (!targetNode) {
        child.visible = false;
        continue;
      }

      targetNode.anchor.getWorldPosition(worldPosition);
      child.position.copy(worldPosition);
      child.position.y += 0.16;
      child.visible = true;
    }
  }

  private attachTradeRoute(route: TradeRouteRecord): void {
    const line = createTradeRouteLine(route);
    this.tradeOverlayGroup.add(line);
    this.tradeLines.set(route.id, line);
  }

  private updateTradeRoutes(routes: readonly TradeRouteRecord[]): void {
    const start = this.tempVectorA;
    const end = this.tempVectorB;

    for (const route of routes) {
      const line = this.tradeLines.get(route.id);
      const fromNode = this.nodes.get(route.fromStationId);
      const toNode = this.nodes.get(route.toStationId);

      if (!line || !fromNode || !toNode) {
        continue;
      }

      fromNode.anchor.getWorldPosition(start);
      toNode.anchor.getWorldPosition(end);
      updateTradeRouteLine(line, route, start, end);
    }
  }

  private updateFleetIntentRoutes(state: StarSystemState): void {
    const orbitLookup = this.createOrbitLookup(state);
    const timeDays = state.simulationTimeHours / 24;
    const start = this.tempVectorA;
    const end = this.tempVectorB;

    for (const fleet of state.fleets) {
      const line = this.fleetIntentLines.get(fleet.id);
      const node = this.nodes.get(fleet.id);

      if (!line || !node) {
        continue;
      }

      if (!fleet.destinationEntityId) {
        line.visible = false;
        continue;
      }

      const destinationPosition = resolveFleetWorldPosition(
        {
          ...fleet,
          currentEntityId: fleet.destinationEntityId,
          originEntityId: fleet.destinationEntityId,
          destinationEntityId: null,
          mode: "orbiting",
          transitProgress: 0,
          etaHours: 0,
          transitTotalHours: 0,
        },
        orbitLookup,
        timeDays,
      );

      node.anchor.getWorldPosition(start);
      end.set(destinationPosition.x, destinationPosition.y, destinationPosition.z);
      updateFleetIntentLine(line, fleet, start, end);
      const material = line.material;
      if (material instanceof THREE.LineBasicMaterial) {
        const isHighlighted =
          this.powerPreviewHighlightIds.has(fleet.id) ||
          this.powerFeedbackHighlightIds.has(fleet.id) ||
          this.blessedFleetIds.has(fleet.id);
        material.opacity = clamp(material.opacity + (isHighlighted ? 0.2 : 0), 0.18, 0.92);
        if (isHighlighted) {
          material.color.set("#8ce9ff");
        } else {
          material.color.set(fleet.color);
        }
      }
      line.visible = true;
    }
  }

  private resolveParentAnchor(parentId: string | null): THREE.Object3D {
    if (!parentId) {
      return this.root;
    }

    const node = this.nodes.get(parentId);

    if (!node) {
      throw new Error(`Parent anchor ${parentId} is missing from the scene graph.`);
    }

    return node.anchor;
  }

  private createBodyMesh(body: OrbitalBodyRecord): THREE.Object3D {
    const geometry =
      body.kind === "star"
        ? new THREE.IcosahedronGeometry(body.radius, 3)
        : new THREE.SphereGeometry(
            body.radius,
            body.kind === "moon" ? 20 : 28,
            body.kind === "moon" ? 20 : 28,
          );
    const material = new THREE.MeshStandardMaterial({
      color: body.color,
      emissive:
        body.kind === "star"
          ? new THREE.Color(body.color)
          : new THREE.Color(body.color).multiplyScalar(0.08),
      emissiveIntensity: body.kind === "star" ? 1.15 : 0.5,
      roughness: body.kind === "star" ? 0.2 : 0.92,
      metalness: body.kind === "star" ? 0 : 0.08,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.baseEmissiveIntensity = material.emissiveIntensity;
    mesh.userData.baseEmissiveHex = material.emissive.getHex();

    const glow = this.createGlowSprite(
      body.color,
      body.kind === "star" ? 0.72 : body.kind === "planet" ? 0.24 : 0.16,
      body.radius * (body.kind === "star" ? 5.1 : body.kind === "planet" ? 2.6 : 2.2),
    );
    mesh.add(glow);

    if (body.kind === "planet" && this.hashString(body.id) % 3 === 0) {
      const ringGeometry = new THREE.TorusGeometry(body.radius * 1.45, body.radius * 0.045, 8, 48);
      const ringMaterial = new THREE.MeshBasicMaterial({
        color: new THREE.Color(body.color).lerp(new THREE.Color("#dceaff"), 0.45),
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeometry, ringMaterial);
      ring.rotation.set(Math.PI / 2.8, Math.PI / 7, 0);
      mesh.add(ring);
    }

    if (body.kind === "moon") {
      const terminatorGeometry = new THREE.CircleGeometry(body.radius * 0.62, 20);
      const terminatorMaterial = new THREE.MeshBasicMaterial({
        color: "#080d1c",
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      });
      const terminator = new THREE.Mesh(terminatorGeometry, terminatorMaterial);
      terminator.position.set(body.radius * 0.16, body.radius * 0.02, body.radius * 0.72);
      mesh.add(terminator);
    }

    return mesh;
  }

  private createStationMesh(station: StationRecord): THREE.Object3D {
    const geometry =
      station.role === "solarCollector"
        ? new THREE.OctahedronGeometry(0.04, 1)
        : new THREE.BoxGeometry(0.06, 0.03, 0.06);
    const material = new THREE.MeshStandardMaterial({
      color: station.color,
      emissive: new THREE.Color(station.color).multiplyScalar(0.25),
      emissiveIntensity: 1.1,
      roughness: 0.55,
      metalness: 0.42,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.set(Math.PI / 5, Math.PI / 4, 0);
    mesh.userData.baseEmissiveIntensity = material.emissiveIntensity;
    mesh.userData.baseEmissiveHex = material.emissive.getHex();
    mesh.add(this.createGlowSprite(station.color, 0.32, 0.28));

    const mastMaterial = new THREE.MeshBasicMaterial({
      color: "#d6ecff",
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
    });
    const mast = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.12, 0.015), mastMaterial);
    mesh.add(mast);

    if (station.role === "solarCollector") {
      const panelMaterial = new THREE.MeshBasicMaterial({
        color: "#78d8ff",
        transparent: true,
        opacity: 0.68,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const leftPanel = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.055), panelMaterial);
      const rightPanel = leftPanel.clone();
      leftPanel.position.x = -0.095;
      rightPanel.position.x = 0.095;
      mesh.add(leftPanel, rightPanel);
    } else {
      const dock = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.006, 6, 24), mastMaterial);
      dock.rotation.x = Math.PI / 2;
      mesh.add(dock);
    }
    return mesh;
  }

  private createFleetMesh(fleet: FleetRecord): THREE.Object3D {
    const geometry =
      fleet.doctrine === "line"
        ? new THREE.BoxGeometry(0.08, 0.026, 0.08)
        : fleet.doctrine === "interceptor"
          ? new THREE.ConeGeometry(0.04, 0.12, 4)
          : fleet.doctrine === "raider"
            ? new THREE.TetrahedronGeometry(0.06, 0)
            : fleet.doctrine === "siege"
              ? new THREE.CylinderGeometry(0.03, 0.06, 0.12, 6)
              : new THREE.OctahedronGeometry(0.06, 0);
    const material = new THREE.MeshStandardMaterial({
      color: fleet.color,
      emissive: new THREE.Color(fleet.color).multiplyScalar(0.34),
      emissiveIntensity: 1.1,
      roughness: 0.4,
      metalness: 0.52,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.set(Math.PI / 2.4, Math.PI / 5, Math.PI / 8);
    mesh.userData.baseEmissiveIntensity = material.emissiveIntensity;
    mesh.userData.baseEmissiveHex = material.emissive.getHex();

    const strengthScale = clamp(fleet.strength / 120, 0.18, 0.72);
    mesh.add(this.createGlowSprite(fleet.color, 0.26 + strengthScale * 0.2, 0.34 + strengthScale));

    const pennantMaterial = new THREE.MeshBasicMaterial({
      color: fleet.color,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const pennant = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.12, 3), pennantMaterial);
    pennant.position.z = -0.075;
    pennant.rotation.x = Math.PI / 2;
    mesh.add(pennant);
    return mesh;
  }

  private createBattleMarkerMesh(battle: BattleRecord): THREE.Object3D {
    const color =
      battle.battleState === "resolved" || battle.battleState === "archived"
        ? "#ffd38c"
        : "#ff6d72";
    const geometry = new THREE.TorusGeometry(0.14, 0.016, 10, 32);
    const material = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: battle.battleState === "resolved" || battle.battleState === "archived" ? 0.58 : 0.88,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.x = Math.PI / 2;
    mesh.userData.baseOpacity = material.opacity;
    mesh.userData.baseColorHex = material.color.getHex();
    const flareA = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.012, 0.012),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: material.opacity * 0.88,
        depthWrite: false,
      }),
    );
    const flareB = flareA.clone();
    flareA.rotation.z = Math.PI / 4;
    flareB.rotation.z = -Math.PI / 4;
    mesh.add(flareA, flareB);
    return mesh;
  }

  private createHistoricalMarkerMesh(marker: AftermathMarkerRecord): THREE.Object3D {
    const color =
      marker.type === "wreckField"
        ? "#ffb36c"
        : marker.type === "ruinSite"
          ? "#d39a7f"
          : marker.type === "shatteredOrbit"
            ? "#ff7f8d"
            : marker.type === "goldenAgeSite"
              ? "#7fe1ff"
              : "#ffd77a";
    const geometry =
      marker.type === "wreckField" || marker.type === "historicBlockade"
        ? new THREE.TorusGeometry(0.08, 0.012, 8, 20)
        : new THREE.OctahedronGeometry(0.055, 0);
    const material = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.x = Math.PI / 2;
    return mesh;
  }

  private updatePowerVisuals(state: StarSystemState, frameTimeMs: number): void {
    const feedbackActive =
      this.activePowerFeedback && this.activePowerFeedback.expiresAtMs > frameTimeMs
        ? this.activePowerFeedback
        : null;

    if (!feedbackActive) {
      this.activePowerFeedback = null;
      this.powerFeedbackHighlightIds.clear();
    }

    const flareIntensity = getCurrentSystemSolarFlareIntensity(state);
    const pulse = 0.5 + Math.sin(frameTimeMs * 0.008) * 0.5;

    for (const [entityId, node] of this.nodes) {
      const style = this.modifierStyleByEntity.get(entityId);
      const isPreviewTarget = this.powerPreviewHighlightIds.has(entityId);
      const isFeedbackTarget = this.powerFeedbackHighlightIds.has(entityId);
      const highlightLevel =
        (isPreviewTarget ? 0.18 + pulse * 0.22 : 0) +
        (isFeedbackTarget ? 0.34 + pulse * 0.32 : 0) +
        (style ? 0.1 + style.intensity * 0.18 : 0);

      this.applyMeshHighlight(node.mesh, style?.color, highlightLevel);
      this.applyOrbitHighlight(node.orbitLine, style?.color, isPreviewTarget, highlightLevel);
    }

    const starNode = this.nodes.get(state.starId);
    if (starNode) {
      this.applyMeshHighlight(
        starNode.mesh,
        "#ffd37b",
        flareIntensity > 0 ? flareIntensity * (0.22 + pulse * 0.24) : 0,
      );
    }
  }

  private refreshPowerCaches(state: StarSystemState): void {
    this.modifierStyleByEntity = this.buildModifierStyleMap(state);
    this.blessedFleetIds = new Set(
      state.fleetModifiers
        .filter((modifier) => modifier.sourceType === "power")
        .map((modifier) => modifier.targetId),
    );
  }

  private buildModifierStyleMap(
    state: StarSystemState,
  ): Map<string, { color: string; intensity: number }> {
    const styles = new Map<string, { color: string; intensity: number }>();
    const flareIntensity = getCurrentSystemSolarFlareIntensity(state);
    const assign = (entityId: string, color: string, intensity: number) => {
      const existing = styles.get(entityId);
      if (!existing || existing.intensity < intensity) {
        styles.set(entityId, { color, intensity });
      }
    };

    for (const colony of state.colonies) {
      const powerModifier = colony.eventModifiers.find((modifier) => modifier.sourceType === "power");
      if (!powerModifier) {
        continue;
      }

      const color =
        powerModifier.sourceId === "oreBloom"
          ? "#ffe07a"
          : powerModifier.sourceId === "inspireResearch"
            ? "#6fd8ff"
            : powerModifier.sourceId === "inciteRevolt"
              ? "#ff8a7b"
              : "#ffd38c";
      assign(colony.locationEntityId, color, 0.8);
    }

    for (const targetId of this.blessedFleetIds) {
      assign(targetId, "#8beaff", 0.85);
    }

    if (flareIntensity > 0) {
      assign(state.starId, "#ffb36c", flareIntensity);
    }

    return styles;
  }

  private applyMeshHighlight(
    object: THREE.Object3D,
    color: string | undefined,
    intensity: number,
  ): void {
    const mesh = object as THREE.Mesh;

    if (mesh.material instanceof THREE.MeshStandardMaterial) {
      const baseIntensity = Number(mesh.userData.baseEmissiveIntensity ?? mesh.material.emissiveIntensity ?? 1);
      mesh.material.emissiveIntensity = baseIntensity + Math.max(intensity, 0);
      mesh.material.emissive.set(color ?? Number(mesh.userData.baseEmissiveHex ?? 0xffffff));
      return;
    }

    if (mesh.material instanceof THREE.MeshBasicMaterial) {
      const baseOpacity = Number(mesh.userData.baseOpacity ?? mesh.material.opacity ?? 1);
      mesh.material.opacity = clamp(baseOpacity + intensity * 0.18, 0.2, 1);
      mesh.material.color.set(color ?? Number(mesh.userData.baseColorHex ?? 0xffffff));
    }
  }

  private applyOrbitHighlight(
    orbitLine: THREE.LineLoop | undefined,
    color: string | undefined,
    isPreviewTarget: boolean,
    highlightLevel: number,
  ): void {
    if (!orbitLine) {
      return;
    }

    const material = orbitLine.material;

    if (!(material instanceof THREE.LineBasicMaterial)) {
      return;
    }

    const baseOpacity = Number(orbitLine.userData.baseOpacity ?? material.opacity ?? 0.3);
    material.opacity = clamp(
      baseOpacity + (isPreviewTarget ? 0.26 : 0) + highlightLevel * 0.12,
      0.16,
      0.92,
    );

    material.color.set(
      color && (isPreviewTarget || highlightLevel > 0.16)
        ? color
        : Number(orbitLine.userData.baseColorHex ?? 0xffffff),
    );
  }

  private buildStructureSignature(state: StarSystemState): string {
    const bodySignature = state.bodies
      .map((body) =>
        [
          body.id,
          body.orbit?.semiMajorAxis.toFixed(4) ?? "root",
          body.orbit?.eccentricity.toFixed(4) ?? "0",
          body.orbit?.inclination.toFixed(4) ?? "0",
        ].join(":"),
      )
      .join("|");
    const stationSignature = state.stations
      .map((station) =>
        [
          station.id,
          station.orbit.semiMajorAxis.toFixed(4),
          station.orbit.eccentricity.toFixed(4),
          station.orbit.inclination.toFixed(4),
        ].join(":"),
      )
      .join("|");

    return `${state.id}::${bodySignature}::${stationSignature}::${state.fleets.length}::${state.battles.length}`;
  }

  private createStarfield(): THREE.Points {
    const starCount = 1200;
    const positions = new Float32Array(starCount * 3);
    const colors = new Float32Array(starCount * 3);
    const random = this.createSeededRandom(0x5157e2);

    for (let index = 0; index < starCount; index += 1) {
      const radius = 35 + random() * 55;
      const theta = random() * Math.PI * 2;
      const phi = Math.acos(2 * random() - 1);
      const offset = index * 3;
      positions[offset] = radius * Math.sin(phi) * Math.cos(theta);
      positions[offset + 1] = radius * Math.cos(phi);
      positions[offset + 2] = radius * Math.sin(phi) * Math.sin(theta);

      const tint = random();
      colors[offset] = 0.55 + tint * 0.45;
      colors[offset + 1] = 0.6 + tint * 0.25;
      colors[offset + 2] = 0.7 + tint * 0.3;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    const material = new THREE.PointsMaterial({
      size: 0.12,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.85,
      vertexColors: true,
      depthWrite: false,
    });

    return new THREE.Points(geometry, material);
  }

  private createGlowSprite(color: string, opacity: number, scale: number): THREE.Sprite {
    const material = new THREE.SpriteMaterial({
      map: this.glowTexture,
      color,
      transparent: true,
      opacity,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.scale.setScalar(scale);
    return sprite;
  }

  private createHaloTexture(): THREE.Texture {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 128;
    const context = canvas.getContext("2d");

    if (!context) {
      throw new Error("Unable to create halo canvas context.");
    }

    const gradient = context.createRadialGradient(64, 64, 8, 64, 64, 64);
    gradient.addColorStop(0, "rgba(255, 236, 183, 0.95)");
    gradient.addColorStop(0.28, "rgba(255, 206, 122, 0.65)");
    gradient.addColorStop(0.55, "rgba(255, 184, 85, 0.2)");
    gradient.addColorStop(1, "rgba(255, 184, 85, 0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);

    return new THREE.CanvasTexture(canvas);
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

  private createOrbitLookup(
    state: StarSystemState,
  ): Map<string, { id: string; orbit?: OrbitalBodyRecord["orbit"] }> {
    const lookup = new Map<string, { id: string; orbit?: OrbitalBodyRecord["orbit"] }>();

    for (const body of state.bodies) {
      lookup.set(body.id, {
        id: body.id,
        orbit: body.orbit,
      });
    }

    for (const station of state.stations) {
      lookup.set(station.id, {
        id: station.id,
        orbit: station.orbit,
      });
    }

    return lookup;
  }

  private getFleetOffset(fleetId: string): THREE.Vector3 {
    let hash = 0;

    for (let index = 0; index < fleetId.length; index += 1) {
      hash = (hash * 31 + fleetId.charCodeAt(index)) >>> 0;
    }

    const radius = 0.045 + (hash % 7) * 0.006;
    const angle = (hash % 360) * (Math.PI / 180);
    return new THREE.Vector3(
      Math.cos(angle) * radius,
      ((hash % 5) - 2) * 0.012,
      Math.sin(angle) * radius,
    );
  }

  private hashString(value: string): number {
    let hash = 0;

    for (let index = 0; index < value.length; index += 1) {
      hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
    }

    return hash;
  }

  private createSeededRandom(seed: number): () => number {
    let state = seed >>> 0;

    return () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 0x100000000;
    };
  }
}
