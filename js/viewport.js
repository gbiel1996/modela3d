// Área 3D: mostra a mesa da impressora, as peças, a seleção e as setas de mover/girar.
// Eixo Z para cima (como nas impressoras 3D). Unidades: milímetros.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { worldBounds, unionBounds } from './kernel.js';

const DEG = Math.PI / 180;
const ACCENT = new THREE.Color('#f26b1d');

export class Viewport extends EventTarget {
  constructor(container, doc) {
    super();
    this.container = container;
    this.doc = doc;
    this.objects = new Map(); // id -> { mesh, edges, part }
    this.geoCache = new Map(); // MeshData -> { geo, edges }
    this.needsRender = true;
    this.locked = false; // durante a pré-visualização de "Unir peças"
    this.snap = true;
    this.mode = 'translate';

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 0);
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(35, 1, 0.5, 6000);
    camera.up.set(0, 0, 1);
    camera.position.set(140, -220, 170);
    this.camera = camera;

    scene.add(new THREE.HemisphereLight(0xffffff, 0x8d97a5, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(120, -160, 260);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xffffff, 0.55);
    fill.position.set(-180, 140, 80);
    scene.add(fill);
    const under = new THREE.DirectionalLight(0xffffff, 0.35);
    under.position.set(0, 0, -200);
    scene.add(under);

    this.partsGroup = new THREE.Group();
    scene.add(this.partsGroup);
    this.previewGroup = new THREE.Group();
    scene.add(this.previewGroup);
    this.bedGroup = new THREE.Group();
    scene.add(this.bedGroup);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = false;
    controls.screenSpacePanning = true;
    controls.zoomToCursor = true;
    controls.addEventListener('change', () => this.render());
    this.controls = controls;

    const gizmo = new TransformControls(camera, renderer.domElement);
    gizmo.setSize(0.9);
    gizmo.setTranslationSnap(1);
    gizmo.setRotationSnap(15 * DEG);
    gizmo.addEventListener('dragging-changed', (e) => {
      controls.enabled = !e.value;
    });
    gizmo.addEventListener('change', () => this.render());
    gizmo.addEventListener('mouseDown', () => this.onGizmoStart());
    gizmo.addEventListener('objectChange', () => this.onGizmoChange());
    gizmo.addEventListener('mouseUp', () => this.onGizmoEnd());
    this.gizmo = gizmo;
    this.gizmoHelper = gizmo.getHelper();
    scene.add(this.gizmoHelper);
    this.pivot = new THREE.Object3D();
    scene.add(this.pivot);

    this.raycaster = new THREE.Raycaster();
    this.setupPointer();
    this.setBed(doc.bed.w, doc.bed.d);

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();

    const loop = () => {
      if (this.needsRender) {
        this.needsRender = false;
        renderer.render(scene, camera);
      }
      requestAnimationFrame(loop);
    };
    loop();
  }

