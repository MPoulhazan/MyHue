import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampView, zoomAt, pinchView, panView, zoomLabel, MAX_ZOOM } from '../src/components/camera/cameraZoom.ts';

const W = 800, H = 450;

test('clampView keeps the image covering the frame', () => {
    assert.deepEqual(clampView({ z: 0.5, x: 30, y: -10 }, W, H), { z: 1, x: 0, y: 0 });
    assert.deepEqual(clampView({ z: 2, x: -2000, y: 50 }, W, H), { z: 2, x: -800, y: 0 });
    assert.equal(clampView({ z: 9, x: 0, y: 0 }, W, H).z, MAX_ZOOM);
});

test('zoomAt keeps the touched point still', () => {
    const v = zoomAt({ z: 1, x: 0, y: 0 }, 400, 225, 2, W, H);
    assert.deepEqual(v, { z: 2, x: -400, y: -225 });
    // the content point under (400, 225) is still (400 - x) / z = 400
    assert.equal((400 - v.x) / v.z, 400);
    // zooming at a corner stays inside the frame
    assert.deepEqual(zoomAt({ z: 1, x: 0, y: 0 }, 0, 0, 3, W, H), { z: 3, x: 0, y: 0 });
});

test('pinchView scales with finger spread and follows the midpoint', () => {
    const v = pinchView({ z: 1, x: 0, y: 0 }, { x: 400, y: 225 }, 100, { x: 400, y: 225 }, 200, W, H);
    assert.deepEqual(v, { z: 2, x: -400, y: -225 });
    const moved = pinchView({ z: 2, x: -400, y: -225 }, { x: 400, y: 225 }, 100, { x: 450, y: 225 }, 100, W, H);
    assert.deepEqual(moved, { z: 2, x: -350, y: -225 });
});

test('panView is clamped and does nothing at 1x', () => {
    assert.deepEqual(panView({ z: 1, x: 0, y: 0 }, 50, 50, W, H), { z: 1, x: 0, y: 0 });
    assert.deepEqual(panView({ z: 2, x: -400, y: -225 }, 1000, -1000, W, H), { z: 2, x: 0, y: -450 });
});

test('zoomLabel', () => {
    assert.equal(zoomLabel(2.5), '2,5×');
    assert.equal(zoomLabel(2), '2×');
    assert.equal(zoomLabel(1.2345), '1,2×');
});
