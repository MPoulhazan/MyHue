// Zoom numérique du direct : la vue est un décalage (x, y) en px puis un agrandissement z,
// appliqués à l'image (transform-origin 0 0) dans un cadre de w × h px.

export interface ZoomView { z: number; x: number; y: number }

export const MAX_ZOOM = 4;
export const DOUBLE_TAP_ZOOM = 2.5;
export const NO_ZOOM: ZoomView = { z: 1, x: 0, y: 0 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Garde l'agrandissement entre 1 et MAX_ZOOM, et l'image collée aux bords du cadre (pas de vide). */
export function clampView(v: ZoomView, w: number, h: number): ZoomView {
    const z = clamp(v.z, 1, MAX_ZOOM);
    return { z, x: clamp(v.x, w - w * z, 0), y: clamp(v.y, h - h * z, 0) };
}

/** Agrandit à z en gardant immobile le point (px, py) du cadre (molette, double toucher). */
export function zoomAt(v: ZoomView, px: number, py: number, z: number, w: number, h: number): ZoomView {
    const zz = clamp(z, 1, MAX_ZOOM);
    return clampView({ z: zz, x: px - ((px - v.x) / v.z) * zz, y: py - ((py - v.y) / v.z) * zz }, w, h);
}

/**
 * Pincement : partant de la vue v0 avec les doigts centrés en m0, écartés de d0, les doigts sont
 * maintenant centrés en m1 et écartés de d1. Le point de l'image sous m0 suit les doigts.
 */
export function pinchView(v0: ZoomView, m0: { x: number; y: number }, d0: number, m1: { x: number; y: number }, d1: number, w: number, h: number): ZoomView {
    const z = clamp(v0.z * (d1 / Math.max(d0, 1)), 1, MAX_ZOOM);
    return clampView({ z, x: m1.x - ((m0.x - v0.x) / v0.z) * z, y: m1.y - ((m0.y - v0.y) / v0.z) * z }, w, h);
}

/** Glisser un doigt sur l'image agrandie. */
export const panView = (v0: ZoomView, dx: number, dy: number, w: number, h: number): ZoomView =>
    clampView({ z: v0.z, x: v0.x + dx, y: v0.y + dy }, w, h);

/** « 2,5× » */
export const zoomLabel = (z: number) => `${(Math.round(z * 10) / 10).toString().replace('.', ',')}×`;
