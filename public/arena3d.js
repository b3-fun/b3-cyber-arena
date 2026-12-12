import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

/**
 * Cyber Arena v3 — Hybrid A + B Optical 3D Engine
 * Light Mode: Alabaster Optical Studio (Apple / Dieter Rams brushed aluminum, ceramic, optical glass dome)
 * Dark Mode:  Obsidian Fresnel Observatory (Brushed titanium reactor core, procedural GLSL hex Fresnel dome, egress plane)
 */

const OBELISK_POS = new THREE.Vector3(-4.85, 0, 0.35);
const DOME_CENTER = new THREE.Vector3(1.55, 0, 0.05);
const DOME_RADIUS = 3.02;

function easeOutCubic(t) {
  const c = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - c, 3);
}

// Procedural subtle brushed-metal normal/roughness variation texture
function makeBrushedMetalTexture(vertical = true) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#c8ccd4";
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 640; i++) {
    const pos = Math.random() * 256;
    const shade = 175 + Math.floor(Math.random() * 55);
    ctx.fillStyle = `rgba(${shade},${shade + 2},${shade + 6},0.22)`;
    if (vertical) ctx.fillRect(pos, 0, 1 + Math.random() * 1.4, 256);
    else ctx.fillRect(0, pos, 256, 1 + Math.random() * 1.4);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.needsUpdate = true;
  return tex;
}

// Soft radial studio contact shadow disc
function makeSoftShadowTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(128, 128, 18, 128, 128, 124);
  g.addColorStop(0, "rgba(15, 23, 42, 0.28)");
  g.addColorStop(0.55, "rgba(15, 23, 42, 0.10)");
  g.addColorStop(0.85, "rgba(15, 23, 42, 0.025)");
  g.addColorStop(1, "rgba(15, 23, 42, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

// Soft optical flare sprite texture for caustic impact glow
function makeOpticalFlareTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(128, 128, 2, 128, 128, 126);
  g.addColorStop(0.0, "rgba(255, 255, 255, 1.0)");
  g.addColorStop(0.14, "rgba(255, 220, 215, 0.92)");
  g.addColorStop(0.36, "rgba(255, 76, 98, 0.45)");
  g.addColorStop(0.7, "rgba(255, 53, 76, 0.10)");
  g.addColorStop(1.0, "rgba(255, 53, 76, 0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

// Ultra-faint studio floor hairline grid fading seamlessly into background
function makeStudioFloorShaderMaterial(isDark) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uDark: { value: isDark ? 1.0 : 0.0 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uDark;
      varying vec3 vWorldPos;
      void main() {
        vec2 coord = vWorldPos.xz * 0.9;
        vec2 grid = abs(fract(coord - 0.5) - 0.5) / fwidth(coord);
        float line = 1.0 - min(min(grid.x, grid.y), 1.0);
        float dist = length(vWorldPos.xz - vec2(0.4, 0.0));
        float radialFade = smoothstep(12.5, 2.2, dist);
        vec3 col = mix(vec3(0.55, 0.60, 0.68), vec3(0.35, 0.50, 0.78), uDark);
        float alpha = line * radialFade * mix(0.14, 0.13, uDark);
        if (alpha < 0.003) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

// Custom Dark Studio HDR Environment Scene for Porsche/Igloo specular titanium highlights
function buildDarkStudioEnvironment() {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x05060a);

  const mkPanel = (color, intensity, w, h, pos, lookAt = [0, 0, 0]) => {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(...pos);
    mesh.lookAt(...lookAt);
    envScene.add(mesh);
  };

  // Cool studio top strip softboxes (crisp titanium specular streaks)
  mkPanel(0xdce8ff, 3.2, 14, 2.6, [0, 10, 2]);
  mkPanel(0x5288ff, 2.6, 10, 3.5, [-9, 5, -5]);
  mkPanel(0x28d682, 1.9, 8, 3.5, [10, 4, -3]);
  mkPanel(0xff5268, 1.5, 5, 4.0, [-11, 3, 5]);
  mkPanel(0x8aa8e6, 1.1, 14, 3.0, [0, 2, 11]);
  return envScene;
}

// Custom GLSL Optical Fresnel + Procedural Hex Lattice (Dark) + Live Caustic Impact Ripple Shader!
function makeFresnelDomeShader(isDark) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uDark: { value: isDark ? 1.0 : 0.0 },
      uSealed: { value: 0.0 },
      uImpactPos: { value: new THREE.Vector3(-1.32, 1.48, 0.16) },
      uImpactStrength: { value: 0.0 },
      uImpactAge: { value: 0.0 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uDark;
      uniform float uSealed;
      uniform vec3 uImpactPos;
      uniform float uImpactStrength;
      uniform float uImpactAge;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vLocalPos;

      // Clean procedural hexagonal grid distance in spherical UV space
      float hexGrid(vec2 p) {
        p *= vec2(1.0, 1.1547);
        vec2 r = vec2(1.0, 1.73205);
        vec2 h = r * 0.5;
        vec2 a = mod(p, r) - h;
        vec2 b = mod(p - h, r) - h;
        vec2 gv = dot(a, a) < dot(b, b) ? a : b;
        float d = max(abs(gv.x), dot(abs(gv), normalize(r)));
        return smoothstep(0.455, 0.495, d);
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, 2.75);
        float rimSharp = pow(1.0 - ndotv, 5.0);

        // Cobalt left-to-top transitioning to sealed Emerald on the right horizon (Concept A & B!)
        float grad = smoothstep(-2.4, 2.6, vLocalPos.x) * (0.35 + 0.65 * uSealed);
        vec3 cobalt = vec3(0.18, 0.44, 1.0);
        vec3 emerald = vec3(0.05, 0.85, 0.48);
        vec3 rimColor = mix(cobalt, emerald, grad);

        // Spherical hex coordinates for Dark Mode Obsidian Observatory lattice
        vec3 dir = normalize(vLocalPos + vec3(0.0, 0.001, 0.0));
        float lon = atan(dir.z, dir.x);
        float lat = asin(clamp(dir.y, -1.0, 1.0));
        vec2 hexUv = vec2(lon * 4.4, lat * 4.4) + vec2(uTime * 0.04, 0.0);
        float hexEdge = hexGrid(hexUv) * smoothstep(0.03, 0.25, dir.y);

        // Live caustic impact shockwave centered at exact laser strike point
        float impDist = length(vWorldPos - uImpactPos);
        float impGlow = exp(-impDist * 2.1) * uImpactStrength;
        float waveR = mod(uImpactAge * 2.2, 2.8);
        float waveRing = exp(-pow((impDist - waveR) * 5.2, 2.0)) * exp(-waveR * 0.85) * uImpactStrength;
        float innerRing = exp(-pow((impDist - 0.34) * 14.0, 2.0)) * uImpactStrength;
        vec3 causticCol = mix(vec3(1.0, 0.42, 0.48), vec3(1.0, 0.94, 0.92), exp(-impDist * 3.8));

        // Base color + alpha art-directed per theme
        vec3 lightCol = mix(rimColor, vec3(0.95, 0.98, 1.0), 0.25 * (1.0 - fresnel));
        lightCol = mix(lightCol, causticCol, clamp(impGlow * 1.1 + innerRing * 0.85 + waveRing * 0.6, 0.0, 1.0));
        float lightAlpha = fresnel * (0.28 + 0.24 * uSealed) + rimSharp * 0.22 + (impGlow * 0.48 + innerRing * 0.65 + waveRing * 0.35);

        vec3 darkCol = rimColor * (0.75 + 0.65 * fresnel + hexEdge * (0.45 + 0.75 * fresnel));
        darkCol += causticCol * (impGlow * 1.35 + innerRing * 1.2 + waveRing * 0.75);
        float darkAlpha = clamp(
          0.06 + fresnel * (0.58 + 0.26 * uSealed) + hexEdge * (0.14 + 0.30 * fresnel) + impGlow * 0.62 + innerRing * 0.78 + waveRing * 0.38,
          0.0,
          0.95
        );

        vec3 finalCol = mix(lightCol, darkCol, uDark);
        float finalAlpha = mix(lightAlpha, darkAlpha, uDark);

        // Soft fade at bottom contact edge where dome meets machined ring
        float bottomFade = smoothstep(0.0, 0.14, vLocalPos.y);
        gl_FragColor = vec4(finalCol, finalAlpha * bottomFade);
      }
    `,
  });
}

// Custom GLSL Distance-Fading Laser Beam Shader (clean optical light falloff)
function makeLaserBeamShader(colorHex, opacity = 0.92, fadeOut = false) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
      uProgress: { value: 1.0 },
      uTime: { value: 0.0 },
      uFadeOut: { value: fadeOut ? 1.0 : 0.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uProgress;
      uniform float uTime;
      uniform float uFadeOut;
      varying vec2 vUv;
      void main() {
        float t = vUv.x;
        if (t > uProgress) discard;
        // Soft tapered ends + energetic traveling photon pulse
        float edgeIn = smoothstep(0.0, 0.08, t);
        float edgeOut = uFadeOut > 0.5 ? (1.0 - smoothstep(0.15, 1.0, t)) : smoothstep(uProgress, max(0.0, uProgress - 0.06), t);
        float pulse = 0.82 + 0.28 * sin(t * 22.0 - uTime * 11.0);
        float alpha = edgeIn * edgeOut * uOpacity * pulse;
        gl_FragColor = vec4(uColor * (1.1 + 0.3 * pulse), alpha);
      }
    `,
  });
}

