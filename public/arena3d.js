import * as THREE from "three";

/**
 * Cyber Arena v2 — Architectural 60 FPS Three.js 3D Cyber Range
 * Art-directed for B3IQ's Light Studio & Dark Data Hall themes.
 */

const NODE_LAYOUTS = {
  "edge-gw": { x: -1.85, z: 1.05 },
  "auth-iam": { x: -0.75, z: -1.55 },
  "target": { x: 1.15, z: 0.15 },
  "db": { x: 3.55, z: -1.5 },
  "secrets-vault": { x: 2.7, z: 1.65 },
  "egress-wall": { x: 4.65, z: 0.15 },
};

const SHORT_NODE_LABELS = {
  "Edge API Gateway": "Edge GW",
  "Auth & JWT Signer": "Auth IAM",
  "Settlement Worker": "Settlement",
  "Egress Perimeter": "Egress Gate",
  "Tenant Router": "Tenant GW",
  "Session Auth": "Auth IAM",
  "Audit Store": "Audit DB",
  "Agent Ingress": "Ingress",
  "Tool Policy IAM": "Policy IAM",
  "Vector Memory": "Vector DB",
  "Webhook Edge": "Webhook GW",
  "Build Signer": "Signer",
  "Artifact Registry": "Registry",
};

const RED_ORIGIN = new THREE.Vector3(-5.55, 0, 0.35);
const WORKCELL_CENTER = new THREE.Vector3(1.45, 0, 0.05);
const WORKCELL_W = 8.5;
const WORKCELL_D = 5.3;

const COLORS = {
  cobalt: new THREE.Color("#306aff"),
  cobaltBright: new THREE.Color("#5693ff"),
  cobaltDeep: new THREE.Color("#0c3eff"),
  emerald: new THREE.Color("#00c85a"),
  emeraldSoft: new THREE.Color("#31de7b"),
  coral: new THREE.Color("#ff354c"),
  coralSoft: new THREE.Color("#ff687b"),
  amber: new THREE.Color("#ffb800"),
  neutralLight: new THREE.Color("#a1a1aa"),
  neutralDark: new THREE.Color("#52525b"),
};

function easeOutCubic(t) {
  return 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
}

