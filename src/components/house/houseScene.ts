/**
 * Scène three.js de la maquette « maison de poupée » : murs coupés à mi-hauteur pour voir
 * dedans, meubles en volumes simples, lampes Hue qui brillent de leur vraie couleur.
 * Rendu à la demande (la tablette murale reste souvent sur cet écran).
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Floor, Layout, LampSpot, Seg } from './houseTypes';

export interface SceneLamp {
    id: string;
    name: string;
    color: string; // #rrggbb
    level: number; // 0-100
    reachable: boolean;
}

const WALL_H = 1.25;
const WALL_T = 0.1;
const FLOOR_GAP = 3; // écart entre les niveaux posés côte à côte en vue « Tout »

const PALETTE = {
    wall: 0xe8e2d6,
    wallTop: 0xfaf6ee,
    wood: 0x8a5d3b,
    tile: 0x8f8d86,
    deck: 0x4d4036,
    fabric: 0xcdc6b8,
    furnWood: 0x9b6b43,
    appliance: 0x8d9096,
    closet: 0xd8d0c2,
    bed: 0xb4825a,
    glass: 0x6fa8ff,
    door: 0x7dbb53,
    step: 0xb98d5e,
    sensor: 0xffffff,
};

const mat = (color: number, extra: Partial<THREE.MeshLambertMaterialParameters> = {}) =>
    new THREE.MeshLambertMaterial({ color, ...extra });

/** Halo doux (dégradé radial) pour les lampes allumées */
function haloTexture(): THREE.Texture {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
}

interface LampObj {
    group: THREE.Group;
    bulb: THREE.Mesh;
    halo: THREE.Sprite;
    light: THREE.PointLight;
    stem: THREE.Line;
    label: CSS2DObject;
    floor: string;
}

export class HouseScene {
    private renderer: THREE.WebGLRenderer;
    private labels: CSS2DRenderer;
    private scene = new THREE.Scene();
    private camera: THREE.PerspectiveCamera;
    private controls: OrbitControls;
    private floors = new Map<string, { group: THREE.Group; ground: THREE.Mesh; base: number; floor: Floor }>();
    private lamps = new Map<string, LampObj>();
    private halo = haloTexture();
    private raycaster = new THREE.Raycaster();
    private frames = 0;
    private raf = 0;
    private resizeObs: ResizeObserver;
    private down: { x: number; y: number; t: number } | null = null;
    private view: string = 'all';
    private editing = false;
    private selected: string | null = null;

    /** Appelé quand on touche une lampe (hors édition) */
    onLampTap: (id: string) => void = () => {};
    /** Appelé en édition quand on touche le sol d'un niveau */
    onFloorTap: (floor: string, x: number, z: number) => void = () => {};
    /** En édition : une ampoule touchée devient la lampe choisie */
    onLampPick: (id: string) => void = () => {};
    /** En édition : une ampoule glissée ailleurs sur son niveau */
    onLampMove: (id: string, floor: string, x: number, z: number) => void = () => {};
    private drag: { id: string; floor: string; moved: boolean; x?: number; z?: number } | null = null;

    private host: HTMLElement;

    constructor(host: HTMLElement) {
        this.host = host;
        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.1;
        host.appendChild(this.renderer.domElement);

        this.labels = new CSS2DRenderer();
        this.labels.domElement.className = 'house-labels';
        host.appendChild(this.labels.domElement);

        this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
        this.camera.position.set(5, 13, 15);
        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.08;
        this.controls.maxPolarAngle = 1.32;
        this.controls.minDistance = 4;
        this.controls.maxDistance = 30;
        this.controls.addEventListener('change', () => this.requestRender());

        // Lumière de nuit : assez pour lire la maison, assez sombre pour que les lampes comptent
        this.scene.add(new THREE.HemisphereLight(0xdfe6ff, 0x2a2118, 0.9));
        const moon = new THREE.DirectionalLight(0xc9d6ff, 0.55);
        moon.position.set(-6, 12, 8);
        this.scene.add(moon);

        const el = this.renderer.domElement;
        // capture : on passe avant OrbitControls pour pouvoir suspendre la rotation quand on attrape une lampe
        el.addEventListener('pointerdown', (e) => {
            this.down = { x: e.clientX, y: e.clientY, t: performance.now() };
            this.grab(e);
        }, { capture: true });
        el.addEventListener('pointermove', (e) => this.move(e));
        el.addEventListener('pointerup', (e) => this.tap(e));
        el.addEventListener('pointercancel', () => {
            this.drag = null;
            this.controls.enabled = true;
        });

        this.resizeObs = new ResizeObserver(() => this.resize());
        this.resizeObs.observe(host);
        this.resize();
    }

