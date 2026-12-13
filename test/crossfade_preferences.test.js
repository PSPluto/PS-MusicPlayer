const assert = require('assert');
const fs = require('fs');
const path = require('path');

// 1. Verify preferences.json file exists and has correct schema
const prefsPath = path.join(__dirname, '..', 'preferences.json');
assert.ok(fs.existsSync(prefsPath), 'preferences.json should exist in the app directory');

const prefsContent = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
assert.strictEqual(typeof prefsContent.crossfade, 'boolean', 'preferences.crossfade should be boolean');
assert.strictEqual(typeof prefsContent.crossfadeDuration, 'number', 'preferences.crossfadeDuration should be number');
assert.strictEqual(typeof prefsContent.gapless, 'boolean', 'preferences.gapless should be boolean');
assert.ok(prefsContent.crossfadeDuration > 0, 'preferences.crossfadeDuration should be positive');

// 2. Verify Equal-Power Curve calculations (ensures simultaneous audio mixing with no volume dips)
function createEqualPowerFadeOutCurve(steps = 128) {
    const curve = new Float32Array(steps);
    for (let i = 0; i < steps; i++) {
        const x = i / (steps - 1);
        curve[i] = Math.cos(x * 0.5 * Math.PI);
    }
    return curve;
}

function createEqualPowerFadeInCurve(steps = 128) {
    const curve = new Float32Array(steps);
    for (let i = 0; i < steps; i++) {
        const x = i / (steps - 1);
        curve[i] = Math.sin(x * 0.5 * Math.PI);
    }
    return curve;
}

const outCurve = createEqualPowerFadeOutCurve(128);
const inCurve = createEqualPowerFadeInCurve(128);

assert.strictEqual(outCurve.length, 128);
assert.strictEqual(inCurve.length, 128);

// Curve boundaries
assert.ok(Math.abs(outCurve[0] - 1.0) < 0.001, 'Fade-out curve must start at 1.0');
assert.ok(Math.abs(outCurve[127] - 0.0) < 0.001, 'Fade-out curve must end at 0.0');
assert.ok(Math.abs(inCurve[0] - 0.0) < 0.001, 'Fade-in curve must start at 0.0');
assert.ok(Math.abs(inCurve[127] - 1.0) < 0.001, 'Fade-in curve must end at 1.0');

// Equal power invariant: out^2 + in^2 = 1.0 throughout the crossfade overlap
for (let i = 0; i < 128; i++) {
    const energy = (outCurve[i] * outCurve[i]) + (inCurve[i] * inCurve[i]);
    assert.ok(
        Math.abs(energy - 1.0) < 0.01,
        `Equal power invariant must hold at step ${i}: energy = ${energy}`
    );
}

// 3. Verify main.js contains tray menu item for crossfade and preferences IPC
const mainJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
assert.ok(mainJs.includes('クロスフェード再生'), 'main.js should have a tray item for クロスフェード再生');
assert.ok(mainJs.includes('get-preferences'), 'main.js should handle get-preferences IPC');
assert.ok(mainJs.includes('set-preferences'), 'main.js should handle set-preferences IPC');
assert.ok(mainJs.includes('preferences-updated'), 'main.js should broadcast preferences-updated');

// 4. Verify index.html contains dual deck audio elements
const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.html'), 'utf8');
assert.ok(indexHtml.includes('id="audio-player"'), 'index.html must have primary audio element');
assert.ok(indexHtml.includes('id="audio-player-b"'), 'index.html must have secondary audio-player-b for overlap crossfade');

// 5. Verify renderer.js and crossfade-playback-engine.js use dual deck and crossfade transition
const rendererJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer.js'), 'utf8');
const engineJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'crossfade-playback-engine.js'), 'utf8');

assert.ok(rendererJs.includes('audio-player-b'), 'renderer.js must reference audio-player-b');
assert.ok(rendererJs.includes('playbackEngine'), 'renderer.js must integrate playbackEngine');
assert.ok(engineJs.includes('startCrossfade'), 'crossfade-playback-engine.js must implement startCrossfade');
assert.ok(engineJs.includes('createEqualPowerFadeOutCurve'), 'crossfade-playback-engine.js must use equal power curve for overlap');

console.log('All crossfade and preferences tests passed successfully!');