export class CyberArena3D {
  constructor(canvas, leaderSvg, leaderLabels, callbacks = {}) {
    this.canvas = canvas;
    this.leaderSvg = leaderSvg;
    this.leaderLabels = leaderLabels;
    this.callbacks = callbacks;
    this.isDark = document.documentElement.dataset.theme === "dark";
    this.reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches || false;

    this.disposed = false;
    this.hidden = false;
    this.canInject = false;
    this.domeHovered = false;
    this.opponentMode = "railway";
    this.redLabel = "Railway Cloud";
    this.redRegion = "US-WEST";
    this.swarmSize = 24;
    this.sealMs = null;
    this.sealed = false;
    this.sealVisual = 0;

    // Smooth camera orbit (tuned to match Concept A & B iconic 3/4 elevation framing!)
    this.defaultCam = { theta: -0.04, phi: 1.08, radius: 13.6, targetX: -0.25, targetY: 0.95, targetZ: 0.05 };
    this.camCur = { ...this.defaultCam };
    this.camGoal = { ...this.defaultCam };
    this.pointerNorm = { x: 0, y: 0 };
    this.dragging = false;
    this.dragMoved = false;
    this.dragStart = { x: 0, y: 0, theta: 0, phi: 0 };

    // Dynamic FX collections
    this.vmBlades = [];
    this.activeBeams = [];
    this.sparks = [];
    this.impactNotes = [];
    this.egressFlash = 0;
    this.impactStrength = 0;
    this.impactAge = 0;
    this.primaryImpactPos = new THREE.Vector3(DOME_CENTER.x - 2.38, 1.72, 0.22);

    this.#initRenderer();
    this.#initLights();
    this.#initFloor();
    this.#initRailwayObelisk();
    this.#initWorkcellCore();
    this.#initVmBladePool();
    this.#initOpticalGlassDome();
    this.#initEgressBarrier();
    this.#initPersistentDeflectionRig();
    this.#initLeaderElements();
    this.#initInteraction();

    this.setTheme(this.isDark);
    this.clock = new THREE.Clock();
    this.elapsed = 0;
    this.#animate();
  }

  #initRenderer() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 16 / 9, 0.1, 120);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // Generate REAL PMREM HDR Studio Reflections for Light (Alabaster) & Dark (Obsidian)!
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();
    this.lightEnvTex = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.darkEnvTex = this.pmrem.fromScene(buildDarkStudioEnvironment(), 0.04).texture;

    this.brushedTexV = makeBrushedMetalTexture(true);
    this.brushedTexH = makeBrushedMetalTexture(false);
    this.shadowTex = makeSoftShadowTexture();
    this.flareTex = makeOpticalFlareTexture();

    this.raycaster = new THREE.Raycaster();
    this.rayPointer = new THREE.Vector2(-10, -10);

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
    const h = Math.max(300, parent.clientHeight);
    this.width = w;
    this.height = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  #initLights() {
    this.hemiLight = new THREE.HemisphereLight(0xffffff, 0xd8dfe9, 0.85);
    this.scene.add(this.hemiLight);

    // Key studio softbox light casting soft grounded contact shadows
    this.keyLight = new THREE.DirectionalLight(0xfffcf8, 1.55);
    this.keyLight.position.set(6.5, 14.0, 7.5);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 2;
    this.keyLight.shadow.camera.far = 34;
    this.keyLight.shadow.camera.left = -10;
    this.keyLight.shadow.camera.right = 10;
    this.keyLight.shadow.camera.top = 8;
    this.keyLight.shadow.camera.bottom = -8;
    this.keyLight.shadow.bias = -0.0003;
    this.keyLight.shadow.radius = 4.5;
    this.scene.add(this.keyLight);

    // Cool cobalt rim accent
    this.rimLight = new THREE.DirectionalLight(0x6da2ff, 0.7);
    this.rimLight.position.set(-8, 6, -7);
    this.scene.add(this.rimLight);

    // Soft emerald right-side balance light
    this.rightRimLight = new THREE.DirectionalLight(0x4ef0a2, 0.45);
    this.rightRimLight.position.set(9, 4.5, -2);
    this.scene.add(this.rightRimLight);

    // Local focal emitters (kept local per B3IQ 3D spec)
    this.coreGlowLight = new THREE.PointLight(0x306aff, 1.2, 7.5, 1.8);
    this.coreGlowLight.position.set(DOME_CENTER.x, 1.25, DOME_CENTER.z);
    this.scene.add(this.coreGlowLight);