    dispose() {
        cancelAnimationFrame(this.raf);
        this.resizeObs.disconnect();
        this.controls.dispose();
        this.renderer.dispose();
        this.scene.traverse((o) => {
            const m = o as THREE.Mesh;
            m.geometry?.dispose?.();
        });
        this.host.innerHTML = '';
    }

    // --- Construction du plan ---

    setLayout(layout: Layout) {
        for (const { group } of this.floors.values()) this.scene.remove(group);
        this.floors.clear();
        // Vue « Tout » : chaque niveau suivant se pose à gauche du précédent (vus du dessus, empilés ils se cachent)
        let left = Infinity;
        layout.floors.forEach((f, i) => {
            const group = new THREE.Group();
            group.name = f.id;
            const ground = this.buildFloor(f, group);
            this.scene.add(group);
            const box = new THREE.Box3().setFromObject(group);
            const base = i === 0 ? 0 : left - FLOOR_GAP - box.max.x;
            left = Math.min(left, box.min.x + base);
            this.floors.set(f.id, { group, ground, base, floor: f });
        });
        this.setView(this.view, false);
    }

    private wall(group: THREE.Group, [x1, z1, x2, z2]: Seg, h: number, color = PALETTE.wall, t = WALL_T) {
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.01) return;
        const m = new THREE.Mesh(new THREE.BoxGeometry(len + t, h, t), mat(color));
        m.position.set((x1 + x2) / 2, h / 2, (z1 + z2) / 2);
        m.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
        group.add(m);
        // arête claire sur le dessus : la coupe de la maison de poupée
        const cap = new THREE.Mesh(new THREE.BoxGeometry(len + t, 0.02, t + 0.01), mat(PALETTE.wallTop));
        cap.position.set(m.position.x, h + 0.01, m.position.z);
        cap.rotation.y = m.rotation.y;
        group.add(cap);
    }

    private box(group: THREE.Group, [x1, z1, x2, z2]: [number, number, number, number], y0: number, h: number, material: THREE.Material) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(x2 - x1), h, Math.abs(z2 - z1)), material);
        m.position.set((x1 + x2) / 2, y0 + h / 2, (z1 + z2) / 2);
        group.add(m);
        return m;
    }

    private label(group: THREE.Group, text: string, x: number, y: number, z: number, cls: string) {
        const div = document.createElement('div');
        div.className = cls;
        div.textContent = text;
        const o = new CSS2DObject(div);
        o.position.set(x, y, z);
        group.add(o);
        return o;
    }

    private buildFloor(f: Floor, group: THREE.Group): THREE.Mesh {
        const groundMat = mat(f.ground === 'tile' ? PALETTE.tile : PALETTE.wood);
        const hole = (f.stairs || []).find((s) => s.down)?.rect;
        let ground: THREE.Mesh;
        if (!hole) ground = this.box(group, f.rect, -0.08, 0.08, groundMat);
        else {
            const [x1, z1, x2, z2] = f.rect;
            const [h1, k1, h2, k2] = hole;
            const parts: [number, number, number, number][] = [[x1, z1, h1, z2], [h2, z1, x2, z2], [h1, z1, h2, k1], [h1, k2, h2, z2]];
            const pieces = parts.filter(([a, b, c, d]) => c - a > 0.01 && d - b > 0.01).map((r) => this.box(group, r, -0.08, 0.08, groundMat));
            ground = pieces[0];
            this.box(group, hole, -1.9, 0.05, mat(0x2a2620)); // fond de la cage d'escalier
        }
        ground.userData.floor = f.id;
        // plancher sous les dehors (terrasse, balcon), un peu plus bas
        for (const o of f.outside || []) {
            this.box(group, o.rect, -0.16, 0.08, mat(PALETTE.deck));
            const [a, b, c, d] = o.rect;
            const rails: Seg[] = [[a, b, c, b], [c, b, c, d], [c, d, a, d], [a, d, a, b]];
            for (const r of rails) this.wall(group, r, 0.45, PALETTE.deck, 0.04);
            this.label(group, o.name, (a + c) / 2, 0.1, (b + d) / 2, 'house-room outside');
        }
        for (const w of f.walls) this.wall(group, w, WALL_H);
        for (const r of f.rails || []) this.wall(group, r, 0.9, PALETTE.furnWood, 0.05);
        // fenêtres : vitre bleutée dans le haut du mur coupé
        const glass = mat(PALETTE.glass, { transparent: true, opacity: 0.55, emissive: PALETTE.glass, emissiveIntensity: 0.25 });
        for (const [a, b, c, d] of f.windows || []) {
            const len = Math.hypot(c - a, d - b);
            const m = new THREE.Mesh(new THREE.BoxGeometry(len, 0.55, WALL_T + 0.05), glass);
            m.position.set((a + c) / 2, WALL_H - 0.3, (b + d) / 2);
            m.rotation.y = -Math.atan2(d - b, c - a);
            group.add(m);
        }
        // portes : seuil vert dans l'ouverture
        for (const [a, b, c, d] of f.doors || []) {
            const len = Math.hypot(c - a, d - b);
            const m = new THREE.Mesh(new THREE.BoxGeometry(len, 0.03, WALL_T + 0.1), mat(PALETTE.door, { emissive: PALETTE.door, emissiveIntensity: 0.3 }));
            m.position.set((a + c) / 2, 0.015, (b + d) / 2);
            m.rotation.y = -Math.atan2(d - b, c - a);
            group.add(m);
        }
        const kinds: Record<string, number> = { fabric: PALETTE.fabric, wood: PALETTE.furnWood, appliance: PALETTE.appliance, closet: PALETTE.closet, bed: PALETTE.bed };
        for (const fu of f.furniture || []) {
            this.box(group, fu.rect, 0, fu.h, mat(kinds[fu.kind || 'wood'] ?? PALETTE.furnWood));
            if (fu.kind === 'bed') {
                const [a, b, c, d] = fu.rect;
                const pad = 0.08;
                this.box(group, [a + pad, b + pad, c - pad, d - pad], fu.h, 0.08, mat(0xefe9df));
            }
        }
        for (const s of f.stairs || []) {
            const [a, b, c, d] = s.rect;
            const n = 9;
            const along = s.axis === 'x' ? c - a : d - b;
            for (let i = 0; i < n; i++) {
                const k = s.up > 0 ? i : n - 1 - i; // 0 = marche la plus basse
                // escalier qui monte : marches posées sur le sol ; qui descend : creusé sous le plancher
                const top = s.down ? -((n - 1 - k) / n) * 1.8 : ((k + 1) / n) * 0.9;
                const y0 = s.down ? -1.9 : 0;
                const h = top - y0;
                const r: [number, number, number, number] = s.axis === 'x'
                    ? [a + (along * i) / n, b, a + (along * (i + 1)) / n, d]
                    : [a, b + (along * i) / n, c, b + (along * (i + 1)) / n];
                this.box(group, r, y0, h, mat(PALETTE.step));
            }
        }
        group.userData.rooms = (f.rooms || []).map((r) => this.label(group, r.name, r.x, 0.05, r.z, 'house-room'));
        const [ra, rb, rc] = f.rect;
        group.userData.title = this.label(group, f.name, (ra + rc) / 2, WALL_H + 0.6, rb, 'house-floor');
        for (const s of f.sensors || []) {
            const m = new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), mat(PALETTE.sensor, { emissive: 0xffffff, emissiveIntensity: 0.4 }));
            m.position.set(s.x, s.h, s.z);
            group.add(m);
            this.label(group, s.name, s.x, s.h + 0.25, s.z, 'house-sensor');
        }
        return ground;
    }

    // --- Lampes ---

    setLamps(spots: Record<string, LampSpot>, lamps: SceneLamp[]) {
        const byId = new Map(lamps.map((l) => [l.id, l]));
        for (const [id, obj] of this.lamps) {
            const spot = spots[id];
            if (!spot || spot.floor !== obj.floor || !byId.has(id)) {
                obj.group.parent?.remove(obj.group);
                this.lamps.delete(id);
            }
        }
        for (const [id, spot] of Object.entries(spots)) {
            const l = byId.get(id);
            const floor = this.floors.get(spot.floor);
            if (!l || !floor) continue;
            let obj = this.lamps.get(id);
            if (!obj) {
                obj = this.makeLamp(l);
                obj.floor = spot.floor;
                floor.group.add(obj.group);
                this.lamps.set(id, obj);
            }
            obj.group.position.set(spot.x, 0, spot.z);
            obj.bulb.position.y = spot.h;
            obj.halo.position.y = spot.h;
            obj.light.position.y = spot.h + 0.15;
            obj.label.position.y = spot.h;
            obj.label.visible = floor.group.visible;
            (obj.stem.geometry as THREE.BufferGeometry).setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, spot.h, 0)]);
            this.paint(obj, l);
        }
        this.refreshLabels();
        this.requestRender();
    }

    private makeLamp(l: SceneLamp): LampObj {
        const group = new THREE.Group();
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 24, 16), new THREE.MeshBasicMaterial({ color: 0x555555 }));
        bulb.userData.lampId = l.id;
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.halo, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
        halo.scale.setScalar(1.2);
        const light = new THREE.PointLight(0xffffff, 0, 5, 1.6);
        const stem = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: 0x9a9c92, dashSize: 0.06, gapSize: 0.05, transparent: true, opacity: 0.6 }));
        const div = document.createElement('div');
        div.className = 'house-lamp';
        const label = new CSS2DObject(div);
        group.add(bulb, halo, light, stem, label);
        return { group, bulb, halo, light, stem, label, floor: '' };
    }

    private paint(obj: LampObj, l: SceneLamp) {
        const on = l.reachable && l.level > 0;
        const color = new THREE.Color(l.color || '#ffd9a0');
        (obj.bulb.material as THREE.MeshBasicMaterial).color.set(on ? color : new THREE.Color(l.reachable ? 0x4a4a46 : 0x5a2a26));
        obj.halo.visible = on;
        (obj.halo.material as THREE.SpriteMaterial).color.copy(color);
        obj.halo.scale.setScalar(0.7 + (l.level / 100) * 1.2);
        obj.light.color.copy(color);
        obj.light.intensity = on ? 0.6 + (l.level / 100) * 3.2 : 0;
        obj.stem.computeLineDistances();
        obj.label.element.textContent = l.name;
        obj.label.element.classList.toggle('on', on);
        obj.label.element.classList.toggle('off', !l.reachable);
    }

    // --- Vues et édition ---

    /** 'all' = les niveaux l'un au-dessus de l'autre, sinon un seul niveau */
    setView(view: string, animate = true) {
        this.view = view;
        for (const [id, f] of this.floors) {
            const solo = view !== 'all';
            f.group.visible = !solo || id === view;
            f.group.position.x = solo ? 0 : f.base;
            // vue « Tout » : les petits niveaux n'affichent que leur nom, sinon les étiquettes se chevauchent
            const first = f.base === 0;
            for (const l of f.group.userData.rooms as CSS2DObject[]) l.visible = solo || first;
            (f.group.userData.title as CSS2DObject).visible = !solo;
            // les étiquettes HTML ne suivent pas la visibilité du groupe parent
            const shown = f.group.visible;
            f.group.traverse((o) => {
                if (!(o instanceof CSS2DObject)) return;
                if (!shown) o.visible = false;
                else if (o.element.classList.contains('house-lamp') || o.element.classList.contains('house-sensor')) o.visible = true;
            });
        }
        this.frame(animate);
    }

    /** Cadre la caméra sur ce qui est visible */
    private frame(animate: boolean) {
        const box = new THREE.Box3();
        for (const f of this.floors.values()) if (f.group.visible) box.expandByObject(f.group);
        if (box.isEmpty()) return;
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const r = Math.max(size.x, size.z, size.y) * 0.95 + 2;
        const target = center.clone();
        target.y = 0;
        const fit = (r * 1.05) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * Math.max(1, 1.5 / this.camera.aspect);
        const pos = target.clone().add(new THREE.Vector3(0.15, 1.0, 0.85).normalize().multiplyScalar(Math.max(6, fit * 0.3)));
        if (!animate) {
            this.controls.target.copy(target);
            this.camera.position.copy(pos);
            this.requestRender();
            return;
        }
        const t0 = performance.now();
        const fromT = this.controls.target.clone();
        const fromP = this.camera.position.clone();
        const step = () => {
            const k = Math.min(1, (performance.now() - t0) / 650);
            const e = 1 - Math.pow(1 - k, 3);
            this.controls.target.lerpVectors(fromT, target, e);
            this.camera.position.lerpVectors(fromP, pos, e);
            this.requestRender();
            if (k < 1) requestAnimationFrame(step);
        };
        step();
    }

    setEditing(on: boolean, selected: string | null) {
        this.editing = on;
        this.selected = selected;
        this.refreshLabels();
        this.requestRender();
    }

    private refreshLabels() {
        for (const [id, obj] of this.lamps) {
            obj.label.element.classList.toggle('show', this.editing);
            obj.label.element.classList.toggle('selected', id === this.selected);
            obj.stem.visible = this.editing || obj.bulb.position.y > 1.4;
        }
    }

    private aim(e: PointerEvent) {
        const rect = this.renderer.domElement.getBoundingClientRect();
        const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
        this.raycaster.setFromCamera(ndc, this.camera);
        return ndc;
    }

    /** Ampoule sous le doigt (le doigt est moins précis qu'une souris : cible élargie) */
    private bulbAt(ndc: THREE.Vector2): string | null {
        const bulbs = [...this.lamps.values()].filter((o) => o.group.parent?.visible).map((o) => o.bulb);
        const hit = this.raycaster.intersectObjects(bulbs, false)[0] || this.nearestBulb(ndc, bulbs);
        return hit ? hit.object.userData.lampId : null;
    }

    /** Point du sol visé, en coordonnées du niveau (le niveau peut être décalé en vue « Tout ») */
    private floorAt(only?: string): { floor: string; x: number; z: number } | null {
        for (const [id, f] of this.floors) {
            if (!f.group.visible || (only && id !== only)) continue;
            const p = new THREE.Vector3();
            if (!this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -f.group.position.y), p)) continue;
            p.sub(f.group.position);
            const inside = (r: number[]) => p.x >= Math.min(r[0], r[2]) && p.x <= Math.max(r[0], r[2]) && p.z >= Math.min(r[1], r[3]) && p.z <= Math.max(r[1], r[3]);
            if (only || inside(f.floor.rect) || (f.floor.outside || []).some((o) => inside(o.rect))) {
                return { floor: id, x: Math.round(p.x * 100) / 100, z: Math.round(p.z * 100) / 100 };
            }
        }
        return null;
    }

    /** En édition : on attrape une ampoule et on la fait glisser (la rotation est suspendue) */
    private grab(e: PointerEvent) {
        if (!this.editing) return;
        const id = this.bulbAt(this.aim(e));
        if (!id) return;
        this.drag = { id, floor: this.lamps.get(id)!.floor, moved: false };
        this.controls.enabled = false;
        this.onLampPick(id);
    }

    private move(e: PointerEvent) {
        const d = this.drag;
        if (!d) return;
        this.aim(e);
        const at = this.floorAt(d.floor);
        const obj = this.lamps.get(d.id);
        if (!at || !obj) return;
        d.moved = true;
        d.x = at.x;
        d.z = at.z;
        obj.group.position.set(at.x, 0, at.z);
        this.requestRender();
    }

    private tap(e: PointerEvent) {
        const d = this.down;
        this.down = null;
        const drag = this.drag;
        if (drag) {
            this.drag = null;
            this.controls.enabled = true;
            if (drag.moved && drag.x != null && drag.z != null) this.onLampMove(drag.id, drag.floor, drag.x, drag.z);
            return;
        }
        if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8 || performance.now() - d.t > 600) return;
        const id = this.bulbAt(this.aim(e));
        if (!this.editing) {
            if (id) this.onLampTap(id);
            return;
        }
        const at = this.floorAt();
        if (at) this.onFloorTap(at.floor, at.x, at.z);
    }

    private nearestBulb(ndc: THREE.Vector2, bulbs: THREE.Mesh[]) {
        const rect = this.renderer.domElement.getBoundingClientRect();
        let best: { object: THREE.Object3D; d: number } | null = null;
        for (const b of bulbs) {
            const p = b.getWorldPosition(new THREE.Vector3()).project(this.camera);
            const d = Math.hypot(((p.x - ndc.x) * rect.width) / 2, ((p.y - ndc.y) * rect.height) / 2);
            if (d < 28 && (!best || d < best.d)) best = { object: b, d };
        }
        return best;
    }

    // --- Rendu ---

    private resize() {
        const w = this.host.clientWidth || 1;
        const h = this.host.clientHeight || 1;
        this.renderer.setSize(w, h);
        this.labels.setSize(w, h);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.requestRender();
    }

    requestRender() {
        this.frames = 40; // quelques images de plus pour l'amorti de la rotation
        if (!this.raf) this.raf = requestAnimationFrame(this.loop);
    }

    private loop = () => {
        this.raf = 0;
        this.controls.update();
        this.renderer.render(this.scene, this.camera);
        this.labels.render(this.scene, this.camera);
        if (--this.frames > 0) this.raf = requestAnimationFrame(this.loop);
    };
}
