import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { fabricTexture } from './textures.js';

export const SKIN_TONES = {
  ivory: '#f1e4d6',
  sand: '#d9b48f',
  bronze: '#a8754d',
  espresso: '#5b3a29',
};

// Garment silhouettes: [fraction of body height, radius in metres] for an average (165 cm, BMI 21) body.
const FITS = {
  flowing: [[0.63, 0.205], [0.53, 0.23], [0.4, 0.255], [0.25, 0.285], [0.1, 0.315], [0, 0.335]],
  fitted: [[0.63, 0.168], [0.53, 0.2], [0.4, 0.207], [0.25, 0.222], [0.1, 0.24], [0, 0.255]],
  butterfly: [[0.63, 0.22], [0.53, 0.245], [0.4, 0.275], [0.25, 0.305], [0.1, 0.335], [0, 0.36]],
};

const SLEEVES = {
  straight: (t) => 0.052 + 0.006 * t,
  wide: (t) => 0.058 + 0.06 * t * t,
  bell: (t) => (t < 0.55 ? 0.054 : 0.054 + 0.13 * Math.pow((t - 0.55) / 0.45, 1.6)),
  butterfly: (t) => 0.09 + 0.12 * t,
};

const smooth = (a, b, t) => a + (b - a) * (0.5 - 0.5 * Math.cos(Math.PI * t));

function sampleProfile(profile, y) {
  // profile: [[y, r]] sorted by y descending
  if (y >= profile[0][0]) return profile[0][1];
  for (let i = 0; i < profile.length - 1; i++) {
    const [y0, r0] = profile[i];
    const [y1, r1] = profile[i + 1];
    if (y <= y0 && y >= y1) return smooth(r0, r1, (y0 - y) / (y0 - y1 || 1));
  }
  return profile[profile.length - 1][1];
}

export function bodyMetrics(heightCm, weightKg) {
  const H = heightCm / 100;
  const bmi = weightKg / (H * H);
  const width = THREE.MathUtils.clamp(0.82 + (bmi - 21) * 0.034, 0.8, 1.5);
  return { H, bmi, width };
}

export function recommendSize(heightCm, weightKg) {
  const size = weightKg < 50 ? 'XS' : weightKg < 60 ? 'S' : weightKg < 70 ? 'M' : weightKg < 82 ? 'L' : weightKg < 96 ? 'XL' : 'XXL';
  const inches = Math.round(THREE.MathUtils.clamp(52 + ((heightCm - 150) / 5) * 2, 48, 66) / 2) * 2;
  return { size, inches };
}