function makeContactShadowTexture() {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d");
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  grad.addColorStop(0, "rgba(12, 14, 20, 0.34)");
  grad.addColorStop(0.55, "rgba(12, 14, 20, 0.12)");
  grad.addColorStop(1, "rgba(12, 14, 20, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function makeArchitecturalGridTexture(isDark) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d");
  ctx.fillStyle = isDark ? "#0d0e13" : "#eff1f5";
  ctx.fillRect(0, 0, 512, 512);

  // Subtle architectural minor grid
  ctx.strokeStyle = isDark ? "rgba(255,255,255,0.032)" : "rgba(15,23,42,0.045)";
  ctx.lineWidth = 1;
  const step = 32;
  for (let i = 0; i <= 512; i += step) {
    ctx.beginPath();
    ctx.moveTo(i + 0.5, 0);
    ctx.lineTo(i + 0.5, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i + 0.5);
    ctx.lineTo(512, i + 0.5);
    ctx.stroke();
  }

  // Major intersection crosshairs
  ctx.fillStyle = isDark ? "rgba(86,147,255,0.18)" : "rgba(48,106,255,0.22)";
  for (let x = 0; x <= 512; x += 128) {
    for (let y = 0; y <= 512; y += 128) {
      ctx.fillRect(x - 1, y - 1, 3, 3);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, 9);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class CyberArena3D {
  constructor(canvas, labelsLayer, callbacks = {}) {
    this.canvas = canvas;
    this.labelsLayer = labelsLayer;
    this.callbacks = callbacks;
    this.isDark = document.documentElement.dataset.theme === "dark";
    this.reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches || false;

    this.disposed = false;
    this.hidden = false;
    this.hoveredNodeId = null;
    this.canInject = false;
    this.opponentMode = "railway";
    this.redLabel = "Railway Cloud";

    // Camera spherical orbit state (smoothly damped)
    this.defaultCam = { theta: -0.11, phi: 0.96, radius: 13.4, targetX: 0.15, targetY: 0.72, targetZ: 0.1 };
    this.camCur = { ...this.defaultCam };
    this.camGoal = { ...this.defaultCam };
    this.pointerNorm = { x: 0, y: 0 };
    this.dragging = false;
    this.dragMoved = false;
    this.dragStart = { x: 0, y: 0, theta: 0, phi: 0 };

    // Dynamic state collections
    this.nodeMeshes = new Map();
    this.nodeGroups = new Map();
    this.nodePins = new Map();
    this.nodeData = new Map();
    this.busLines = [];
    this.busPackets = [];
    this.attackArcs = [];
    this.ripples = [];
    this.sparks = [];
    this.callouts = [];
    this.targetNodeId = "payments-api";

    // Shield & swarm state
    this.shieldActive = false;
    this.shieldProgress = 0;
    this.egressFlash = 0;
    this.parentGlow = 0;
    this.swarmTotal = 24;
    this.vmShards = [];
    this.vmTethers = [];

    this.#initRenderer();
    this.#initLights();
    this.#initEnvironment();
    this.#initAttackerTower();
    this.#initWorkcellPlinth();
    this.#initShieldDome();
    this.#initMicroVmPool();
    this.#initInteraction();

    this.clock = new THREE.Clock();
    this.elapsed = 0;
    this.#animate();
  }

  #initRenderer() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.1, 120);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.isDark ? 1.08 : 1.04;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.raycaster = new THREE.Raycaster();
    this.rayPointer = new THREE.Vector2(-10, -10);
    this.shadowTex = makeContactShadowTexture();

    this.#resize();
    this.resizeObserver = new ResizeObserver(() => this.#resize());
    this.resizeObserver.observe(this.canvas.parentElement || this.canvas);

    this.onVisChange = () => {
      this.hidden = document.hidden;
    };
    document.addEventListener("visibilitychange", this.onVisChange);
  }

  #resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = Math.max(320, parent.clientWidth);
    const h = Math.max(280, parent.clientHeight);
    this.width = w;
    this.height = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  #initLights() {
    this.hemiLight = new THREE.HemisphereLight(0xffffff, 0xd4d8e2, 0.95);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfffaf2, 1.45);
    this.keyLight.position.set(7.5, 13.5, 8.5);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 2;
    this.keyLight.shadow.camera.far = 35;
    this.keyLight.shadow.camera.left = -10;
    this.keyLight.shadow.camera.right = 10;
    this.keyLight.shadow.camera.top = 8;
    this.keyLight.shadow.camera.bottom = -8;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.radius = 3.5;
    this.scene.add(this.keyLight);

    // Cool B3IQ architectural rim light
    this.rimLight = new THREE.DirectionalLight(0x6ba1ff, 0.72);
    this.rimLight.position.set(-8, 7, -7);
    this.scene.add(this.rimLight);

    // Subtle warm fill from front-left so anodized chassis planes separate cleanly
    this.fillLight = new THREE.DirectionalLight(0xeef2ff, 0.42);
    this.fillLight.position.set(-4, 4, 9);
    this.scene.add(this.fillLight);

    // Local point lights for dramatic focal emitters (kept local per B3IQ 3D spec)
    this.redBeaconLight = new THREE.PointLight(0xff354c, 1.4, 7.5, 1.8);
    this.redBeaconLight.position.set(RED_ORIGIN.x, 3.1, RED_ORIGIN.z);
    this.scene.add(this.redBeaconLight);

    this.blueCoreLight = new THREE.PointLight(0x306aff, 0.9, 8.5, 1.6);
    this.blueCoreLight.position.set(1.15, 2.2, 0.15);
    this.scene.add(this.blueCoreLight);
  }

  #initEnvironment() {
    this.floorTex = makeArchitecturalGridTexture(this.isDark);
    this.floorMat = new THREE.MeshStandardMaterial({
      map: this.floorTex,
      roughness: 0.88,
      metalness: 0.04,
    });
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(52, 52), this.floorMat);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -0.01;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    this.#applyThemeColors();
  }

  #initAttackerTower() {
    this.attackerGroup = new THREE.Group();
    this.attackerGroup.position.copy(RED_ORIGIN);

    // Contact shadow disc
    const sh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.7, 2.7),
      new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false, opacity: 0.85 }),
    );
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.01;
    this.attackerGroup.add(sh);

    // Base plinth
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x323644, metalness: 0.42, roughness: 0.38 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.2, 1.6), baseMat);
    base.position.y = 0.1;
    base.castShadow = true;
    base.receiveShadow = true;
    this.attackerGroup.add(base);

    // Main sculpted anodized cloud tower + metallic edge highlight
    this.attackerBodyMat = new THREE.MeshStandardMaterial({ color: 0x393e4f, metalness: 0.46, roughness: 0.34 });
    const towerGeo = new THREE.BoxGeometry(1.22, 2.15, 1.22);
    const tower = new THREE.Mesh(towerGeo, this.attackerBodyMat);
    tower.position.y = 1.26;
    tower.castShadow = true;
    tower.receiveShadow = true;
    this.attackerGroup.add(tower);

    const towerEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(towerGeo),
      new THREE.LineBasicMaterial({ color: 0xff687b, transparent: true, opacity: 0.42 }),
    );
    towerEdges.position.copy(tower.position);
    this.attackerGroup.add(towerEdges);

    // Horizontal blade ribs
    const ribMat = new THREE.MeshStandardMaterial({ color: 0x222530, metalness: 0.55, roughness: 0.35 });
    for (let i = 0; i < 4; i++) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.075, 1.28), ribMat);
      rib.position.y = 0.52 + i * 0.48;
      this.attackerGroup.add(rib);
    }

    // Front vertical coral emitter bar
    this.attackerLedMat = new THREE.MeshStandardMaterial({
      color: COLORS.coral,
      emissive: COLORS.coral,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    });
    const ledStrip = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.65, 0.06), this.attackerLedMat);
    ledStrip.position.set(0.42, 1.26, 0.6);
    this.attackerGroup.add(ledStrip);

    // Top emitter dish + pulsing beacon sphere
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.56, 0.16, 24), ribMat);
    cap.position.y = 2.41;
    this.attackerGroup.add(cap);

    this.attackerBeaconMat = new THREE.MeshStandardMaterial({
      color: COLORS.coral,
      emissive: COLORS.coral,
      emissiveIntensity: 2.2,
      roughness: 0.15,
    });
    this.attackerBeacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 1), this.attackerBeaconMat);
    this.attackerBeacon.position.y = 2.78;
    this.attackerGroup.add(this.attackerBeacon);

    // Floating orbital radar ring around beacon
    this.attackerRingMat = new THREE.MeshBasicMaterial({
      color: COLORS.coral,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    });
    this.attackerRing = new THREE.Mesh(new THREE.RingGeometry(0.44, 0.50, 40), this.attackerRingMat);
    this.attackerRing.rotation.x = -Math.PI / 2;
    this.attackerRing.position.y = 2.72;
    this.attackerGroup.add(this.attackerRing);

    this.scene.add(this.attackerGroup);

    // Attacker projected HTML pin
    const pin = document.createElement("div");
    pin.className = "ca-pin";
    pin.dataset.kind = "attacker";
    pin.innerHTML = `<span class="ca-pin-dot"></span><span class="ca-pin-label">Railway Cloud</span>`;
    this.labelsLayer.appendChild(pin);
    this.attackerPin = pin;
  }

  #initWorkcellPlinth() {
    this.workcellGroup = new THREE.Group();
    this.workcellGroup.position.copy(WORKCELL_CENTER);

    // Plinth architectural slab
    this.plinthMat = new THREE.MeshStandardMaterial({
      color: this.isDark ? 0x15171e : 0xffffff,
      metalness: this.isDark ? 0.35 : 0.08,
      roughness: this.isDark ? 0.42 : 0.45,
    });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(WORKCELL_W, 0.22, WORKCELL_D), this.plinthMat);
    slab.position.y = 0.11;
    slab.receiveShadow = true;
    slab.castShadow = true;
    this.workcellGroup.add(slab);

    // Recessed matte inner pad
    this.padMat = new THREE.MeshStandardMaterial({
      color: this.isDark ? 0x111319 : 0xf6f7fa,
      metalness: 0.1,
      roughness: 0.72,
    });
    const pad = new THREE.Mesh(new THREE.BoxGeometry(WORKCELL_W - 0.3, 0.03, WORKCELL_D - 0.3), this.padMat);
    pad.position.y = 0.225;
    pad.receiveShadow = true;
    this.workcellGroup.add(pad);

    // Crisp glowing cobalt hairline perimeter rim around Workcell
    const rimGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(WORKCELL_W + 0.02, 0.24, WORKCELL_D + 0.02));
    this.perimeterLineMat = new THREE.LineBasicMaterial({
      color: COLORS.cobalt,
      transparent: true,
      opacity: 0.55,
    });
    const rimLines = new THREE.LineSegments(rimGeo, this.perimeterLineMat);
    rimLines.position.y = 0.12;
    this.workcellGroup.add(rimLines);

    // Translucent glass egress: deny perimeter barriers (low architectural glass curb + right high shield wall)
    this.glassWallMat = new THREE.MeshPhysicalMaterial({
      color: COLORS.cobalt,
      emissive: COLORS.cobalt,
      emissiveIntensity: 0.12,
      transparent: true,
      opacity: 0.08,
      roughness: 0.15,
      metalness: 0.1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const wallH = 0.72;
    const northWall = new THREE.Mesh(new THREE.PlaneGeometry(WORKCELL_W, wallH), this.glassWallMat);
    northWall.position.set(0, 0.22 + wallH / 2, -WORKCELL_D / 2);
    this.workcellGroup.add(northWall);

    const southWall = new THREE.Mesh(new THREE.PlaneGeometry(WORKCELL_W, wallH), this.glassWallMat);
    southWall.position.set(0, 0.22 + wallH / 2, WORKCELL_D / 2);
    this.workcellGroup.add(southWall);

    const westWall = new THREE.Mesh(new THREE.PlaneGeometry(WORKCELL_D, wallH), this.glassWallMat);
    westWall.rotation.y = Math.PI / 2;
    westWall.position.set(-WORKCELL_W / 2, 0.22 + wallH / 2, 0);
    this.workcellGroup.add(westWall);

    // Right wall = prominent Egress: Deny firewall barrier!
    this.egressBarrierMat = new THREE.MeshPhysicalMaterial({
      color: COLORS.cobalt,
      emissive: COLORS.emerald,
      emissiveIntensity: 0.22,
      transparent: true,
      opacity: 0.16,
      roughness: 0.12,
      metalness: 0.15,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.egressBarrier = new THREE.Mesh(new THREE.PlaneGeometry(WORKCELL_D, 1.55), this.egressBarrierMat);
    this.egressBarrier.rotation.y = Math.PI / 2;
    this.egressBarrier.position.set(WORKCELL_W / 2, 0.22 + 0.775, 0);
    this.workcellGroup.add(this.egressBarrier);

    const egressRim = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(WORKCELL_D, 1.55)),
      new THREE.LineBasicMaterial({ color: COLORS.emerald, transparent: true, opacity: 0.55 }),
    );
    egressRim.rotation.y = Math.PI / 2;
    egressRim.position.copy(this.egressBarrier.position);
    this.workcellGroup.add(egressRim);

    // 4 Corner Pylons
    const pylonGeo = new THREE.CylinderGeometry(0.055, 0.065, 0.92, 12);
    const pylonMat = new THREE.MeshStandardMaterial({ color: 0x3f3f46, metalness: 0.65, roughness: 0.28 });
    const tipGeo = new THREE.SphereGeometry(0.065, 12, 12);
    this.pylonTipMat = new THREE.MeshStandardMaterial({
      color: COLORS.cobalt,
      emissive: COLORS.cobalt,
      emissiveIntensity: 1.5,
    });
    const corners = [
      [-WORKCELL_W / 2, -WORKCELL_D / 2],
      [WORKCELL_W / 2, -WORKCELL_D / 2],
      [-WORKCELL_W / 2, WORKCELL_D / 2],
      [WORKCELL_W / 2, WORKCELL_D / 2],
    ];
    for (const [cx, cz] of corners) {
      const p = new THREE.Mesh(pylonGeo, pylonMat);
      p.position.set(cx, 0.22 + 0.46, cz);
      this.workcellGroup.add(p);
      const t = new THREE.Mesh(tipGeo, this.pylonTipMat);
      t.position.set(cx, 0.22 + 0.95, cz);
      this.workcellGroup.add(t);
    }

    // Subtle WAN bridge dashed track from External Tower to Workcell
    const wanPoints = [
      new THREE.Vector3(RED_ORIGIN.x + 0.85, 0.06, RED_ORIGIN.z),
      new THREE.Vector3(WORKCELL_CENTER.x - WORKCELL_W / 2 - 0.1, 0.06, 0.45),
    ];
    const wanGeo = new THREE.BufferGeometry().setFromPoints(wanPoints);
    this.wanLineMat = new THREE.LineDashedMaterial({
      color: COLORS.coral,
      dashSize: 0.22,
      gapSize: 0.18,
      transparent: true,
      opacity: 0.4,
    });
    const wanLine = new THREE.Line(wanGeo, this.wanLineMat);
    wanLine.computeLineDistances();
    this.scene.add(wanLine);

    this.scene.add(this.workcellGroup);
  }

  #initShieldDome() {
    this.shieldGroup = new THREE.Group();
    this.shieldGroup.position.set(1.15, 0.24, 0.15);
    this.shieldGroup.visible = false;

    // Translucent hemisphere geodesic shield over the Target Service
    const domeGeo = new THREE.SphereGeometry(2.15, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.55);
    this.shieldShellMat = new THREE.MeshPhysicalMaterial({
      color: COLORS.cobalt,
      emissive: COLORS.emerald,
      emissiveIntensity: 0.24,
      transparent: true,
      opacity: 0.14,
      roughness: 0.14,
      metalness: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.shieldShell = new THREE.Mesh(domeGeo, this.shieldShellMat);
    this.shieldGroup.add(this.shieldShell);

    const wireGeo = new THREE.SphereGeometry(2.17, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);
    this.shieldWireMat = new THREE.LineBasicMaterial({
      color: COLORS.cobalt,
      transparent: true,
      opacity: 0.42,
    });
    this.shieldWire = new THREE.LineSegments(new THREE.WireframeGeometry(wireGeo), this.shieldWireMat);
    this.shieldGroup.add(this.shieldWire);

    // Ground glow ring around target service
    this.shieldRingMat = new THREE.MeshBasicMaterial({
      color: COLORS.emerald,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.shieldRing = new THREE.Mesh(new THREE.RingGeometry(1.98, 2.16, 64), this.shieldRingMat);
    this.shieldRing.rotation.x = -Math.PI / 2;
    this.shieldRing.position.y = 0.02;
    this.shieldGroup.add(this.shieldRing);

    // Persistent deflected attack-arc visual when sealed (tells the Red->Shield deflection story in 1 glance!)
    const arcStart = new THREE.Vector3(RED_ORIGIN.x, 2.78, RED_ORIGIN.z);
    const arcImpact = new THREE.Vector3(1.15 - 1.92, 1.48, 0.22);
    const arcCtrl = arcStart.clone().lerp(arcImpact, 0.5).add(new THREE.Vector3(0, 2.1, -0.25));
    const persistCurve = new THREE.QuadraticBezierCurve3(arcStart, arcCtrl, arcImpact);
    this.persistArcCurve = persistCurve;
    this.persistArc = new THREE.Mesh(
      new THREE.TubeGeometry(persistCurve, 40, 0.024, 8, false),
      new THREE.MeshBasicMaterial({ color: COLORS.coral, transparent: true, opacity: 0.58 }),
    );
    this.persistArc.visible = false;
    this.scene.add(this.persistArc);

    // Persistent deflection impact ring right on the shield wall
    this.deflectDisc = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.34, 28),
      new THREE.MeshBasicMaterial({ color: COLORS.emerald, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
    );
    this.deflectDisc.position.copy(arcImpact);
    this.deflectDisc.lookAt(arcStart);
    this.deflectDisc.visible = false;
    this.scene.add(this.deflectDisc);

    // Traveling deflected probe pulse along persistent arc
    this.persistBolt = new THREE.Mesh(
      new THREE.SphereGeometry(0.095, 10, 10),
      new THREE.MeshBasicMaterial({ color: COLORS.coral }),
    );
    this.persistBolt.visible = false;
    this.scene.add(this.persistBolt);
    this.persistBoltT = 0;

    this.scene.add(this.shieldGroup);
  }

  #initMicroVmPool() {
    // Pre-allocate 40 Firecracker MicroVM crystalline shards + laser tethers (zero runtime GC!)
    this.swarmGroup = new THREE.Group();
    this.scene.add(this.swarmGroup);

    const shardGeo = new THREE.OctahedronGeometry(0.165, 0);
    const wireGeo = new THREE.EdgesGeometry(shardGeo);

    for (let i = 0; i < 40; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: COLORS.cobaltDeep,
        emissive: COLORS.cobalt,
        emissiveIntensity: this.isDark ? 1.35 : 0.72,
        metalness: 0.25,
        roughness: 0.22,
      });
      const mesh = new THREE.Mesh(shardGeo, mat);
      const edgeMat = new THREE.LineBasicMaterial({
        color: this.isDark ? 0xdbeafe : 0x052ecd,
        transparent: true,
        opacity: 0.85,
      });
      const edges = new THREE.LineSegments(wireGeo, edgeMat);
      mesh.add(edges);
      mesh.visible = false;
      this.swarmGroup.add(mesh);

      // Tether beam back to target core
      const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
      const lineMat = new THREE.LineBasicMaterial({
        color: COLORS.cobalt,
        transparent: true,
        opacity: 0.42,
      });
      const tether = new THREE.Line(lineGeo, lineMat);
      tether.visible = false;
      this.swarmGroup.add(tether);

      this.vmShards.push({
        index: i,
        mesh,
        mat,
        edgeMat,
        tether,
        lineMat,
        status: "hidden", // hidden | launching | running | verified | winner
        spawnProgress: 0,
        ringTier: i < 16 ? 0 : 1,
        angleOffset: 0,
        radius: 1.55,
        height: 1.65,
        agentId: null,
        sandboxId: null,
      });
    }
  }

  #initInteraction() {
    const c = this.canvas;
    const onDown = (e) => {
      if (e.button !== 0) return;
      this.dragging = true;
      this.dragMoved = false;
      this.dragStart = { x: e.clientX, y: e.clientY, theta: this.camGoal.theta, phi: this.camGoal.phi };
      c.classList.add("dragging");
      c.setPointerCapture?.(e.pointerId);
    };

    const onMove = (e) => {
      const rect = c.getBoundingClientRect();
      this.pointerNorm.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNorm.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.rayPointer.set(this.pointerNorm.x, this.pointerNorm.y);

      if (this.dragging) {
        const dx = e.clientX - this.dragStart.x;
        const dy = e.clientY - this.dragStart.y;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) this.dragMoved = true;
        this.camGoal.theta = THREE.MathUtils.clamp(this.dragStart.theta - dx * 0.0052, -0.95, 0.85);
        this.camGoal.phi = THREE.MathUtils.clamp(this.dragStart.phi - dy * 0.0042, 0.56, 1.32);
        return;
      }

      this.#updateHover(e.clientX - rect.left, e.clientY - rect.top);
    };

    const onUp = (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      c.classList.remove("dragging");
      c.releasePointerCapture?.(e.pointerId);
      if (!this.dragMoved && this.hoveredNodeId && this.canInject) {
        this.callbacks.onRackClick?.(this.hoveredNodeId);
      }
    };

    const onLeave = () => {
      this.dragging = false;
      c.classList.remove("dragging");
      this.hoveredNodeId = null;
      c.classList.remove("pointer-node");
      this.callbacks.onHoverNode?.(null);
    };

    c.addEventListener("pointerdown", onDown);
    c.addEventListener("pointermove", onMove);
    c.addEventListener("pointerup", onUp);
    c.addEventListener("pointerleave", onLeave);
  }

  #updateHover(px, py) {
    const hitMeshes = Array.from(this.nodeMeshes.values());
    if (!hitMeshes.length) return;
    this.raycaster.setFromCamera(this.rayPointer, this.camera);
    const hits = this.raycaster.intersectObjects(hitMeshes, false);
    if (hits.length > 0) {
      const nodeId = hits[0].object.userData.nodeId;
      this.hoveredNodeId = nodeId;
      this.canvas.classList.toggle("pointer-node", Boolean(this.canInject));
      this.callbacks.onHoverNode?.(this.nodeData.get(nodeId) || null, px, py, this.canInject);
    } else if (this.hoveredNodeId) {
      this.hoveredNodeId = null;
      this.canvas.classList.remove("pointer-node");
      this.callbacks.onHoverNode?.(null);
    }
  }

  resetCamera() {
    this.camGoal = { ...this.defaultCam };
  }

  setTheme(isDark) {
    this.isDark = Boolean(isDark);
    this.#applyThemeColors();
  }

  #applyThemeColors() {
    const bgHex = this.isDark ? 0x0c0d11 : 0xeff1f5;
    this.scene.background = new THREE.Color(bgHex);
    this.scene.fog = new THREE.Fog(bgHex, 20, 42);
    this.renderer.toneMappingExposure = this.isDark ? 1.12 : 1.04;

    if (this.floorMat) {
      if (this.floorTex) this.floorTex.dispose();
      this.floorTex = makeArchitecturalGridTexture(this.isDark);
      this.floorMat.map = this.floorTex;
      this.floorMat.needsUpdate = true;
    }

    if (this.hemiLight) {
      this.hemiLight.color.setHex(this.isDark ? 0xdbe7ff : 0xffffff);
      this.hemiLight.groundColor.setHex(this.isDark ? 0x2a3142 : 0xd6dae4);
      this.hemiLight.intensity = this.isDark ? 1.15 : 1.08;
    }
    if (this.keyLight) {
      this.keyLight.intensity = this.isDark ? 1.65 : 1.5;
    }
    if (this.rimLight) {
      this.rimLight.intensity = this.isDark ? 1.35 : 0.72;
    }
    if (this.fillLight) {
      this.fillLight.intensity = this.isDark ? 0.85 : 0.45;
    }

    if (this.plinthMat) {
      this.plinthMat.color.setHex(this.isDark ? 0x1d202b : 0xffffff);
      this.plinthMat.metalness = this.isDark ? 0.32 : 0.08;
    }
    if (this.padMat) {
      this.padMat.color.setHex(this.isDark ? 0x151822 : 0xf4f5f8);
    }

    for (const grp of this.nodeGroups.values()) {
      const bodyMat = grp.userData.bodyMat;
      const louverMat = grp.userData.louverMat;
      const edgeMat = grp.userData.edgeMat;
      if (bodyMat) {
        bodyMat.color.setHex(this.isDark ? 0x353a4c : 0xffffff);
        bodyMat.metalness = this.isDark ? 0.46 : 0.16;
        bodyMat.roughness = this.isDark ? 0.34 : 0.38;
      }
      if (louverMat) {
        louverMat.color.setHex(this.isDark ? 0x1c1f29 : 0xd6d8e0);
      }
      if (edgeMat) {
        edgeMat.color.setHex(this.isDark ? 0x626c88 : 0xc7cbd6);
        edgeMat.opacity = this.isDark ? 0.65 : 0.55;
      }
    }

    for (const s of this.vmShards) {
      if (s.edgeMat) {
        s.edgeMat.color.setHex(this.isDark ? 0xdbeafe : 0x052ecd);
      }
      if (s.status === "verified" || s.status === "running") {
        s.mat.emissiveIntensity = this.isDark ? 1.4 : 0.72;
      }
    }
  }

  #resolveNodePos(node, idx, targetId) {
    if (node.id === "edge-gw") return new THREE.Vector3(NODE_LAYOUTS["edge-gw"].x, 0.24, NODE_LAYOUTS["edge-gw"].z);
    if (node.id === "auth-iam") return new THREE.Vector3(NODE_LAYOUTS["auth-iam"].x, 0.24, NODE_LAYOUTS["auth-iam"].z);
    if (node.id === targetId || node.target) return new THREE.Vector3(NODE_LAYOUTS.target.x, 0.24, NODE_LAYOUTS.target.z);
    if (node.id === "secrets-vault") return new THREE.Vector3(NODE_LAYOUTS["secrets-vault"].x, 0.24, NODE_LAYOUTS["secrets-vault"].z);
    if (node.id === "egress-wall") return new THREE.Vector3(NODE_LAYOUTS["egress-wall"].x, 0.24, NODE_LAYOUTS["egress-wall"].z);
    // Remaining node = database/storage
    return new THREE.Vector3(NODE_LAYOUTS.db.x, 0.24, NODE_LAYOUTS.db.z);
  }

  setScenario(nodes, edges, targetNodeId, opponentMode = "railway") {
    this.targetNodeId = targetNodeId;
    this.opponentMode = opponentMode;
    this.redLabel = opponentMode === "fair_fight" ? "B3IQ Local Red" : "Railway Cloud";
    if (this.attackerPin) {
      this.attackerPin.querySelector(".ca-pin-label").textContent = this.redLabel;
    }

    // Clear old nodes & pins
    for (const grp of this.nodeGroups.values()) this.scene.remove(grp);
    for (const pin of this.nodePins.values()) pin.remove();
    for (const line of this.busLines) this.scene.remove(line);
    for (const pkt of this.busPackets) this.scene.remove(pkt.mesh);
    this.nodeGroups.clear();
    this.nodeMeshes.clear();
    this.nodePins.clear();
    this.nodeData.clear();
    this.busLines = [];
    this.busPackets = [];

    const posMap = new Map();

    nodes.forEach((n, idx) => {
      const pos = this.#resolveNodePos(n, idx, targetNodeId);
      posMap.set(n.id, pos);
      const isTarget = n.id === targetNodeId || Boolean(n.target);
      const grp = this.#buildServerRack(n, pos, isTarget);
      this.scene.add(grp);
      this.nodeGroups.set(n.id, grp);
      this.nodeData.set(n.id, { ...n, pos, isTarget });

      // Projected compact HTML pin (concise label to avoid visual crowding)
      const pin = document.createElement("div");
      pin.className = "ca-pin";
      pin.dataset.state = n.state || "healthy";
      if (isTarget) pin.dataset.target = "true";
      const shortLabel = SHORT_NODE_LABELS[n.label] || n.label;
      pin.innerHTML = `<span class="ca-pin-dot"></span><span>${shortLabel}</span>`;
      this.labelsLayer.appendChild(pin);
      this.nodePins.set(n.id, pin);
    });

    // Build 3D floor bus traces between connected racks
    const pktGeo = new THREE.SphereGeometry(0.055, 8, 8);
    edges.forEach((e, i) => {
      const a = posMap.get(e.from);
      const b = posMap.get(e.to);
      if (!a || !b) return;
      const p1 = new THREE.Vector3(a.x, 0.255, a.z);
      const p2 = new THREE.Vector3(b.x, 0.255, b.z);
      const mid = p1.clone().lerp(p2, 0.5);
      // Orthogonal architectural trace feel
      const elbow = new THREE.Vector3(mid.x, 0.255, p1.z);
      const elbow2 = new THREE.Vector3(mid.x, 0.255, p2.z);
      const pts = [p1, elbow, elbow2, p2];
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: this.isDark ? 0x3b4254 : 0xcbd2e1,
        transparent: true,
        opacity: 0.85,
      });
      const line = new THREE.Line(geo, mat);
      this.scene.add(line);
      this.busLines.push(line);

      // Subtle traveling bus pulse bead
      const pMat = new THREE.MeshBasicMaterial({ color: COLORS.cobaltBright, transparent: true, opacity: 0.72 });
      const mesh = new THREE.Mesh(pktGeo, pMat);
      this.scene.add(mesh);
      this.busPackets.push({ mesh, mat: pMat, pts, t: (i * 0.23) % 1, speed: 0.24 + (i % 3) * 0.06 });
    });

    const targetPos = posMap.get(targetNodeId) || new THREE.Vector3(NODE_LAYOUTS.target.x, 0.24, NODE_LAYOUTS.target.z);
    this.shieldGroup.position.set(targetPos.x, 0.24, targetPos.z);
    this.blueCoreLight.position.set(targetPos.x, 2.2, targetPos.z);

    this.resetVisualState();
  }

  #buildServerRack(node, pos, isTarget) {
    const grp = new THREE.Group();
    grp.position.copy(pos);

    const w = isTarget ? 1.12 : 0.84;
    const h = isTarget ? 1.62 : 1.18;
    const d = isTarget ? 0.96 : 0.78;

    // Grounded contact shadow disc
    const sh = new THREE.Mesh(
      new THREE.PlaneGeometry(w * 2.0, d * 2.0),
      new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false, opacity: 0.65 }),
    );
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.015;
    grp.add(sh);

    // Pedestal skirt (target service has cobalt-accented warm snapshot base!)
    const skirtMat = new THREE.MeshStandardMaterial({
      color: isTarget ? 0x1e2538 : 0x3f3f46,
      metalness: 0.55,
      roughness: 0.35,
    });
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(w + 0.12, 0.14, d + 0.12), skirtMat);
    skirt.position.y = 0.07;
    skirt.castShadow = true;
    skirt.receiveShadow = true;
    grp.add(skirt);

    // Main sculpted server enclosure + crisp metallic bevel edges
    const bodyMat = new THREE.MeshStandardMaterial({
      color: this.isDark ? 0x353a4c : 0xffffff,
      metalness: this.isDark ? 0.46 : 0.16,
      roughness: this.isDark ? 0.34 : 0.38,
    });
    const bodyGeo = new THREE.BoxGeometry(w, h, d);
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = 0.14 + h / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    body.userData.nodeId = node.id;
    grp.add(body);
    this.nodeMeshes.set(node.id, body);

    const edgeMat = new THREE.LineBasicMaterial({
      color: this.isDark ? 0x626c88 : 0xc7cbd6,
      transparent: true,
      opacity: this.isDark ? 0.65 : 0.55,
    });
    const bodyEdges = new THREE.LineSegments(new THREE.EdgesGeometry(bodyGeo), edgeMat);
    bodyEdges.position.copy(body.position);
    grp.add(bodyEdges);

    // Horizontal blade louver slots on front face
    const louverMat = new THREE.MeshStandardMaterial({
      color: this.isDark ? 0x1c1f29 : 0xd6d8e0,
      metalness: 0.35,
      roughness: 0.55,
    });
    const bladeCount = isTarget ? 5 : 4;
    for (let i = 0; i < bladeCount; i++) {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(w * 0.74, 0.055, 0.03), louverMat);
      slot.position.set(0, 0.36 + i * ((h - 0.42) / bladeCount), d / 2 + 0.008);
      grp.add(slot);
    }

    // 3 Asynchronous server LEDs (per B3IQ 3D spec!)
    const leds = [];
    for (let i = 0; i < 3; i++) {
      const ledMat = new THREE.MeshStandardMaterial({
        color: COLORS.cobalt,
        emissive: COLORS.cobalt,
        emissiveIntensity: 1.4,
        roughness: 0.2,
      });
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.045, 0.035), ledMat);
      led.position.set(-w * 0.28 + i * 0.12, h - 0.04, d / 2 + 0.012);
      grp.add(led);
      leds.push({ mat: ledMat, phase: Math.random() * Math.PI * 2, speed: 2.6 + i * 1.3 });
    }

    // Top illuminated status crown bar
    const crownMat = new THREE.MeshStandardMaterial({
      color: COLORS.neutralLight,
      emissive: COLORS.cobalt,
      emissiveIntensity: isTarget ? 0.65 : 0.15,
      roughness: 0.2,
      metalness: 0.2,
    });
    const crown = new THREE.Mesh(new THREE.BoxGeometry(w * 0.86, 0.065, d * 0.86), crownMat);
    crown.position.y = 0.14 + h + 0.035;
    grp.add(crown);

    // Warm parent Firecracker core glow ring under target service
    let parentRingMat = null;
    if (isTarget) {
      parentRingMat = new THREE.MeshBasicMaterial({
        color: COLORS.cobalt,
        transparent: true,
        opacity: 0.25,
        side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.74, 0.88, 36), parentRingMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.025;
      grp.add(ring);
    }

    grp.userData = {
      id: node.id,
      height: 0.14 + h,
      baseY: pos.y,
      bodyMat,
      louverMat,
      edgeMat,
      crownMat,
      leds,
      parentRingMat,
      state: node.state || "healthy",
      isTarget,
    };

    return grp;
  }

  resetVisualState() {
    this.shieldActive = false;
    this.shieldProgress = 0;
    this.shieldGroup.visible = false;
    if (this.persistArc) this.persistArc.visible = false;
    if (this.deflectDisc) this.deflectDisc.visible = false;
    if (this.persistBolt) this.persistBolt.visible = false;
    this.egressFlash = 0;
    this.parentGlow = 0;
    this.canInject = false;

    for (const s of this.vmShards) {
      s.status = "hidden";
      s.spawnProgress = 0;
      s.mesh.visible = false;
      s.tether.visible = false;
    }
    this.#clearTransients();
  }

  #clearTransients() {
    for (const a of this.attackArcs) {
      this.scene.remove(a.tube);
      this.scene.remove(a.bolt);
      a.tube.geometry.dispose();
      a.tubeMat.dispose();
    }
    this.attackArcs = [];
    for (const r of this.ripples) {
      this.scene.remove(r.mesh);
      r.mesh.geometry.dispose();
      r.mat.dispose();
    }
    this.ripples = [];
    for (const sp of this.sparks) {
      this.scene.remove(sp.mesh);
    }
    this.sparks = [];
    for (const c of this.callouts) {
      c.el.remove();
    }
    this.callouts = [];
  }

  setOpponentMode(mode) {
    this.opponentMode = mode;
    this.redLabel = mode === "fair_fight" ? "B3IQ Local Red" : "Railway Cloud";
    if (this.attackerPin) {
      this.attackerPin.querySelector(".ca-pin-label").textContent = this.redLabel;
    }
  }

  syncNodes(nodes, rangePatched, canInject = false) {
    this.canInject = Boolean(canInject);
    for (const n of nodes || []) {
      const grp = this.nodeGroups.get(n.id);
      const pin = this.nodePins.get(n.id);
      const info = this.nodeData.get(n.id);
      if (info) info.state = n.state;
      if (grp) grp.userData.state = n.state;
      if (pin) pin.dataset.state = n.state;
    }

    if (rangePatched && !this.shieldActive) {
      this.shieldActive = true;
      this.shieldGroup.visible = true;
      if (this.persistArc) this.persistArc.visible = true;
      if (this.deflectDisc) this.deflectDisc.visible = true;
      if (this.persistBolt) this.persistBolt.visible = true;
      this.#spawnRipple(this.shieldGroup.position.clone().add(new THREE.Vector3(0, 0.5, 0)), COLORS.emerald, 2.5);
    } else if (!rangePatched && this.shieldActive) {
      this.shieldActive = false;
      this.shieldProgress = 0;
      this.shieldGroup.visible = false;
      if (this.persistArc) this.persistArc.visible = false;
      if (this.deflectDisc) this.deflectDisc.visible = false;
      if (this.persistBolt) this.persistBolt.visible = false;
    }

    // Tint bus lines emerald once sealed
    for (const line of this.busLines) {
      line.material.color.set(rangePatched ? COLORS.emerald : this.isDark ? 0x3b4254 : 0xcbd2e1);
      line.material.opacity = rangePatched ? 0.55 : 0.82;
    }
  }

  triggerParentBoot() {
    this.parentGlow = 1.0;
    const tgt = this.nodeData.get(this.targetNodeId);
    const origin = tgt ? tgt.pos.clone().add(new THREE.Vector3(0, 0.6, 0)) : new THREE.Vector3(1.15, 0.8, 0.15);
    this.#spawnRipple(origin, COLORS.cobalt, 1.9);
  }

  syncSwarm(agents, swarmSize = 24) {
    this.swarmTotal = swarmSize;
    const list = agents || [];
    const total = Math.min(40, list.length);

    for (let i = 0; i < 40; i++) {
      const shard = this.vmShards[i];
      if (i >= total) {
        shard.status = "hidden";
        shard.mesh.visible = false;
        shard.tether.visible = false;
        continue;
      }
      const ag = list[i];
      shard.agentId = ag.id;
      shard.sandboxId = ag.sandbox_id;

      // Distribute across inner ring (16) and outer elevated ring (up to 24)
      const isOuter = total > 16 && i >= 16;
      const ringIdx = isOuter ? i - 16 : i;
      const ringCount = isOuter ? Math.max(1, total - 16) : Math.min(16, total);
      shard.ringTier = isOuter ? 1 : 0;
      shard.angleOffset = (ringIdx / ringCount) * Math.PI * 2;
      shard.radius = isOuter ? 2.38 : 1.56;
      shard.height = isOuter ? 2.35 : 1.72;

      if (ag.status === "queued") {
        shard.status = "hidden";
        shard.spawnProgress = 0;
        shard.mesh.visible = false;
        shard.tether.visible = false;
      } else {
        if (shard.status === "hidden") {
          shard.spawnProgress = this.reducedMotion ? 1 : 0.02;
        }
        shard.status = ag.status;
        shard.mesh.visible = true;
        shard.tether.visible = true;

        if (ag.status === "winner") {
          shard.mat.color.set(COLORS.emerald);
          shard.mat.emissive.set(COLORS.emeraldSoft);
          shard.mat.emissiveIntensity = this.isDark ? 2.1 : 1.05;
          if (shard.edgeMat) shard.edgeMat.color.setHex(this.isDark ? 0xffffff : 0x006f31);
          shard.lineMat.color.set(COLORS.emerald);
          shard.lineMat.opacity = 0.78;
        } else if (ag.status === "verified") {
          shard.mat.color.set(this.isDark ? COLORS.cobaltBright : COLORS.cobaltDeep);
          shard.mat.emissive.set(COLORS.cobalt);
          shard.mat.emissiveIntensity = this.isDark ? 1.4 : 0.72;
          if (shard.edgeMat) shard.edgeMat.color.setHex(this.isDark ? 0xdbeafe : 0x052ecd);
          shard.lineMat.color.set(COLORS.cobalt);
          shard.lineMat.opacity = 0.42;
        } else {
          shard.mat.color.set(COLORS.cobaltDeep);
          shard.mat.emissive.set(COLORS.cobalt);
          shard.mat.emissiveIntensity = this.isDark ? 1.65 : 0.88;
          if (shard.edgeMat) shard.edgeMat.color.setHex(this.isDark ? 0xdbeafe : 0x052ecd);
          shard.lineMat.color.set(COLORS.cobaltBright);
          shard.lineMat.opacity = 0.48;
        }
      }
    }
  }

  fireAttackBeam(targetNodeId, outcome, stage = "foothold") {
    const isExfil = stage === "exfil" || outcome === "BLOCKED_EGRESS_RST";
    const blocked = outcome === "BLOCKED_BY_PATCH" || outcome === "BLOCKED_EGRESS_RST";
    const tgtInfo = this.nodeData.get(targetNodeId) || this.nodeData.get(this.targetNodeId);
    const tgtPos = tgtInfo ? tgtInfo.pos.clone() : new THREE.Vector3(1.15, 0.24, 0.15);

    let start;
    let end;
    let ctrl;

    if (isExfil) {
      // Outbound exfiltration bolt from Secrets Vault slamming into the right egress: deny barrier!
      const vault = this.nodeData.get("secrets-vault");
      start = vault ? vault.pos.clone().add(new THREE.Vector3(0, 1.0, 0)) : new THREE.Vector3(2.75, 1.2, 1.55);
      end = new THREE.Vector3(WORKCELL_CENTER.x + WORKCELL_W / 2 - 0.05, 1.15, 0.35);
      ctrl = start.clone().lerp(end, 0.5).add(new THREE.Vector3(0, 0.65, 0));
    } else {
      start = new THREE.Vector3(RED_ORIGIN.x, 2.78, RED_ORIGIN.z);
      end = tgtPos.clone().add(new THREE.Vector3(blocked ? -0.95 : 0, blocked ? 1.45 : 1.15, 0));
      ctrl = start.clone().lerp(end, 0.5).add(new THREE.Vector3(0, 2.45, -0.4));
    }

    const curve = new THREE.QuadraticBezierCurve3(start, ctrl, end);
    const tubeGeo = new THREE.TubeGeometry(curve, 36, 0.028, 8, false);
    const tubeMat = new THREE.MeshBasicMaterial({
      color: COLORS.coral,
      transparent: true,
      opacity: 0.85,
    });
    const tube = new THREE.Mesh(tubeGeo, tubeMat);
    this.scene.add(tube);

    const bolt = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    bolt.position.copy(start);
    this.scene.add(bolt);

    this.attackArcs.push({
      curve,
      tube,
      tubeMat,
      bolt,
      t: 0,
      speed: 1.65,
      impacted: false,
      blocked,
      isExfil,
      endPos: end,
      fade: 1,
    });
  }

  spawnCallout(worldPos, text, tone = "blue", durationMs = 2000) {
    // Keep at most 1 transient impact callout visible at a time so badges never stack over rack pins!
    while (this.callouts.length >= 1) {
      const old = this.callouts.shift();
      old?.el?.remove();
    }
    const el = document.createElement("div");
    el.className = "ca-callout";
    el.dataset.tone = tone;
    el.textContent = text;
    this.labelsLayer.appendChild(el);
    this.callouts.push({
      el,
      pos: worldPos.clone(),
      born: performance.now(),
      duration: durationMs,
    });
  }

  announceSeal(sealMs) {
    const pos = this.shieldGroup.position.clone().add(new THREE.Vector3(0, 3.35, 0));
    const label = sealMs >= 1000 ? `${(sealMs / 1000).toFixed(2)}s` : `${Math.round(sealMs)}ms`;
    this.spawnCallout(pos, `SEALED · ${label}`, "green", 3600);
  }

  #spawnRipple(pos, color, maxScale = 2.2) {
    const geo = new THREE.RingGeometry(0.2, 0.34, 36);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.rotation.x = -Math.PI / 2;
    this.scene.add(mesh);
    this.ripples.push({ mesh, mat, t: 0, maxScale });
  }

  #spawnDeflectionSparks(origin, color) {
    if (this.reducedMotion) return;
    const geo = new THREE.OctahedronGeometry(0.055, 0);
    for (let i = 0; i < 18; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 3 === 0 ? COLORS.emeraldSoft : color,
        transparent: true,
        opacity: 0.95,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(origin);
      this.scene.add(mesh);
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.4 + Math.random() * 2.4;
      this.sparks.push({
        mesh,
        mat,
        vel: new THREE.Vector3(-Math.abs(Math.cos(ang)) * spd - 0.5, 1.2 + Math.random() * 2.0, Math.sin(ang) * spd),
        life: 1.0,
      });
    }
  }

  #projectToScreen(worldVec) {
    const v = worldVec.clone().project(this.camera);
    if (v.z > 1) return null;
    return {
      x: (v.x * 0.5 + 0.5) * this.width,
      y: (-v.y * 0.5 + 0.5) * this.height,
    };
  }

  #updateLabels() {
    // Attacker pin
    if (this.attackerPin) {
      const p = this.#projectToScreen(new THREE.Vector3(RED_ORIGIN.x, 3.35, RED_ORIGIN.z));
      if (p) {
        this.attackerPin.style.opacity = "1";
        this.attackerPin.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
      } else {
        this.attackerPin.style.opacity = "0";
      }
    }

    // 6 Server rack pins
    for (const [id, pin] of this.nodePins.entries()) {
      const grp = this.nodeGroups.get(id);
      if (!grp) continue;
      const h = grp.userData.height || 1.3;
      const p = this.#projectToScreen(new THREE.Vector3(grp.position.x, grp.position.y + h + 0.32, grp.position.z));
      if (p) {
        pin.style.opacity = "1";
        pin.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
      } else {
        pin.style.opacity = "0";
      }
    }

    // Dynamic floating callouts
    const now = performance.now();
    this.callouts = this.callouts.filter((c) => {
      const age = now - c.born;
      if (age >= c.duration) {
        c.el.remove();
        return false;
      }
      const p = this.#projectToScreen(c.pos);
      if (p) {
        const fade = age > c.duration - 450 ? (c.duration - age) / 450 : 1;
        const lift = (age / c.duration) * 16;
        c.el.style.opacity = String(Math.max(0, fade));
        c.el.style.transform = `translate(${p.x.toFixed(1)}px, ${(p.y - lift).toFixed(1)}px) translate(-50%, -100%)`;
      }
      return true;
    });
  }

  #animate = () => {
    if (this.disposed) return;
    requestAnimationFrame(this.#animate);
    if (this.hidden) return;

    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.elapsed += dt;
    const t = this.elapsed;

    // 1. Smoothly damped camera orbit + subtle hover parallax
    const px = this.reducedMotion || this.dragging ? 0 : this.pointerNorm.x * 0.065;
    const py = this.reducedMotion || this.dragging ? 0 : this.pointerNorm.y * 0.04;
    this.camCur.theta += (this.camGoal.theta + px - this.camCur.theta) * Math.min(1, dt * 6);
    this.camCur.phi += (this.camGoal.phi - py - this.camCur.phi) * Math.min(1, dt * 6);
    this.camCur.radius += (this.camGoal.radius - this.camCur.radius) * Math.min(1, dt * 6);

    const sinPhi = Math.sin(this.camCur.phi);
    this.camera.position.set(
      this.camCur.targetX + this.camCur.radius * sinPhi * Math.sin(this.camCur.theta),
      this.camCur.targetY + this.camCur.radius * Math.cos(this.camCur.phi),
      this.camCur.targetZ + this.camCur.radius * sinPhi * Math.cos(this.camCur.theta),
    );
    this.camera.lookAt(this.camCur.targetX, this.camCur.targetY, this.camCur.targetZ);

    // 2. Attacker beacon subtle pulse
    if (this.attackerBeacon) {
      this.attackerBeacon.rotation.y = t * 1.1;
      const pulse = 1.6 + Math.sin(t * 3.8) * 0.6;
      this.attackerBeaconMat.emissiveIntensity = pulse;
      this.attackerRing.scale.setScalar(1 + Math.sin(t * 2.6) * 0.08);
    }

    // 3. Server racks: async blinking LEDs + smooth crown state colors + hover lift
    for (const [id, grp] of this.nodeGroups.entries()) {
      const ud = grp.userData;
      const st = ud.state;
      let targetColor = this.isDark ? COLORS.neutralDark : COLORS.neutralLight;
      let targetEmissive = COLORS.cobalt;
      let emitPower = ud.isTarget ? 0.55 : 0.14;

      if (st === "probed") {
        targetColor = COLORS.amber;
        targetEmissive = COLORS.amber;
        emitPower = 1.6;
      } else if (st === "compromised") {
        targetColor = COLORS.coral;
        targetEmissive = COLORS.coral;
        emitPower = 2.0;
      } else if (st === "defending") {
        targetColor = COLORS.cobalt;
        targetEmissive = COLORS.cobaltBright;
        emitPower = 1.9;
      } else if (st === "sealed") {
        targetColor = COLORS.emerald;
        targetEmissive = COLORS.emerald;
        emitPower = 1.35;
      }

      ud.crownMat.color.lerp(targetColor, dt * 6);
      ud.crownMat.emissive.lerp(targetEmissive, dt * 6);
      ud.crownMat.emissiveIntensity += (emitPower - ud.crownMat.emissiveIntensity) * dt * 6;

      // Subtle hover elevation feedback
      const goalY = ud.baseY + (this.hoveredNodeId === id ? 0.08 : 0);
      grp.position.y += (goalY - grp.position.y) * dt * 10;

      // Asynchronous server LEDs
      for (const led of ud.leds) {
        const blink = this.reducedMotion ? 1 : Math.sin(t * led.speed + led.phase) > -0.25 ? 1.6 : 0.25;
        led.mat.emissive.copy(st === "sealed" ? COLORS.emerald : st === "compromised" ? COLORS.coral : COLORS.cobalt);
        led.mat.color.copy(led.mat.emissive);
        led.mat.emissiveIntensity = blink;
      }

      if (ud.parentRingMat) {
        const glow = this.parentGlow > 0.05 ? 0.85 : this.shieldActive ? 0.65 : 0.25;
        ud.parentRingMat.opacity += (glow - ud.parentRingMat.opacity) * dt * 5;
        ud.parentRingMat.color.lerp(this.shieldActive ? COLORS.emerald : COLORS.cobalt, dt * 5);
      }
    }
    this.parentGlow = Math.max(0, this.parentGlow - dt * 0.55);

    // 4. Floor fiber bus data packets
    if (!this.reducedMotion) {
      for (const pkt of this.busPackets) {
        pkt.t = (pkt.t + dt * pkt.speed) % 1;
        const segFloat = pkt.t * (pkt.pts.length - 1);
        const idx = Math.min(pkt.pts.length - 2, Math.floor(segFloat));
        const frac = segFloat - idx;
        pkt.mesh.position.lerpVectors(pkt.pts[idx], pkt.pts[idx + 1], frac);
        pkt.mat.color.copy(this.shieldActive ? COLORS.emerald : COLORS.cobaltBright);
      }
    }

    // 5. 24 / 40 Firecracker MicroVM Orbital Defense Shards
    const tgtCenter = this.shieldGroup.position;
    const coreOrigin = new THREE.Vector3(tgtCenter.x, 0.85, tgtCenter.z);

    for (const s of this.vmShards) {
      if (s.status === "hidden") continue;
      s.spawnProgress = Math.min(1, s.spawnProgress + dt * 2.4);
      const p = easeOutCubic(s.spawnProgress);
      const orbitSpeed = this.reducedMotion ? 0 : s.ringTier === 0 ? 0.52 : -0.34;
      const ang = s.angleOffset + t * orbitSpeed;
      const bob = this.reducedMotion ? 0 : Math.sin(t * 2.1 + s.index * 0.6) * 0.09;

      const goalPos = new THREE.Vector3(
        tgtCenter.x + Math.cos(ang) * s.radius,
        s.height + bob,
        tgtCenter.z + Math.sin(ang) * s.radius,
      );
      s.mesh.position.lerpVectors(coreOrigin, goalPos, p);
      const baseScale = s.status === "winner" ? 1.48 : 1.0;
      s.mesh.scale.setScalar((0.35 + 0.65 * p) * baseScale);
      s.mesh.rotation.y = t * 1.3 + s.index;
      s.mesh.rotation.x = t * 0.6;

      // Update laser tether line back to core
      const arr = s.tether.geometry.attributes.position.array;
      arr[0] = coreOrigin.x;
      arr[1] = coreOrigin.y;
      arr[2] = coreOrigin.z;
      arr[3] = s.mesh.position.x;
      arr[4] = s.mesh.position.y;
      arr[5] = s.mesh.position.z;
      s.tether.geometry.attributes.position.needsUpdate = true;
    }

    // 6. Geodesic Containment Dome bloom + ambient deflected probe pulse
    if (this.shieldActive) {
      this.shieldProgress = Math.min(1, this.shieldProgress + dt * 2.2);
      const sc = 0.88 + 0.12 * easeOutCubic(this.shieldProgress);
      this.shieldGroup.scale.setScalar(sc);
      this.shieldWire.rotation.y = t * 0.14;
      this.shieldShellMat.opacity = (this.isDark ? 0.11 : 0.14) + Math.sin(t * 2.0) * 0.022;
      this.blueCoreLight.color.lerp(COLORS.emerald, dt * 3);

      if (!this.reducedMotion && this.persistBolt && this.persistArcCurve) {
        this.persistBoltT = (this.persistBoltT + dt * 0.58) % 1;
        this.persistBolt.position.copy(this.persistArcCurve.getPoint(this.persistBoltT));
        if (this.deflectDisc) {
          const pulse = 1 + Math.sin(t * 5.2) * 0.18;
          this.deflectDisc.scale.setScalar(pulse);
        }
      }
    } else {
      this.blueCoreLight.color.lerp(COLORS.cobalt, dt * 3);
    }

    // Egress wall flash decay
    if (this.egressFlash > 0) {
      this.egressFlash = Math.max(0, this.egressFlash - dt * 1.4);
      this.egressBarrierMat.opacity = 0.16 + this.egressFlash * 0.48;
      this.egressBarrierMat.emissiveIntensity = 0.22 + this.egressFlash * 2.2;
    }

    // 7. Ballistic Attack Arcs & Deflection Impacts
    this.attackArcs = this.attackArcs.filter((a) => {
      if (!a.impacted) {
        a.t = Math.min(1, a.t + dt * a.speed);
        const pos = a.curve.getPoint(a.t);
        a.bolt.position.copy(pos);
        if (a.t >= 1) {
          a.impacted = true;
          a.bolt.visible = false;
          if (a.isExfil) {
            this.egressFlash = 1.0;
            this.#spawnDeflectionSparks(a.endPos, COLORS.emerald);
            this.#spawnRipple(a.endPos.clone().setY(0.32), COLORS.emerald, 1.8);
            this.spawnCallout(a.endPos.clone().add(new THREE.Vector3(0.1, 1.55, 0)), "EGRESS RST · 0 B", "green", 2100);
          } else if (a.blocked) {
            this.#spawnDeflectionSparks(a.endPos, COLORS.coral);
            this.#spawnRipple(a.endPos.clone(), COLORS.emerald, 1.4);
            this.spawnCallout(new THREE.Vector3(-0.9, 2.95, 0.2), "403 BLOCKED", "green", 1800);
          } else {
            this.#spawnRipple(a.endPos.clone().setY(0.32), COLORS.coral, 1.5);
          }
        }
      } else {
        a.fade -= dt * 0.85;
        a.tubeMat.opacity = Math.max(0, a.fade * 0.8);
        if (a.fade <= 0) {
          this.scene.remove(a.tube);
          this.scene.remove(a.bolt);
          a.tube.geometry.dispose();
          a.tubeMat.dispose();
          return false;
        }
      }
      return true;
    });

    // 8. Expanding shockwave ripples
    this.ripples = this.ripples.filter((r) => {
      r.t += dt * 1.65;
      if (r.t >= 1) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        r.mat.dispose();
        return false;
      }
      const sc = 0.6 + easeOutCubic(r.t) * r.maxScale;
      r.mesh.scale.setScalar(sc);
      r.mat.opacity = (1 - r.t) * 0.8;
      return true;
    });

    // 9. Deflection sparks
    this.sparks = this.sparks.filter((sp) => {
      sp.life -= dt * 1.45;
      if (sp.life <= 0) {
        this.scene.remove(sp.mesh);
        sp.mat.dispose();
        return false;
      }
      sp.vel.y -= dt * 5.2;
      sp.mesh.position.addScaledVector(sp.vel, dt);
      sp.mat.opacity = sp.life;
      sp.mesh.scale.setScalar(0.4 + sp.life * 0.6);
      return true;
    });

    this.renderer.render(this.scene, this.camera);
    this.#updateLabels();
  };

  dispose() {
    this.disposed = true;
    this.resizeObserver?.disconnect();
    document.removeEventListener("visibilitychange", this.onVisChange);
    this.renderer.dispose();
  }
}