  render() {
    this.needsRender = true;
  }

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  // --- mesa da impressora --------------------------------------------------
  setBed(w, d) {
    this.bed = { w, d };
    this.bedGroup.clear();
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false })
    );
    plane.position.z = -0.06;
    plane.renderOrder = -2;
    this.bedGroup.add(plane);

    const minor = [], major = [];
    const addLine = (arr, x1, y1, x2, y2) => arr.push(x1, y1, -0.04, x2, y2, -0.04);
    for (let x = 0; x <= w / 2; x += 10) {
      for (const sx of x === 0 ? [0] : [x, -x]) addLine(x % 50 === 0 ? major : minor, sx, -d / 2, sx, d / 2);
    }
    for (let y = 0; y <= d / 2; y += 10) {
      for (const sy of y === 0 ? [0] : [y, -y]) addLine(y % 50 === 0 ? major : minor, -w / 2, sy, w / 2, sy);
    }
    const lines = (arr, color, opacity) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
      l.renderOrder = -1;
      return l;
    };
    this.bedGroup.add(lines(minor, 0x8a96a8, 0.28));
    this.bedGroup.add(lines(major, 0x6b778a, 0.5));
    const border = [];
    addLine(border, -w / 2, -d / 2, w / 2, -d / 2);
    addLine(border, w / 2, -d / 2, w / 2, d / 2);
    addLine(border, w / 2, d / 2, -w / 2, d / 2);
    addLine(border, -w / 2, d / 2, -w / 2, -d / 2);
    this.bedGroup.add(lines(border, 0x46536a, 0.9));

    // Eixos X (vermelho) e Y (verde) no canto
    const ax = [], ay = [];
    addLine(ax, -w / 2, -d / 2, -w / 2 + 20, -d / 2);
    addLine(ay, -w / 2, -d / 2, -w / 2, -d / 2 + 20);
    const lx = lines(ax, 0xe53935, 1);
    const ly = lines(ay, 0x2e9d4f, 1);
    lx.position.z = ly.position.z = 0.05;
    this.bedGroup.add(lx, ly);

    // Etiqueta "FRENTE"
    const c = document.createElement('canvas');
    c.width = 256; c.height = 64;
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(70,83,106,0.75)';
    ctx.font = 'bold 34px Segoe UI, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('FRENTE', 128, 34);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 10),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
    );
    label.position.set(0, -d / 2 - 8, 0);
    this.bedGroup.add(label);
    this.render();
  }

  // --- peças ---------------------------------------------------------------
  geometryFor(md) {
    let g = this.geoCache.get(md);
    if (!g) {
      const base = new THREE.BufferGeometry();
      base.setAttribute('position', new THREE.BufferAttribute(md.positions, 3));
      base.setIndex(new THREE.BufferAttribute(md.indices, 1));
      const geo = toCreasedNormals(base, 32 * DEG);
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      let edges = null;
      if (md.indices.length / 3 < 250000) edges = new THREE.EdgesGeometry(base, 28);
      base.dispose();
      g = { geo, edges };
      this.geoCache.set(md, g);
    }
    return g;
  }

  /** Atualiza a cena para refletir o documento. */
  sync() {
    const seen = new Set();
    const sel = new Set(this.doc.selection);
    for (const part of this.doc.parts) {
      seen.add(part.id);
      let o = this.objects.get(part.id);
      const g = this.geometryFor(part.mesh);
      if (!o) {
        const mat = new THREE.MeshStandardMaterial({
          roughness: 0.62, metalness: 0.04,
          polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
        });
        const mesh = new THREE.Mesh(g.geo, mat);
        mesh.userData.partId = part.id;
        const edges = new THREE.LineSegments(
          g.edges || new THREE.BufferGeometry(),
          new THREE.LineBasicMaterial({ color: 0x1d2433, transparent: true, opacity: 0.22 })
        );
        mesh.add(edges);
        this.partsGroup.add(mesh);
        o = { mesh, edges, md: part.mesh };
        this.objects.set(part.id, o);
      }
      if (o.md !== part.mesh) {
        o.mesh.geometry = g.geo;
        o.edges.geometry = g.edges || new THREE.BufferGeometry();
        o.md = part.mesh;
      }
      o.part = part;
      this.applyTransform(o.mesh, part);
      o.mesh.visible = part.visible;
      const selected = sel.has(part.id);
      o.mesh.material.color.set(part.color);
      o.mesh.material.emissive.copy(selected ? ACCENT : new THREE.Color(0x000000));
      o.mesh.material.emissiveIntensity = selected ? 0.06 : 0;
      o.edges.material.color.set(selected ? ACCENT : 0x1d2433);
      o.edges.material.opacity = selected ? 0.95 : 0.22;
    }
    for (const [id, o] of this.objects) {
      if (!seen.has(id)) {
        this.partsGroup.remove(o.mesh);
        o.mesh.material.dispose();
        o.edges.material.dispose();
        this.objects.delete(id);
      }
    }
    this.cleanupGeometry();
    this.attachGizmo();
    this.render();
  }

  cleanupGeometry() {
    const live = this.doc.liveMeshes();
    for (const [md, g] of this.geoCache) {
      if (!live.has(md)) {
        g.geo.dispose();
        g.edges?.dispose();
        this.geoCache.delete(md);
      }
    }
  }

  applyTransform(obj, part) {
    obj.position.set(...part.position);
    obj.rotation.set(part.rotation[0] * DEG, part.rotation[1] * DEG, part.rotation[2] * DEG, 'XYZ');
    obj.scale.set(...part.scale);
    obj.updateMatrixWorld(true);
  }

  /** Atualiza só as posições (rápido, sem recriar nada). */
  syncTransforms() {
    for (const part of this.doc.parts) {
      const o = this.objects.get(part.id);
      if (o) this.applyTransform(o.mesh, part);
    }
    if (this.doc.selection.length > 1) this.placePivot();
    this.render();
  }

  // --- setas de mover / girar / escala ---------------------------------------
  setMode(mode) {
    this.mode = mode;
    this.attachGizmo();
  }

  setSnap(on) {
    this.snap = on;
    this.gizmo.setTranslationSnap(on ? 1 : null);
    this.gizmo.setRotationSnap(on ? 15 * DEG : null);
  }

  placePivot() {
    const parts = this.doc.selected();
    if (!parts.length) return;
    const b = unionBounds(parts.map(worldBounds));
    this.pivot.position.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    this.pivot.rotation.set(0, 0, 0);
    this.pivot.scale.set(1, 1, 1);
    this.pivot.updateMatrixWorld(true);
  }

  attachGizmo() {
    const parts = this.doc.selected().filter((p) => p.visible);
    if (this.locked || !parts.length) {
      this.gizmo.detach();
      this.render();
      return;
    }
    if (parts.length === 1) {
      const o = this.objects.get(parts[0].id);
      this.gizmo.setMode(this.mode);
      this.gizmo.setSpace(this.mode === 'scale' ? 'local' : 'world');
      if (this.gizmo.object !== o.mesh) this.gizmo.attach(o.mesh);
    } else {
      this.placePivot();
      this.gizmo.setMode(this.mode === 'scale' ? 'translate' : this.mode);
      this.gizmo.setSpace('world');
      if (this.gizmo.object !== this.pivot) this.gizmo.attach(this.pivot);
    }
    this.render();
  }

  onGizmoStart() {
    this.dispatchEvent(new Event('gizmostart'));
    if (this.gizmo.object === this.pivot) {
      this.pivot.updateMatrixWorld(true);
      const inv = this.pivot.matrixWorld.clone().invert();
      this.groupDrag = this.doc.selected().map((p) => {
        const o = this.objects.get(p.id);
        o.mesh.updateMatrixWorld(true);
        return { part: p, mesh: o.mesh, rel: inv.clone().multiply(o.mesh.matrixWorld) };
      });
    }
  }

  onGizmoChange() {
    const obj = this.gizmo.object;
    if (!obj) return;
    if (obj === this.pivot) {
      this.pivot.updateMatrixWorld(true);
      const m = new THREE.Matrix4();
      const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
      const eul = new THREE.Euler();
      for (const g of this.groupDrag || []) {
        m.multiplyMatrices(this.pivot.matrixWorld, g.rel);
        m.decompose(pos, quat, scl);
        eul.setFromQuaternion(quat, 'XYZ');
        g.part.position = [pos.x, pos.y, pos.z];
        g.part.rotation = [eul.x / DEG, eul.y / DEG, eul.z / DEG].map(cleanAngle);
        this.applyTransform(g.mesh, g.part);
      }
    } else {
      const part = this.doc.get(obj.userData.partId);
      if (!part) return;
      part.position = [obj.position.x, obj.position.y, obj.position.z];
      part.rotation = [obj.rotation.x / DEG, obj.rotation.y / DEG, obj.rotation.z / DEG].map(cleanAngle);
      part.scale = [obj.scale.x, obj.scale.y, obj.scale.z];
    }
    this.dispatchEvent(new Event('gizmochange'));
  }

  onGizmoEnd() {
    this.groupDrag = null;
    this.dispatchEvent(new Event('gizmoend'));
  }

  // --- clique para selecionar -----------------------------------------------
  setupPointer() {
    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY, button: e.button, onGizmo: this.gizmo.axis !== null && !!this.gizmo.object };
    });
    el.addEventListener('pointerup', (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const d = down;
      down = null;
      if (d.button !== 0 || moved > 4 || d.onGizmo || this.gizmo.dragging) return;
      if (this.locked) return;
      const id = this.pick(e);
      const multi = e.shiftKey || e.ctrlKey || e.metaKey;
      let sel = [...this.doc.selection];
      if (!id) {
        if (!multi) sel = [];
      } else if (multi) {
        sel = sel.includes(id) ? sel.filter((s) => s !== id) : [...sel, id];
      } else {
        sel = [id];
      }
      this.doc.setSelection(sel);
    });
    el.addEventListener('dblclick', (e) => {
      if (this.locked) return;
      const id = this.pick(e);
      if (!id) return;
      const part = this.doc.get(id);
      // Peça desenhada: dois cliques abrem o desenho para editar
      if (part?.kind === 'sketch') this.dispatchEvent(new CustomEvent('editpart', { detail: { id } }));
      else this.frame([part]);
    });
  }

  pick(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const meshes = [...this.objects.values()].filter((o) => o.mesh.visible).map((o) => o.mesh);
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    return hit ? hit.object.userData.partId : null;
  }

  // --- câmera ---------------------------------------------------------------
  frame(parts) {
    const list = (parts || this.doc.parts).filter((p) => p && p.visible);
    let b;
    if (list.length) b = unionBounds(list.map(worldBounds));
    else b = { min: [-this.bed.w / 2, -this.bed.d / 2, 0], max: [this.bed.w / 2, this.bed.d / 2, 10] };
    const center = new THREE.Vector3((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    const radius = Math.max(15, 0.5 * Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]));
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    const vHalf = (this.camera.fov * DEG) / 2;
    const halfFov = Math.min(vHalf, Math.atan(Math.tan(vHalf) * this.camera.aspect));
    const dist = (radius / Math.sin(halfFov)) * 1.2;
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir, dist);
    this.controls.update();
    this.render();
  }

  view(name) {
    const t = this.controls.target.clone();
    const dist = this.camera.position.distanceTo(t);
    const dirs = {
      iso: new THREE.Vector3(0.5, -0.75, 0.6),
      top: new THREE.Vector3(0, -0.0001, 1),
      front: new THREE.Vector3(0, -1, 0.0001),
      right: new THREE.Vector3(1, 0, 0.0001),
      bottom: new THREE.Vector3(0, 0.0001, -1),
    };
    const d = (dirs[name] || dirs.iso).normalize();
    this.camera.position.copy(t).addScaledVector(d, dist);
    this.controls.update();
    this.render();
  }

  // --- pré-visualização de "Unir peças" -----------------------------------------
  showPreview(results, hideIds) {
    this.clearPreview(false);
    const hide = new Set(hideIds);
    for (const [id, o] of this.objects) o.mesh.visible = !hide.has(id) && o.part.visible;
    for (const r of results) {
      if (r.keep) {
        const o = this.objects.get(r.part.id);
        if (o) o.mesh.visible = true;
        continue;
      }
      const base = new THREE.BufferGeometry();
      base.setAttribute('position', new THREE.BufferAttribute(r.mesh.positions, 3));
      base.setIndex(new THREE.BufferAttribute(r.mesh.indices, 1));
      const geo = toCreasedNormals(base, 32 * DEG);
      const edges = new THREE.EdgesGeometry(base, 28);
      base.dispose();
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({
          color: r.color, roughness: 0.62, metalness: 0.04,
          polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
        })
      );
      mesh.add(new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0x1d2433, transparent: true, opacity: 0.3 })));
      this.previewGroup.add(mesh);
    }
    this.render();
  }

  clearPreview(restore = true) {
    for (const m of [...this.previewGroup.children]) {
      m.geometry.dispose();
      m.material.dispose();
      for (const c of m.children) {
        c.geometry.dispose();
        c.material.dispose();
      }
      this.previewGroup.remove(m);
    }
    if (restore) {
      for (const o of this.objects.values()) o.mesh.visible = o.part.visible;
    }
    this.render();
  }

  setLocked(on) {
    this.locked = on;
    this.attachGizmo();
  }

  screenshot() {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }
}

function cleanAngle(a) {
  let v = Math.round(a * 1000) / 1000;
  if (Object.is(v, -0)) v = 0;
  return v;
}