    this.impactLight = new THREE.PointLight(0xff4258, 0.0, 5.5, 2.0);
    this.impactLight.position.copy(this.primaryImpactPos);
    this.scene.add(this.impactLight);
  }

  #initFloor() {
    // Invisible shadow-catching studio floor plane (lets CSS radial studio gradient shine through cleanly!)
    this.shadowFloorMat = new THREE.ShadowMaterial({ opacity: 0.16 });
    const shadowFloor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), this.shadowFloorMat);
    shadowFloor.rotation.x = -Math.PI / 2;
    shadowFloor.position.y = 0.0;
    shadowFloor.receiveShadow = true;
    this.scene.add(shadowFloor);

    // Whisper-faint radial-fading architectural hairline grid
    this.floorGridMat = makeStudioFloorShaderMaterial(this.isDark);
    const gridPlane = new THREE.Mesh(new THREE.PlaneGeometry(34, 34), this.floorGridMat);
    gridPlane.rotation.x = -Math.PI / 2;
    gridPlane.position.y = 0.004;
    this.scene.add(gridPlane);
  }

  #initRailwayObelisk() {
    this.obeliskGroup = new THREE.Group();
    this.obeliskGroup.position.copy(OBELISK_POS);

    // Grounded diffused contact shadow
    const sh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.1, 2.1),
      new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false, opacity: 0.9 }),
    );
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.008;
    this.obeliskGroup.add(sh);

    // Sleek brushed-titanium chamfered vertical obelisk (Concept A + B!)
    this.obeliskMat = new THREE.MeshStandardMaterial({
      color: 0x4b4f5a,
      metalness: 0.88,
      roughness: 0.28,
      roughnessMap: this.brushedTexV,
      bumpMap: this.brushedTexV,
      bumpScale: 0.008,
    });
    const obGeo = new RoundedBoxGeometry(0.56, 2.08, 0.56, 6, 0.055);
    this.obeliskMesh = new THREE.Mesh(obGeo, this.obeliskMat);
    this.obeliskMesh.position.y = 1.04;
    this.obeliskMesh.castShadow = true;
    this.obeliskMesh.receiveShadow = true;
    this.obeliskGroup.add(this.obeliskMesh);

    // Subtle dark base collar (reads crisply in Dark Mode)
    this.obeliskBaseMat = new THREE.MeshStandardMaterial({
      color: 0x262934,
      metalness: 0.82,
      roughness: 0.34,
    });
    const collar = new THREE.Mesh(new RoundedBoxGeometry(0.76, 0.12, 0.76, 4, 0.025), this.obeliskBaseMat);
    collar.position.y = 0.06;
    collar.castShadow = true;
    this.obeliskGroup.add(collar);

    // Recessed crimson laser emitter aperture on right face
    this.emitterMat = new THREE.MeshStandardMaterial({
      color: 0xff354c,
      emissive: 0xff354c,
      emissiveIntensity: 2.2,
      roughness: 0.15,
    });
    const emitter = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 16), this.emitterMat);
    emitter.position.set(0.285, 1.54, 0.0);
    this.obeliskGroup.add(emitter);

    // Subtle secondary crimson vertical slit (visible primarily in Dark Mode like Concept B)
    this.obeliskSlitMat = new THREE.MeshBasicMaterial({
      color: 0xff445a,
      transparent: true,
      opacity: 0.25,
    });
    const slit = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.58, 0.02), this.obeliskSlitMat);
    slit.position.set(0.282, 1.15, 0.0);
    this.obeliskGroup.add(slit);

    // Small emitter optical flare sprite
    this.emitterFlare = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.flareTex,
        color: 0xff4b62,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.emitterFlare.position.set(0.32, 1.54, 0.0);
    this.emitterFlare.scale.set(0.55, 0.55, 1);
    this.obeliskGroup.add(this.emitterFlare);

    this.scene.add(this.obeliskGroup);
  }

  #initWorkcellCore() {
    this.workcellGroup = new THREE.Group();
    this.workcellGroup.position.copy(DOME_CENTER);

    // Wide diffused contact shadow beneath circular base ring
    const sh = new THREE.Mesh(
      new THREE.PlaneGeometry(8.8, 8.8),
      new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false, opacity: 0.95 }),
    );
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.007;
    this.workcellGroup.add(sh);

    // 1. Machined Lathe Aluminum/Titanium Outer Bezel Ring (Concept A exact stepped chamfer!)
    const ringPoints = [
      new THREE.Vector2(2.62, 0.0),
      new THREE.Vector2(3.48, 0.0),
      new THREE.Vector2(3.52, 0.06),
      new THREE.Vector2(3.50, 0.24),
      new THREE.Vector2(3.42, 0.30),
      new THREE.Vector2(3.06, 0.30),
      new THREE.Vector2(3.02, 0.23),
      new THREE.Vector2(2.74, 0.23),
      new THREE.Vector2(2.68, 0.14),
      new THREE.Vector2(2.62, 0.14),
    ];
    const ringGeo = new THREE.LatheGeometry(ringPoints, 96);
    this.ringMat = new THREE.MeshStandardMaterial({
      color: 0xd9dee6,
      metalness: 0.84,
      roughness: 0.25,
      roughnessMap: this.brushedTexH,
    });
    const outerRing = new THREE.Mesh(ringGeo, this.ringMat);
    outerRing.castShadow = true;
    outerRing.receiveShadow = true;
    this.workcellGroup.add(outerRing);

    // Recessed floor disc inside the machined ring
    this.floorDiscMat = new THREE.MeshStandardMaterial({
      color: 0xe6eaf0,
      metalness: 0.35,
      roughness: 0.42,
    });
    const floorDisc = new THREE.Mesh(new THREE.CylinderGeometry(2.85, 2.85, 0.14, 72), this.floorDiscMat);
    floorDisc.position.y = 0.07;
    floorDisc.receiveShadow = true;
    this.workcellGroup.add(floorDisc);

    // 2. Beveled Hexagonal Matte-Ceramic Workcell Wafer (Light Mode centerpiece — Concept A!)
    const hexShape = new THREE.Shape();
    const hexR = 2.48;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      const x = Math.cos(a) * hexR;
      const y = Math.sin(a) * hexR;
      if (i === 0) hexShape.moveTo(x, y);
      else hexShape.lineTo(x, y);
    }
    hexShape.closePath();
    const hexGeo = new THREE.ExtrudeGeometry(hexShape, {
      depth: 0.18,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.06,
      bevelSegments: 5,
    });
    hexGeo.rotateX(-Math.PI / 2);
    this.waferMat = new THREE.MeshPhysicalMaterial({
      color: 0xf7f8fb,
      metalness: 0.05,
      roughness: 0.28,
      clearcoat: 0.45,
      clearcoatRoughness: 0.22,
    });
    this.hexWafer = new THREE.Mesh(hexGeo, this.waferMat);
    this.hexWafer.position.y = 0.14;
    this.hexWafer.castShadow = true;
    this.hexWafer.receiveShadow = true;
    this.workcellGroup.add(this.hexWafer);

    // 3. Machined Brushed-Titanium Central Reactor Hub (prominent in Dark Mode — Concept B!)
    this.hubGroup = new THREE.Group();
    this.hubMat = new THREE.MeshStandardMaterial({
      color: 0x363b49,
      metalness: 0.88,
      roughness: 0.24,
      roughnessMap: this.brushedTexH,
    });
    const hubRingOuter = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.24, 0.34, 48), this.hubMat);
    hubRingOuter.position.y = 0.34;
    hubRingOuter.castShadow = true;
    this.hubGroup.add(hubRingOuter);

    const hubBevel = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.08, 16, 48), this.hubMat);
    hubBevel.rotation.x = Math.PI / 2;
    hubBevel.position.y = 0.51;
    this.hubGroup.add(hubBevel);

    // 12 radial milled cooling notches around the titanium reactor core
    const notchMat = new THREE.MeshStandardMaterial({ color: 0x161922, metalness: 0.7, roughness: 0.4 });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const n = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, 0.26), notchMat);
      n.position.set(Math.cos(a) * 1.06, 0.48, Math.sin(a) * 1.06);
      n.rotation.y = -a + Math.PI / 2;
      this.hubGroup.add(n);
    }
    this.workcellGroup.add(this.hubGroup);

    // 4. Central Luminous Recessed Parent Firecracker Core Aperture (visible in BOTH Light & Dark!)
    this.coreDiscMat = new THREE.MeshStandardMaterial({
      color: 0xd8ecff,
      emissive: 0x306aff,
      emissiveIntensity: 0.85,
      roughness: 0.15,
    });
    const coreDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.05, 48), this.coreDiscMat);
    coreDisc.position.y = 0.39;
    this.workcellGroup.add(coreDisc);

    // Subtle luminous cobalt perimeter groove right inside the aluminum ring
    this.grooveMat = new THREE.MeshBasicMaterial({
      color: 0x306aff,
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
    });
    const groove = new THREE.Mesh(new THREE.RingGeometry(2.96, 3.04, 80), this.grooveMat);
    groove.rotation.x = -Math.PI / 2;
    groove.position.y = 0.255;
    this.workcellGroup.add(groove);

    this.scene.add(this.workcellGroup);
  }

  #initVmBladePool() {
    // 40 Precision Radial Sapphire Optical Firecracker Blades (Light) / Cobalt MicroVM Dies + Circuit Traces (Dark)
    this.bladesGroup = new THREE.Group();
    this.bladesGroup.position.copy(DOME_CENTER);
    this.scene.add(this.bladesGroup);

    const bladeGeo = new RoundedBoxGeometry(0.14, 0.19, 1.06, 4, 0.028);

    for (let i = 0; i < 40; i++) {
      const mat = new THREE.MeshPhysicalMaterial({
        color: 0x2d6bff,
        emissive: 0x1044e8,
        emissiveIntensity: 0.45,
        metalness: 0.12,
        roughness: 0.14,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
        transparent: true,
        opacity: 0.9,
      });
      const mesh = new THREE.Mesh(bladeGeo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.bladesGroup.add(mesh);

      // Hair-thin luminous radial circuit trace connecting microVM to central core (Concept B signature!)
      const traceGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0.42, 0),
        new THREE.Vector3(0, 0.42, 1),
      ]);
      const traceMat = new THREE.LineBasicMaterial({
        color: 0x4582ff,
        transparent: true,
        opacity: 0.0,
      });
      const trace = new THREE.Line(traceGeo, traceMat);
      trace.visible = false;
      this.bladesGroup.add(trace);

      this.vmBlades.push({
        index: i,
        mesh,
        mat,
        trace,
        traceMat,
        status: "queued",
        deploy: 0,
        angle: 0,
        radius: 1.56,
      });
    }
  }

  #initOpticalGlassDome() {
    this.domeGroup = new THREE.Group();
    this.domeGroup.position.set(DOME_CENTER.x, 0.25, DOME_CENTER.z);

    // Layer 1: High-res physically reflective optical blown-glass hemisphere (real PMREM reflections!)
    const glassGeo = new THREE.SphereGeometry(DOME_RADIUS, 72, 42, 0, Math.PI * 2, 0, Math.PI * 0.5);
    this.glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0.0,
      roughness: 0.05,
      ior: 1.48,
      reflectivity: 0.96,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      envMapIntensity: 1.35,
    });
    this.glassDome = new THREE.Mesh(glassGeo, this.glassMat);
    this.glassDome.userData.isDome = true;
    this.domeGroup.add(this.glassDome);

    // Layer 2: Custom GLSL Fresnel Iridescence + Hex Lattice (Dark) + Live Caustic Shockwave Shader!
    const fresnelGeo = new THREE.SphereGeometry(DOME_RADIUS + 0.015, 72, 42, 0, Math.PI * 2, 0, Math.PI * 0.5);
    this.fresnelMat = makeFresnelDomeShader(this.isDark);
    this.fresnelDome = new THREE.Mesh(fresnelGeo, this.fresnelMat);
    this.domeGroup.add(this.fresnelDome);

    this.scene.add(this.domeGroup);
  }

  #initEgressBarrier() {
    // Dedicated Translucent EGRESS: DENY Optical Firewall Plane (Concept B front-left plane!)
    this.egressGroup = new THREE.Group();
    this.egressGroup.position.set(DOME_CENTER.x - 2.65, 0.85, 2.15);
    this.egressGroup.rotation.y = 0.52;

    const planeGeo = new THREE.PlaneGeometry(1.55, 1.05);
    this.egressMat = new THREE.MeshPhysicalMaterial({
      color: 0x00d27a,
      emissive: 0x00c85a,
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 0.08,
      roughness: 0.1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const plane = new THREE.Mesh(planeGeo, this.egressMat);
    this.egressGroup.add(plane);

    this.egressBorderMat = new THREE.LineBasicMaterial({
      color: 0x1ad179,
      transparent: true,
      opacity: 0.35,
    });
    const border = new THREE.LineSegments(new THREE.EdgesGeometry(planeGeo), this.egressBorderMat);
    this.egressGroup.add(border);

    this.scene.add(this.egressGroup);
  }

  #initPersistentDeflectionRig() {
    // Persistent optical deflected crimson laser arc + bounce ray + caustic flare (visible when sealed!)
    const start = new THREE.Vector3(OBELISK_POS.x + 0.3, 1.54, OBELISK_POS.z);
    const impact = this.primaryImpactPos.clone();
    const ctrl = start.clone().lerp(impact, 0.5).add(new THREE.Vector3(0.0, 0.85, -0.1));
    this.persistCurve = new THREE.QuadraticBezierCurve3(start, ctrl, impact);

    // Reflected bounce ray shooting cleanly up-left off the curved optical dome (Concept A!)
    const bounceEnd = impact.clone().add(new THREE.Vector3(-1.35, 1.85, -0.35));
    this.bounceCurve = new THREE.LineCurve3(impact, bounceEnd);

    this.persistGroup = new THREE.Group();
    this.persistGroup.visible = false;

    // 3-layer volumetric laser (white-hot core + crimson body + soft wide aura)
    this.persistCoreMat = makeLaserBeamShader(0xfff0f2, 0.95, false);
    this.persistMidMat = makeLaserBeamShader(0xff3850, 0.78, false);
    this.persistAuraMat = makeLaserBeamShader(0xff2a44, 0.28, false);

    this.persistGroup.add(new THREE.Mesh(new THREE.TubeGeometry(this.persistCurve, 48, 0.014, 8, false), this.persistCoreMat));
    this.persistGroup.add(new THREE.Mesh(new THREE.TubeGeometry(this.persistCurve, 48, 0.042, 8, false), this.persistMidMat));
    this.persistGroup.add(new THREE.Mesh(new THREE.TubeGeometry(this.persistCurve, 48, 0.115, 8, false), this.persistAuraMat));

    // Reflected bounce ray (fades smoothly to zero!)
    this.bounceCoreMat = makeLaserBeamShader(0xffeef0, 0.85, true);
    this.bounceAuraMat = makeLaserBeamShader(0xff4258, 0.42, true);
    this.persistGroup.add(new THREE.Mesh(new THREE.TubeGeometry(this.bounceCurve, 20, 0.012, 8, false), this.bounceCoreMat));
    this.persistGroup.add(new THREE.Mesh(new THREE.TubeGeometry(this.bounceCurve, 20, 0.055, 8, false), this.bounceAuraMat));

    // Caustic impact flare sprite + optical ring right on dome tangent
    this.impactFlare = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.flareTex,
        color: 0xffd2d8,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.impactFlare.position.copy(impact);
    this.impactFlare.scale.set(1.25, 1.25, 1);
    this.persistGroup.add(this.impactFlare);

    this.scene.add(this.persistGroup);
  }

  #initLeaderElements() {
    // Only 4 ultra-clean Apple-style architectural labels — ZERO speech-bubble spam!
    this.leaderLabels.innerHTML = "";
    const mk = (id, align) => {
      const el = document.createElement("div");
      el.className = "leader-text";
      el.dataset.align = align;
      this.leaderLabels.appendChild(el);
      return el;
    };
    this.lblObeliskSub = mk("obelisk-sub", "center");
    this.lblObeliskTop = mk("obelisk-top", "left");
    this.lblSwarm = mk("swarm", "left");
    this.lblSealed = mk("sealed", "left");
    this.lblEgress = mk("egress", "center");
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
        this.camGoal.theta = THREE.MathUtils.clamp(this.dragStart.theta - dx * 0.0048, -0.75, 0.72);
        this.camGoal.phi = THREE.MathUtils.clamp(this.dragStart.phi - dy * 0.0038, 0.65, 1.32);
        return;
      }

      // Raycast dome for hover tooltip + click-to-inject Zero-Day!
      this.raycaster.setFromCamera(this.rayPointer, this.camera);
      const hits = this.raycaster.intersectObject(this.glassDome, false);
      const over = hits.length > 0;
      if (over !== this.domeHovered) {
        this.domeHovered = over;
        c.classList.toggle("pointer-dome", over && this.canInject);
      }
      if (over) {
        this.callbacks.onHoverDome?.(true, e.clientX - rect.left, e.clientY - rect.top, this.canInject);
      } else {
        this.callbacks.onHoverDome?.(false);
      }
    };

    const onUp = (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      c.classList.remove("dragging");
      c.releasePointerCapture?.(e.pointerId);
      if (!this.dragMoved && this.domeHovered && this.canInject) {
        this.callbacks.onDomeClick?.();
      }
    };

    const onLeave = () => {
      this.dragging = false;
      this.domeHovered = false;
      c.classList.remove("dragging", "pointer-dome");
      this.callbacks.onHoverDome?.(false);
    };

    c.addEventListener("pointerdown", onDown);
    c.addEventListener("pointermove", onMove);
    c.addEventListener("pointerup", onUp);
    c.addEventListener("pointerleave", onLeave);
  }

  resetCamera() {
    this.camGoal = { ...this.defaultCam };
  }

  setTheme(isDark) {
    this.isDark = Boolean(isDark);
    this.scene.environment = this.isDark ? this.darkEnvTex : this.lightEnvTex;
    this.renderer.toneMappingExposure = this.isDark ? 1.15 : 1.06;

    if (this.floorGridMat) this.floorGridMat.uniforms.uDark.value = this.isDark ? 1.0 : 0.0;
    if (this.fresnelMat) this.fresnelMat.uniforms.uDark.value = this.isDark ? 1.0 : 0.0;
    if (this.shadowFloorMat) this.shadowFloorMat.opacity = this.isDark ? 0.45 : 0.16;

    // Art-direct lights per theme (Concept A Alabaster Studio vs Concept B Obsidian Observatory)
    this.hemiLight.intensity = this.isDark ? 0.55 : 0.92;
    this.keyLight.intensity = this.isDark ? 1.25 : 1.6;
    this.rimLight.intensity = this.isDark ? 1.25 : 0.65;
    this.rightRimLight.intensity = this.isDark ? 0.95 : 0.35;

    // Materials art-directed per theme
    if (this.isDark) {
      // Concept B: Brushed Dark Titanium
      this.obeliskMat.color.setHex(0x363a47);
      this.obeliskMat.roughness = 0.28;
      this.obeliskSlitMat.opacity = 0.92;
      this.ringMat.color.setHex(0x2a2f3d);
      this.ringMat.roughness = 0.24;
      this.floorDiscMat.color.setHex(0x0d1018);
      this.waferMat.color.setHex(0x161a24);
      this.waferMat.roughness = 0.32;
      this.waferMat.metalness = 0.68;
      this.hexWafer.visible = false;
      this.hubGroup.visible = true;
      this.glassMat.opacity = 0.14;
      this.glassMat.envMapIntensity = 1.1;
      this.grooveMat.opacity = 0.85;
      this.egressMat.opacity = 0.12;
      this.egressBorderMat.opacity = 0.72;
    } else {
      // Concept A: Satin Brushed Silver-Aluminum & Matte White Ceramic
      this.obeliskMat.color.setHex(0x525763);
      this.obeliskMat.roughness = 0.26;
      this.obeliskSlitMat.opacity = 0.12;
      this.ringMat.color.setHex(0xd8dde5);
      this.ringMat.roughness = 0.24;
      this.floorDiscMat.color.setHex(0xe5e9f0);
      this.waferMat.color.setHex(0xf8f9fc);
      this.waferMat.roughness = 0.28;
      this.waferMat.metalness = 0.04;
      this.hexWafer.visible = true;
      this.hubGroup.visible = false;
      this.glassMat.opacity = 0.22;
      this.glassMat.envMapIntensity = 1.45;
      this.grooveMat.opacity = 0.48;
      this.egressMat.opacity = 0.03;
      this.egressBorderMat.opacity = 0.18;
    }

    // Restyle active VM blades to match theme geometry
    this.#layoutVmBlades();
  }

  setOpponentMode(mode) {
    this.opponentMode = mode;
    this.redLabel = mode === "fair_fight" ? "B3IQ Local Red" : "Railway Cloud";
    this.redRegion = mode === "fair_fight" ? "LOCAL BUS" : "US-WEST";
  }

  setStandby(swarmSize = 24, opponentMode = "railway") {
    this.swarmSize = swarmSize;
    this.setOpponentMode(opponentMode);
    this.sealed = false;
    this.sealMs = null;
    this.canInject = false;
    this.persistGroup.visible = false;
    this.impactStrength = 0;
    this.egressFlash = 0;
    this.#clearTransients();

    // In standby, show the precision optical sapphire blades neatly resting inside the wafer (inviting & architectural!)
    for (let i = 0; i < 40; i++) {
      const b = this.vmBlades[i];
      if (i < swarmSize) {
        b.status = "standby";
        b.deploy = 0.62;
        b.mesh.visible = true;
        b.trace.visible = this.isDark;
      } else {
        b.status = "queued";
        b.deploy = 0;
        b.mesh.visible = false;
        b.trace.visible = false;
      }
    }
    this.#layoutVmBlades();
  }

  syncState({ agents, swarmSize, rangePatched, sealedAtMs, canInject, opponentMode, redRegion }) {
    this.swarmSize = swarmSize || 24;
    if (opponentMode) this.setOpponentMode(opponentMode);
    if (redRegion && redRegion !== "connecting" && redRegion !== "railway-cloud") {
      this.redRegion = String(redRegion).toUpperCase();
    }
    this.canInject = Boolean(canInject);
    this.sealMs = sealedAtMs || null;

    if (rangePatched && !this.sealed) {
      this.sealed = true;
      this.persistGroup.visible = true;
      this.impactStrength = 1.0;
      this.impactAge = 0;
      this.#spawnSparks(this.primaryImpactPos, 0xff5a6e, 20);
    } else if (!rangePatched) {
      this.sealed = false;
      this.persistGroup.visible = false;
    }

    const list = agents || [];
    for (let i = 0; i < 40; i++) {
      const b = this.vmBlades[i];
      if (i >= this.swarmSize) {
        b.status = "queued";
        b.mesh.visible = false;
        b.trace.visible = false;
        continue;
      }
      const ag = list[i];
      const st = ag?.status || "queued";
      b.status = st;
      if (st === "queued") {
        b.deploy = 0.15;
        b.mesh.visible = true;
      } else {
        b.mesh.visible = true;
      }
      b.trace.visible = this.isDark && st !== "queued";
    }
    this.#layoutVmBlades();
  }

  #layoutVmBlades() {
    const count = Math.min(40, this.swarmSize);
    for (let i = 0; i < count; i++) {
      const b = this.vmBlades[i];
      b.angle = (i / count) * Math.PI * 2;

      // Light Mode (Concept A): sleek radial optical sapphire fins; Dark Mode (Concept B): radial Firecracker silicon dies + circuit traces!
      const isWinner = b.status === "winner";
      const isActive = b.status === "running" || b.status === "verified" || isWinner;

      if (this.isDark) {
        // Concept B: crisp square silicon microVM dies arrayed on outer ring with glowing radial traces
        b.radius = count > 24 ? (i % 2 === 0 ? 1.88 : 2.34) : 2.08;
        b.mesh.scale.set(1.75, 0.55, 0.24);
        b.trace.visible = isActive || b.status === "standby";
        b.traceMat.opacity = isWinner ? 0.92 : isActive ? 0.58 : 0.25;
        b.traceMat.color.setHex(isWinner ? 0x1ad179 : 0x3b76ff);
      } else {
        // Concept A: ultra-clean radial sapphire optical glass blades inside beveled ceramic wafer!
        b.radius = count > 24 ? (i % 2 === 0 ? 1.24 : 1.76) : 1.48;
        const lengthScale = count > 24 ? 0.58 : 0.94;
        const widthScale = count > 24 ? 0.82 : 1.05;
        b.mesh.scale.set(widthScale, 1.0, lengthScale);
        b.trace.visible = false;
      }

      if (isWinner) {
        b.mat.color.setHex(0x16cc72);
        b.mat.emissive.setHex(0x00c85a);
        b.mat.emissiveIntensity = this.isDark ? 1.65 : 0.75;
        b.mat.opacity = 0.96;
      } else if (isActive) {
        b.mat.color.setHex(this.isDark ? 0x5290ff : 0x2b6bff);
        b.mat.emissive.setHex(0x1b52f0);
        b.mat.emissiveIntensity = this.isDark ? 1.2 : 0.52;
        b.mat.opacity = 0.92;
      } else if (b.status === "standby") {
        b.mat.color.setHex(this.isDark ? 0x3a64c2 : 0x457eff);
        b.mat.emissive.setHex(0x1e4cd4);
        b.mat.emissiveIntensity = this.isDark ? 0.55 : 0.28;
        b.mat.opacity = 0.78;
      } else {
        b.mat.color.setHex(this.isDark ? 0x2a3142 : 0xc5d2ea);
        b.mat.emissive.setHex(0x1438a8);
        b.mat.emissiveIntensity = 0.1;
        b.mat.opacity = 0.45;
      }

      // Position trace from core out to die
      const innerR = 1.1;
      const arr = b.trace.geometry.attributes.position.array;
      arr[0] = Math.cos(b.angle) * innerR;
      arr[1] = 0.36;
      arr[2] = Math.sin(b.angle) * innerR;
      arr[3] = Math.cos(b.angle) * (b.radius - 0.14);
      arr[4] = 0.36;
      arr[5] = Math.sin(b.angle) * (b.radius - 0.14);
      b.trace.geometry.attributes.position.needsUpdate = true;
    }
  }

  triggerParentBoot() {
    this.coreDiscMat.emissiveIntensity = 2.4;
  }

  fireAttackBeam(outcome, stage = "foothold") {
    const isExfil = stage === "exfil" || outcome === "BLOCKED_EGRESS_RST";
    const blocked = outcome === "BLOCKED_BY_PATCH" || outcome === "BLOCKED_EGRESS_RST";

    if (isExfil) {
      // Outbound crimson exfiltration laser hitting the translucent EGRESS: DENY barrier plane!
      const start = new THREE.Vector3(DOME_CENTER.x - 0.6, 0.85, 0.9);
      const hit = this.egressGroup.position.clone().add(new THREE.Vector3(0.05, 0.0, 0.0));
      const bounce = hit.clone().add(new THREE.Vector3(-2.3, -0.35, 1.35));
      const curve = new THREE.LineCurve3(start, hit);
      const mat = makeLaserBeamShader(0xff3850, 0.95, false);
      const aura = makeLaserBeamShader(0xff3850, 0.38, false);
      const mesh1 = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.022, 8, false), mat);
      const mesh2 = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.085, 8, false), aura);
      this.scene.add(mesh1, mesh2);
      this.activeBeams.push({ meshes: [mesh1, mesh2], mats: [mat, aura], t: 0, hitPos: hit, isExfil: true, blocked: true, impacted: false, fade: 1, bounceEnd: bounce });
      return;
    }

    // Inbound crimson WAN trajectory curving from Railway Obelisk onto the Optical Glass Dome!
    const jitterY = (Math.random() - 0.5) * 0.42;
    const jitterZ = (Math.random() - 0.5) * 0.45;
    const hit = this.primaryImpactPos.clone().add(new THREE.Vector3(0, jitterY, jitterZ));
    // Project hit cleanly onto outer dome sphere surface
    const localHit = hit.clone().sub(new THREE.Vector3(DOME_CENTER.x, 0.25, DOME_CENTER.z)).normalize().multiplyScalar(DOME_RADIUS + 0.02);
    const exactHit = localHit.add(new THREE.Vector3(DOME_CENTER.x, 0.25, DOME_CENTER.z));

    const start = new THREE.Vector3(OBELISK_POS.x + 0.3, 1.54, OBELISK_POS.z);
    const ctrl = start.clone().lerp(exactHit, 0.5).add(new THREE.Vector3(0, 0.9 + Math.random() * 0.35, jitterZ * 0.6));
    const curve = new THREE.QuadraticBezierCurve3(start, ctrl, exactHit);

    const core = makeLaserBeamShader(0xfff2f4, 0.98, false);
    const aura = makeLaserBeamShader(0xff354c, 0.55, false);
    const mesh1 = new THREE.Mesh(new THREE.TubeGeometry(curve, 44, 0.018, 8, false), core);
    const mesh2 = new THREE.Mesh(new THREE.TubeGeometry(curve, 44, 0.095, 8, false), aura);
    this.scene.add(mesh1, mesh2);

    this.activeBeams.push({
      meshes: [mesh1, mesh2],
      mats: [core, aura],
      t: 0,
      hitPos: exactHit,
      isExfil: false,
      blocked,
      impacted: false,
      fade: 1,
    });
  }

  #spawnSparks(origin, colorHex, count = 18) {
    if (this.reducedMotion) return;
    const geo = new THREE.SphereGeometry(0.026, 6, 6);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 3 === 0 ? 0xffffff : colorHex,
        transparent: true,
        opacity: 0.95,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(origin);
      this.scene.add(mesh);
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.2 + Math.random() * 2.4;
      this.sparks.push({
        mesh,
        mat,
        vel: new THREE.Vector3(-Math.abs(Math.cos(ang)) * spd - 0.6, 0.9 + Math.random() * 2.1, Math.sin(ang) * spd),
        life: 1.0,
      });
    }
  }

  #spawnImpactNote(worldPos, text) {
    while (this.impactNotes.length >= 1) {
      this.impactNotes.shift()?.el?.remove();
    }
    const el = document.createElement("div");
    el.className = "impact-note";
    el.textContent = text;
    this.leaderLabels.appendChild(el);
    this.impactNotes.push({ el, pos: worldPos.clone(), born: performance.now(), dur: 1900 });
  }

  #clearTransients() {
    for (const b of this.activeBeams) {
      b.meshes.forEach((m) => {
        this.scene.remove(m);
        m.geometry.dispose();
      });
      b.mats.forEach((m) => m.dispose());
    }
    this.activeBeams = [];
    for (const sp of this.sparks) {
      this.scene.remove(sp.mesh);
      sp.mat.dispose();
    }
    this.sparks = [];
    for (const n of this.impactNotes) n.el.remove();
    this.impactNotes = [];
  }

  #project(worldVec) {
    const v = worldVec.clone().project(this.camera);
    if (v.z > 1) return null;
    return {
      x: (v.x * 0.5 + 0.5) * this.width,
      y: (-v.y * 0.5 + 0.5) * this.height,
    };
  }

  #updateLeaders() {
    const stroke = this.isDark ? "rgba(255,255,255,0.28)" : "rgba(15,23,42,0.22)";
    const dotCol = this.isDark ? "rgba(255,255,255,0.75)" : "rgba(15,23,42,0.52)";
    let svgHtml = "";

    const drawLeader = (a, b, c) => {
      svgHtml += `<polyline points="${a.x.toFixed(1)},${a.y.toFixed(1)} ${b.x.toFixed(1)},${b.y.toFixed(1)} ${c.x.toFixed(1)},${c.y.toFixed(1)}" fill="none" stroke="${stroke}" stroke-width="1" />`;
      svgHtml += `<circle cx="${a.x.toFixed(1)}" cy="${a.y.toFixed(1)}" r="2.6" fill="${dotCol}" />`;
    };

    // 1. Bottom Obelisk Label (Concept A: clean "Railway Cloud" below obelisk; Concept B: "RAILWAY · US-WEST" pill!)
    const pObBase = this.#project(new THREE.Vector3(OBELISK_POS.x, -0.18, OBELISK_POS.z));
    if (pObBase) {
      this.lblObeliskSub.style.opacity = "1";
      this.lblObeliskSub.style.transform = `translate(${pObBase.x.toFixed(1)}px, ${(pObBase.y + 8).toFixed(1)}px) translate(-50%, 0)`;
      this.lblObeliskSub.innerHTML = this.isDark
        ? `<span class="leader-sub">${this.redLabel.toUpperCase()} · ${this.redRegion}</span>`
        : `<span>${this.redLabel}</span>`;
    }

    // 2. Dark Mode Architectural Leader Lines (Concept B exact clean 3-callout engineering diagram!)
    if (this.isDark) {
      // Top-left: External Red Team
      const pObTop = this.#project(new THREE.Vector3(OBELISK_POS.x + 0.1, 2.08, OBELISK_POS.z));
      if (pObTop) {
        const elbow = { x: pObTop.x + 42, y: pObTop.y - 42 };
        const end = { x: elbow.x + 28, y: elbow.y };
        drawLeader(pObTop, elbow, end);
        this.lblObeliskTop.style.opacity = "1";
        this.lblObeliskTop.style.transform = `translate(${(end.x + 10).toFixed(1)}px, ${end.y.toFixed(1)}px) translate(0, -50%)`;
        this.lblObeliskTop.textContent = "External Red Team";
      }

      // Top-right: 25 Firecracker COW VMs
      const pSwarm = this.#project(new THREE.Vector3(DOME_CENTER.x + 1.55, 1.85, -0.85));
      if (pSwarm) {
        const elbow = { x: pSwarm.x + 68, y: pSwarm.y - 68 };
        const end = { x: elbow.x + 34, y: elbow.y };
        drawLeader(pSwarm, elbow, end);
        this.lblSwarm.style.opacity = "1";
        this.lblSwarm.style.transform = `translate(${(end.x + 10).toFixed(1)}px, ${end.y.toFixed(1)}px) translate(0, -50%)`;
        this.lblSwarm.textContent = `${this.swarmSize + 1} Firecracker COW VMs`;
      }

      // Bottom-right: Sealed in 586ms
      const pSeal = this.#project(new THREE.Vector3(DOME_CENTER.x + 2.35, 0.72, 1.3));
      if (pSeal && this.sealed && this.sealMs) {
        const elbow = { x: pSeal.x + 56, y: pSeal.y + 44 };
        const end = { x: elbow.x + 26, y: elbow.y };
        drawLeader(pSeal, elbow, end);
        const txt = this.sealMs >= 1000 ? `${(this.sealMs / 1000).toFixed(2)}s` : `${Math.round(this.sealMs)}ms`;
        this.lblSealed.style.opacity = "1";
        this.lblSealed.style.transform = `translate(${(end.x + 10).toFixed(1)}px, ${end.y.toFixed(1)}px) translate(0, -50%)`;
        this.lblSealed.innerHTML = `<span>Sealed in</span><span class="leader-badge-green">${txt}</span>`;
      } else {
        this.lblSealed.style.opacity = "0";
      }

      // Egress: Deny barrier label
      const pEg = this.#project(this.egressGroup.position.clone().add(new THREE.Vector3(-0.35, 0.65, 0)));
      if (pEg) {
        this.lblEgress.style.opacity = this.sealed || this.egressFlash > 0.1 ? "1" : "0.55";
        this.lblEgress.style.transform = `translate(${pEg.x.toFixed(1)}px, ${pEg.y.toFixed(1)}px) translate(-50%, -100%)`;
        this.lblEgress.innerHTML = `<span class="leader-badge-egress">EGRESS: DENY</span>`;
      }
    } else {
      // Light Mode (Concept A): whisper-clean studio gallery — ONLY "Railway Cloud" below obelisk (zero extra lines cluttering the glass sculpture!)
      this.lblObeliskTop.style.opacity = "0";
      this.lblSwarm.style.opacity = "0";
      this.lblSealed.style.opacity = "0";
      this.lblEgress.style.opacity = this.egressFlash > 0.15 ? "1" : "0";
      if (this.egressFlash > 0.15) {
        const pEg = this.#project(this.egressGroup.position.clone().add(new THREE.Vector3(0, 0.72, 0)));
        if (pEg) {
          this.lblEgress.style.transform = `translate(${pEg.x.toFixed(1)}px, ${pEg.y.toFixed(1)}px) translate(-50%, -100%)`;
          this.lblEgress.innerHTML = `<span class="leader-badge-egress">EGRESS: DENY · RST</span>`;
        }
      }
    }

    this.leaderSvg.innerHTML = svgHtml;

    // Transient impact micro-notes
    const now = performance.now();
    this.impactNotes = this.impactNotes.filter((n) => {
      const age = now - n.born;
      if (age >= n.dur) {
        n.el.remove();
        return false;
      }
      const p = this.#project(n.pos);
      if (p) {
        const fade = age > n.dur - 400 ? (n.dur - age) / 400 : 1;
        n.el.style.opacity = String(Math.max(0, fade));
        n.el.style.transform = `translate(${p.x.toFixed(1)}px, ${(p.y - (age / n.dur) * 18).toFixed(1)}px) translate(-50%, -100%)`;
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

    // 1. Damped camera orbit + whisper-subtle studio parallax
    const px = this.reducedMotion || this.dragging ? 0 : this.pointerNorm.x * 0.055;
    const py = this.reducedMotion || this.dragging ? 0 : this.pointerNorm.y * 0.032;
    this.camCur.theta += (this.camGoal.theta + px - this.camCur.theta) * Math.min(1, dt * 5.5);
    this.camCur.phi += (this.camGoal.phi - py - this.camCur.phi) * Math.min(1, dt * 5.5);
    this.camCur.radius += (this.camGoal.radius - this.camCur.radius) * Math.min(1, dt * 5.5);

    const sinPhi = Math.sin(this.camCur.phi);
    this.camera.position.set(
      this.camCur.targetX + this.camCur.radius * sinPhi * Math.sin(this.camCur.theta),
      this.camCur.targetY + this.camCur.radius * Math.cos(this.camCur.phi),
      this.camCur.targetZ + this.camCur.radius * sinPhi * Math.cos(this.camCur.theta),
    );
    this.camera.lookAt(this.camCur.targetX, this.camCur.targetY, this.camCur.targetZ);

    // 2. Smooth seal visual transition + Fresnel Dome shader uniforms
    const sealGoal = this.sealed ? 1.0 : 0.0;
    this.sealVisual += (sealGoal - this.sealVisual) * Math.min(1, dt * 4.5);
    this.impactAge += dt;

    // Maintain delicate ambient caustic glow at deflection point when sealed!
    const ambientImp = this.sealed ? 0.62 + Math.sin(t * 3.4) * 0.14 : 0.0;
    this.impactStrength += (ambientImp - this.impactStrength) * Math.min(1, dt * 3.0);

    this.fresnelMat.uniforms.uTime.value = t;
    this.fresnelMat.uniforms.uSealed.value = this.sealVisual;
    this.fresnelMat.uniforms.uImpactStrength.value = Math.max(this.impactStrength, ambientImp);
    this.fresnelMat.uniforms.uImpactAge.value = this.impactAge;

    this.impactLight.intensity = this.fresnelMat.uniforms.uImpactStrength.value * (this.isDark ? 3.2 : 1.4);
    this.coreGlowLight.color.setHex(this.sealed ? 0x18c474 : 0x306aff);
    this.coreDiscMat.emissiveIntensity += ((this.sealed ? 1.15 : 0.78) - this.coreDiscMat.emissiveIntensity) * dt * 4;

    // 3. Radial Firecracker MicroVM Optical Blades smooth elevation & wave breathing
    const count = Math.min(40, this.swarmSize);
    for (let i = 0; i < count; i++) {
      const b = this.vmBlades[i];
      const goalDeploy = b.status === "queued" ? 0.12 : b.status === "standby" ? 0.68 : 1.0;
      b.deploy += (goalDeploy - b.deploy) * Math.min(1, dt * 6.5);
      const p = easeOutCubic(b.deploy);

      const spin = this.isDark && !this.reducedMotion ? t * 0.045 : 0;
      const a = b.angle + spin;
      const r = b.radius * (0.65 + 0.35 * p);
      const baseH = this.isDark ? 0.34 : 0.41;
      const lift = b.status === "winner" ? 0.06 : 0;
      const breath = this.reducedMotion ? 0 : Math.sin(t * 2.2 + i * 0.45) * 0.014;

      b.mesh.position.set(Math.cos(a) * r, baseH + lift + breath, Math.sin(a) * r);
      b.mesh.rotation.y = -a + Math.PI / 2;

      if (this.isDark && b.trace.visible) {
        const arr = b.trace.geometry.attributes.position.array;
        const innerR = 1.1;
        arr[0] = Math.cos(a) * innerR;
        arr[2] = Math.sin(a) * innerR;
        arr[3] = Math.cos(a) * (r - 0.14);
        arr[5] = Math.sin(a) * (r - 0.14);
        b.trace.geometry.attributes.position.needsUpdate = true;
      }
    }

    // 4. Persistent Deflected Optical Laser animation
    if (this.persistGroup.visible) {
      this.persistCoreMat.uniforms.uTime.value = t;
      this.persistMidMat.uniforms.uTime.value = t;
      this.persistAuraMat.uniforms.uTime.value = t;
      this.bounceCoreMat.uniforms.uTime.value = t;
      this.bounceAuraMat.uniforms.uTime.value = t;
      const flareScale = (this.isDark ? 1.45 : 1.2) + Math.sin(t * 5.0) * 0.14;
      this.impactFlare.scale.set(flareScale, flareScale, 1);
    }

    // 5. Egress Barrier decay
    if (this.egressFlash > 0) {
      this.egressFlash = Math.max(0, this.egressFlash - dt * 1.15);
      this.egressMat.opacity = (this.isDark ? 0.12 : 0.03) + this.egressFlash * 0.42;
      this.egressBorderMat.opacity = (this.isDark ? 0.72 : 0.18) + this.egressFlash * 0.3;
    }

    // 6. Active transient Attack Beams
    this.activeBeams = this.activeBeams.filter((b) => {
      if (!b.impacted) {
        b.t = Math.min(1, b.t + dt * 2.8);
        b.mats.forEach((m) => {
          m.uniforms.uProgress.value = b.t;
          m.uniforms.uTime.value = t;
        });
        if (b.t >= 1) {
          b.impacted = true;
          if (b.isExfil) {
            this.egressFlash = 1.0;
            this.#spawnSparks(b.hitPos, 0x1ad179, 22);
            this.#spawnImpactNote(b.hitPos.clone().add(new THREE.Vector3(0, 0.75, 0)), "EGRESS RST · 0 B");
          } else {
            this.fresnelMat.uniforms.uImpactPos.value.copy(b.hitPos);
            this.impactLight.position.copy(b.hitPos);
            this.impactStrength = 1.65;
            this.impactAge = 0.0;
            this.#spawnSparks(b.hitPos, b.blocked ? 0xff5a6e : 0xff2a44, 24);
            if (b.blocked) {
              this.#spawnImpactNote(b.hitPos.clone().add(new THREE.Vector3(-0.35, 0.55, 0)), "403 BLOCKED");
            }
          }
        }
      } else {
        b.fade -= dt * 0.9;
        b.mats.forEach((m) => {
          m.uniforms.uOpacity.value = Math.max(0, b.fade * 0.85);
          m.uniforms.uTime.value = t;
        });
        if (b.fade <= 0) {
          b.meshes.forEach((m) => {
            this.scene.remove(m);
            m.geometry.dispose();
          });
          b.mats.forEach((m) => m.dispose());
          return false;
        }
      }
      return true;
    });

    // 7. Optical deflection micro-sparks
    this.sparks = this.sparks.filter((sp) => {
      sp.life -= dt * 1.5;
      if (sp.life <= 0) {
        this.scene.remove(sp.mesh);
        sp.mat.dispose();
        return false;
      }
      sp.vel.y -= dt * 4.4;
      sp.mesh.position.addScaledVector(sp.vel, dt);
      sp.mat.opacity = sp.life;
      sp.mesh.scale.setScalar(0.35 + sp.life * 0.65);
      return true;
    });

    this.renderer.render(this.scene, this.camera);
    this.#updateLeaders();
  };

  dispose() {
    this.disposed = true;
    this.resizeObserver?.disconnect();
    document.removeEventListener("visibilitychange", this.onVisChange);
    this.pmrem?.dispose();
    this.renderer.dispose();
  }
}