export class Studio {
  constructor(container, { compact = false } = {}) {
    this.container = container;
    this.compact = compact;
    const renderer = (this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false }));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(renderer.domElement);

    const scene = (this.scene = new THREE.Scene());
    this.camera = new THREE.PerspectiveCamera(28, 1, 0.05, 60);
    this.camera.position.set(0.6, 1.25, 5.2);

    const controls = (this.controls = new OrbitControls(this.camera, renderer.domElement));
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.minDistance = 1.6;
    controls.maxDistance = 8;
    controls.maxPolarAngle = Math.PI * 0.56;
    controls.autoRotateSpeed = 1.4;

    scene.add(new THREE.HemisphereLight(0xf4f2ff, 0x8f88b0, 1.0));
    const key = new THREE.DirectionalLight(0xfff1dc, 2.6);
    key.position.set(2.2, 4, 3);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -1.5;
    key.shadow.camera.right = 1.5;
    key.shadow.camera.top = 2.6;
    key.shadow.camera.bottom = -0.5;
    key.shadow.bias = -0.0004;
    key.shadow.radius = 6;
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xd9b06b, 2.2);
    rim.position.set(-3, 2.5, -3);
    scene.add(rim);
    const fill = new THREE.DirectionalLight(0xbfd2ff, 0.6);
    fill.position.set(-3, 1, 3);
    scene.add(fill);

    // Stage
    const stage = new THREE.Mesh(
      new THREE.CylinderGeometry(1.05, 1.12, 0.06, 96),
      new THREE.MeshPhysicalMaterial({ color: 0xf3f1fb, roughness: 0.35, metalness: 0.05, clearcoat: 0.6, clearcoatRoughness: 0.25 }),
    );
    stage.position.y = -0.03;
    stage.receiveShadow = true;
    scene.add(stage);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.085, 0.008, 12, 160),
      new THREE.MeshStandardMaterial({ color: 0xc9a45c, emissive: 0xc9a45c, emissiveIntensity: 0.9, metalness: 1, roughness: 0.3 }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.002;
    scene.add(ring);

    this.root = new THREE.Group();
    scene.add(this.root);
    this.animated = [];
    this.params = null;
    this.timer = new THREE.Timer();
    this.running = true;

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
    const loop = () => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      this.tick();
    };
    loop();
  }

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setAutoRotate(on) {
    this.controls.autoRotate = on;
  }

  dispose() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.clear();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  clear() {
    this.root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material && !o.material.userData.shared) o.material.dispose();
    });
    this.root.clear();
    this.animated = [];
  }

  frame(totalH) {
    const t = this.controls.target;
    const target = new THREE.Vector3(0, totalH * 0.52, 0);
    const dist = 2.6 + totalH * 1.45;
    if (!this.framed) {
      this.camera.position.set(dist * 0.18, totalH * 0.62, dist);
      this.framed = true;
    } else {
      const dir = this.camera.position.clone().sub(t).normalize();
      this.camera.position.copy(target.clone().add(dir.multiplyScalar(Math.max(this.camera.position.distanceTo(t), 1.8))));
    }
    t.copy(target);
    this.controls.update();
  }

  /**
   * params: { height, weight, skin, design, heel, length: 'floor'|'ankle'|'midi', fit, sleeve, sheila, colorOverride }
   */
  update(params) {
    this.params = params;
    this.clear();
    const { H, width: wf } = bodyMetrics(params.height, params.weight);
    const kH = H / 1.65;
    const kx = wf * Math.sqrt(kH);
    const heel = params.heel;
    const heelH = heel ? (heel.heel_cm || 8) / 100 : 0;
    const design = { ...(params.design || {}), ...(params.colorOverride ? { color: params.colorOverride } : {}) };
    const fit = params.fit || design.fit || 'flowing';
    const sleeve = params.sleeve || design.sleeve || 'wide';

    const skinMat = new THREE.MeshPhysicalMaterial({ color: params.skin || SKIN_TONES.sand, roughness: 0.5, sheen: 0.4, clearcoat: 0.25, clearcoatRoughness: 0.6 });
    const bodyTex = fabricTexture(design, 'body', this.renderer);
    const sleeveTex = fabricTexture(design, 'sleeve', this.renderer);
    const base = new THREE.Color(design.color || '#111');
    const dark = base.getHSL({}).l < 0.25;
    const sheen = base.clone().lerp(new THREE.Color('#ffffff'), dark ? 0.35 : 0.5);
    const fabric = (map) =>
      new THREE.MeshPhysicalMaterial({
        map,
        roughness: dark ? 0.62 : 0.75,
        sheen: dark ? 0.55 : 0.8,
        sheenRoughness: 0.5,
        sheenColor: sheen,
        side: THREE.DoubleSide,
      });
    const bodyMat = fabric(bodyTex);
    const sleeveMat = fabric(sleeveTex);
    if (design.sheer_sleeves) {
      sleeveMat.transparent = true;
      sleeveMat.opacity = 0.82;
      sleeveMat.depthWrite = false;
    }

    const body = new THREE.Group();
    body.position.y = heelH;
    this.root.add(body);
    const add = (mesh, parent = body) => {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // ---------- Mannequin ----------
    const torsoProfile = [
      [0.5, 0.0], [0.505, 0.1], [0.53, 0.172], [0.58, 0.16], [0.625, 0.128], [0.68, 0.14], [0.72, 0.152],
      [0.78, 0.142], [0.815, 0.12], [0.84, 0.07], [0.855, 0.05], [0.885, 0.05],
    ].map(([y, r]) => new THREE.Vector2(r * kx, y * H));
    const torso = add(new THREE.Mesh(new THREE.LatheGeometry(torsoProfile, 48), skinMat));
    torso.scale.z = 0.72;

    for (const side of [-1, 1]) {
      const legPts = [[0.045, 0.0], [0.05, 0.028], [0.15, 0.038], [0.28, 0.044], [0.4, 0.062], [0.5, 0.078], [0.52, 0.0]].map(
        ([y, r]) => new THREE.Vector2(r * kx, y * H),
      );
      const leg = add(new THREE.Mesh(new THREE.LatheGeometry(legPts, 24), skinMat));
      leg.position.x = side * 0.068 * kx;

      const shoulder = add(new THREE.Mesh(new THREE.SphereGeometry(0.058 * kx, 24, 16), skinMat));
      shoulder.position.set(side * 0.175 * kx, 0.81 * H, 0);

      const arm = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.18 * kx, 0.81 * H, 0),
        new THREE.Vector3(side * 0.235 * kx, 0.63 * H, 0.0),
        new THREE.Vector3(side * 0.255 * kx, 0.475 * H, 0.06),
      ]);
      add(new THREE.Mesh(new THREE.TubeGeometry(arm, 24, 0.034 * kx, 12), skinMat));
      const hand = add(new THREE.Mesh(new THREE.SphereGeometry(0.04, 16, 12), skinMat));
      hand.scale.set(0.7, 1.5, 1);
      hand.position.copy(arm.getPoint(1)).add(new THREE.Vector3(0, -0.06, 0.01));
    }

    const head = add(new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28), skinMat));
    head.scale.set(0.078 * kH, 0.108 * kH, 0.092 * kH);
    head.position.set(0, 0.93 * H, 0.01);

    // ---------- Feet & heels ----------
    const footLen = 0.235 * kH;
    for (const side of [-1, 1]) {
      const foot = new THREE.Group();
      foot.position.set(side * 0.075 * kx, 0, 0.02);
      this.root.add(foot);
      const pitch = heelH ? Math.atan2(heelH, footLen * 0.72) : 0;
      const f = add(new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), skinMat), foot);
      f.scale.set(0.034 * kx, 0.028, footLen / 2);
      f.position.set(0, heelH ? heelH / 2 + 0.03 : 0.028, footLen * 0.28);
      f.rotation.x = pitch;
      if (heel) {
        const shoeMat = new THREE.MeshPhysicalMaterial({
          color: heel.color || '#111',
          roughness: 0.25,
          metalness: /c9a45c|gold|d4af37/i.test(heel.color || '') ? 0.85 : 0.1,
          clearcoat: 1,
          clearcoatRoughness: 0.15,
        });
        const sole = add(new THREE.Mesh(new THREE.BoxGeometry(0.07 * kx, 0.012, footLen * 1.02), shoeMat), foot);
        sole.position.set(0, heelH / 2 + 0.006, footLen * 0.28);
        sole.rotation.x = pitch;
        const stem = add(new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.005, heelH, 14), shoeMat), foot);
        stem.position.set(0, heelH / 2, -footLen * 0.17);
        const vamp = add(new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), shoeMat), foot);
        vamp.scale.set(0.038 * kx, 0.03, 0.07);
        vamp.position.set(0, 0.022, footLen * 0.6);
        vamp.rotation.x = pitch * 0.6;
        const strap = add(new THREE.Mesh(new THREE.TorusGeometry(0.034 * kx, 0.005, 8, 32), shoeMat), foot);
        strap.position.set(0, heelH + 0.035, -footLen * 0.08);
        strap.rotation.x = Math.PI / 2 - pitch;
      }
    }

    // ---------- Abaya body ----------
    const floorLocal = -heelH;
    const hemWorld = params.length === 'midi' ? heelH + 0.2 * H : params.length === 'floor' ? 0.012 : heelH + 0.07 * H;
    const hemLocal = hemWorld - heelH;
    const top = [[0.87, 0.058], [0.85, 0.1], [0.83, 0.165], [0.805, 0.205], [0.77, 0.2], [0.72, 0.19]];
    const fitProfile = FITS[fit] || FITS.flowing;
    const profile = [...top, ...fitProfile.slice(0, -1)].map(([y, r]) => [y * H, r * kx]);
    const hemR = fitProfile[fitProfile.length - 1][1] * kx;
    profile.push([Math.max(hemLocal, floorLocal + 0.008), hemR]);
    profile.sort((a, b) => b[0] - a[0]);
    const garment = this.makeGarment(profile, { waistY: 0.62 * H, hemY: profile[profile.length - 1][0], kx });
    add(new THREE.Mesh(garment.geometry, bodyMat));
    this.animated.push(garment);

    // ---------- Sleeves ----------
    const sleeveFn = SLEEVES[sleeve] || SLEEVES.wide;
    for (const side of [-1, 1]) {
      const path = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.16 * kx, 0.815 * H, 0),
        new THREE.Vector3(side * 0.2 * kx, 0.8 * H, 0),
        new THREE.Vector3(side * 0.245 * kx, 0.63 * H, 0.0),
        new THREE.Vector3(side * 0.27 * kx, 0.47 * H, 0.06),
      ]);
      const s = this.makeSleeve(path, (t) => sleeveFn(t) * Math.sqrt(kx) + 0.01, side);
      add(new THREE.Mesh(s.geometry, sleeveMat));
      this.animated.push(s);
    }

    // ---------- Sheila (head scarf) ----------
    if (params.sheila) {
      const scarfDesign = { color: design.color, accent: design.accent, pattern: 'plain' };
      const scarfMat = fabric(fabricTexture(scarfDesign, 'sleeve', this.renderer));
      const gap = 1.05;
      const hood = add(
        new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32, Math.PI / 2 + gap / 2, Math.PI * 2 - gap, 0, Math.PI * 0.78), scarfMat),
      );
      hood.scale.set(0.095 * kH, 0.125 * kH, 0.11 * kH);
      hood.position.set(0, 0.935 * H, 0.0);
      // Wrap under the chin and over the shoulders like a cape.
      const drapePts = [[0.885, 0.08 * kH], [0.865, 0.1 * kH], [0.85, 0.13 * kx], [0.82, 0.19 * kx], [0.79, 0.222 * kx], [0.765, 0.226 * kx]].map(
        ([y, r]) => new THREE.Vector2(r + 0.008, y * H),
      );
      const drape = add(new THREE.Mesh(new THREE.LatheGeometry(drapePts, 72), scarfMat));
      drape.scale.z = 0.86;
      drape.position.z = -0.004;
    }

    this.frame(H + heelH);
  }

  makeGarment(profile, { waistY, hemY, kx }) {
    const rings = 72;
    const segs = 96;
    const topY = profile[0][0];
    const pos = new Float32Array((rings + 1) * (segs + 1) * 3);
    const uv = new Float32Array((rings + 1) * (segs + 1) * 2);
    const base = [];
    for (let i = 0; i <= rings; i++) {
      const y = topY + (hemY - topY) * (i / rings);
      const r = sampleProfile(profile, y);
      const flow = THREE.MathUtils.clamp((waistY - y) / (waistY - hemY), 0, 1);
      const depth = 0.74 + 0.22 * flow;
      for (let j = 0; j <= segs; j++) {
        const u = j / segs;
        const theta = (u - 0.5) * Math.PI * 2;
        base.push({ y, r, theta, flow, depth });
        const k = i * (segs + 1) + j;
        uv[k * 2] = u;
        uv[k * 2 + 1] = 1 - i / rings;
      }
    }
    const idx = [];
    for (let i = 0; i < rings; i++)
      for (let j = 0; j < segs; j++) {
        const a = i * (segs + 1) + j;
        const b = a + segs + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(idx);
    const foldAmp = 0.018 * kx;
    const apply = (time) => {
      for (let k = 0; k < base.length; k++) {
        const { y, r, theta, flow, depth } = base[k];
        const f2 = flow * flow;
        const fold =
          foldAmp * flow * (0.6 * Math.sin(theta * 11 + time * 0.9 + flow * 2) + 0.4 * Math.sin(theta * 19 - time * 0.6));
        const rr = r + fold;
        const sway = f2 * 0.012 * Math.sin(time * 0.8);
        pos[k * 3] = rr * Math.sin(theta) + sway;
        pos[k * 3 + 1] = y + f2 * 0.006 * Math.sin(theta * 7 + time);
        pos[k * 3 + 2] = rr * Math.cos(theta) * depth + f2 * 0.008 * Math.cos(time * 0.7);
      }
      geometry.attributes.position.needsUpdate = true;
      geometry.computeVertexNormals();
    };
    apply(0);
    return { geometry, apply };
  }

  makeSleeve(curve, radiusFn, side) {
    const n = 40;
    const m = 32;
    const pos = new Float32Array((n + 1) * (m + 1) * 3);
    const uv = new Float32Array((n + 1) * (m + 1) * 2);
    const frames = [];
    const up = new THREE.Vector3(0, 0, 1);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const p = curve.getPointAt(t);
      const tan = curve.getTangentAt(t);
      const nrm = new THREE.Vector3().crossVectors(tan, up).normalize();
      const bin = new THREE.Vector3().crossVectors(tan, nrm).normalize();
      frames.push({ p, nrm, bin, t, r: radiusFn(t) });
      for (let j = 0; j <= m; j++) {
        const k = i * (m + 1) + j;
        uv[k * 2] = j / m;
        uv[k * 2 + 1] = 1 - t;
      }
    }
    const idx = [];
    for (let i = 0; i < n; i++)
      for (let j = 0; j < m; j++) {
        const a = i * (m + 1) + j;
        const b = a + m + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(idx);
    const apply = (time) => {
      for (let i = 0; i <= n; i++) {
        const { p, nrm, bin, t, r } = frames[i];
        for (let j = 0; j <= m; j++) {
          const a = (j / m) * Math.PI * 2;
          const rr = r * (1 + 0.06 * t * Math.sin(a * 6 + time * 1.1));
          const droop = t * t * r * 0.35;
          const k = (i * (m + 1) + j) * 3;
          const c = Math.cos(a);
          const s = Math.sin(a);
          pos[k] = p.x + rr * (c * nrm.x + s * bin.x) * (1 + 0.1 * t);
          pos[k + 1] = p.y + rr * (c * nrm.y + s * bin.y) - droop * Math.max(0, -Math.sin(a + (side > 0 ? 0 : Math.PI)));
          pos[k + 2] = p.z + rr * (c * nrm.z + s * bin.z);
        }
      }
      geometry.attributes.position.needsUpdate = true;
      geometry.computeVertexNormals();
    };
    apply(0);
    return { geometry, apply };
  }

  tick() {
    this.timer.update();
    const time = this.timer.getElapsed();
    if (!this.frameCount) this.frameCount = 0;
    this.frameCount++;
    // Animate the fabric at ~30fps to stay light on phones.
    if (this.frameCount % 2 === 0) for (const a of this.animated) a.apply(time);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
