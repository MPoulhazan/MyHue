import test from 'node:test';
import assert from 'node:assert/strict';
import { firstPlayable, isPlayable } from './ytdlp.js';

test('isPlayable : seul un refus net condamne le lien', async () => {
    const answer = (status) => async () => ({ status });
    assert.equal(await isPlayable('u', answer(206)), true);
    assert.equal(await isPlayable('u', answer(416)), true); // titre plus court que la sonde
    assert.equal(await isPlayable('u', answer(403)), false);
    assert.equal(await isPlayable('u', async () => { throw new Error('network'); }), true);
});

test('firstPlayable : redemande un lien refusé, puis change d’appli, puis abandonne', async () => {
    const asked = [];
    const extract = async (client) => { asked.push(client); return `url${asked.length}`; };
    assert.equal(await firstPlayable(extract, async (u) => u === 'url3'), 'url3');
    assert.deepEqual(asked, [null, null, 'android_vr']);
    await assert.rejects(firstPlayable(extract, async () => false), /403/);
});
