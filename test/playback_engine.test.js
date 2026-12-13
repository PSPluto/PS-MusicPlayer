const assert = require('assert');
const CrossfadePlaybackEngine = require('../src/crossfade-playback-engine');

class FakeAudioElement {
    constructor() {
        this.src = '';
        this.currentTime = 0;
        this.duration = 180;
        this.paused = true;
        this.volume = 1.0;
        this.events = {};
    }
    play() {
        this.paused = false;
        if (this.onplay) this.onplay();
        return Promise.resolve();
    }
    pause() {
        this.paused = true;
        if (this.onpause) this.onpause();
    }
    load() {}
}

class FakeGainNode {
    constructor() {
        this.gain = {
            value: 1.0,
            cancelScheduledValues: () => {},
            setValueAtTime: (v) => { this.gain.value = v; },
            setValueCurveAtTime: () => {},
            linearRampToValueAtTime: (v) => { this.gain.value = v; }
        };
    }
    connect() {}
}

class FakeAudioContext {
    constructor() {
        this.currentTime = 10.0;
        this.state = 'running';
    }
    createGain() {
        return new FakeGainNode();
    }
    createMediaElementSource() {
        return { connect: () => {} };
    }
    resume() {
        return Promise.resolve();
    }
}

// Test 1: Instantiation and Web Audio Graph Setup
const audioA = new FakeAudioElement();
const audioB = new FakeAudioElement();
const audioCtx = new FakeAudioContext();

const engine = new CrossfadePlaybackEngine({ audioA, audioB, audioCtx });

assert.strictEqual(engine.getActiveDeckId(), 'A', 'Initial active deck should be A');
assert.strictEqual(engine.getActiveElement(), audioA, 'Initial active element should be audioA');
assert.strictEqual(engine.getInactiveElement(), audioB, 'Initial inactive element should be audioB');
assert.ok(engine.getMasterInputNode(), 'Master input node must be created');

// Test 2: Proxy behavior
const proxy = engine.createProxy();
proxy.volume = 0.75;
assert.strictEqual(audioA.volume, 0.75, 'Proxy volume should update audioA');
assert.strictEqual(audioB.volume, 0.75, 'Proxy volume should update audioB');

proxy.currentTime = 42;
assert.strictEqual(audioA.currentTime, 42, 'Proxy currentTime should update active deck audioA');
assert.strictEqual(proxy.duration, 180, 'Proxy duration should reflect active deck');

// Test 3: Track Loading and Reset
engine.loadTrack('song1.mp3', false);
assert.strictEqual(audioA.src, 'song1.mp3', 'loadTrack should set src on active deck');
assert.strictEqual(engine.isCrossfading, false, 'isCrossfading should be false after loadTrack');

// Test 4: Equal Power Curves
const fadeOut = CrossfadePlaybackEngine.createEqualPowerFadeOutCurve(64);
const fadeIn = CrossfadePlaybackEngine.createEqualPowerFadeInCurve(64);
assert.strictEqual(fadeOut.length, 64);
assert.strictEqual(fadeIn.length, 64);
assert.ok(Math.abs(fadeOut[0] - 1.0) < 0.001);
assert.ok(Math.abs(fadeOut[63] - 0.0) < 0.001);
assert.ok(Math.abs(fadeIn[0] - 0.0) < 0.001);
assert.ok(Math.abs(fadeIn[63] - 1.0) < 0.001);

// Test 5: Crossfade Execution (Simultaneous Overlap)
(async () => {
    engine.getTrackUrl = (index) => `song_${index}.mp3`;
    let crossfadeNotifiedIndex = -1;
    engine.onCrossfadeStart = (idx, deckId) => {
        crossfadeNotifiedIndex = idx;
    };

    // Start crossfade to next track (index 2) with 2 seconds duration
    await engine.startCrossfade(2, 2.0);

    assert.strictEqual(engine.isCrossfading, true, 'isCrossfading should be true during transition');
    assert.strictEqual(engine.getActiveDeckId(), 'A', 'Active deck should remain A during crossfade');
    assert.strictEqual(audioB.src, 'song_2.mp3', 'AudioB should be loaded with next track');
    assert.strictEqual(audioB.paused, false, 'AudioB should be playing simultaneously with AudioA');
    assert.strictEqual(crossfadeNotifiedIndex, 2, 'onCrossfadeStart callback should receive next index');

    // Test 6: Cancel Crossfade
    engine.cancelCrossfade();
    assert.strictEqual(engine.isCrossfading, false, 'cancelCrossfade should reset isCrossfading');
    assert.strictEqual(audioB.paused, true, 'Inactive deck should be paused after cancel');

    // Test 7: Preferences Management
    engine.setPreferences({ crossfade: false, gapless: false });
    assert.strictEqual(engine.getPreferences().crossfade, false);
    assert.strictEqual(engine.getPreferences().gapless, false);

    // Test 8: Preload Track
    let preloadNotifiedIndex = -1;
    engine.onPreloadTrack = (idx) => { preloadNotifiedIndex = idx; };
    const preloadResult = engine.preloadTrack(3);
    assert.strictEqual(preloadResult, true, 'preloadTrack should return true');
    assert.strictEqual(engine.nextTrackPreloadedIndex, 3, 'Preloaded index should be 3');
    assert.strictEqual(preloadNotifiedIndex, 3, 'onPreloadTrack should be triggered');
    assert.strictEqual(audioB.src, 'song_3.mp3', 'Inactive deck B should load preloaded track');

    // Test 9: Gapless Deck Switch
    let gaplessNotifiedIndex = -1;
    engine.onGaplessSwitch = (idx, deckId) => { gaplessNotifiedIndex = idx; };
    await engine.switchTrackGapless(3);
    assert.strictEqual(engine.getActiveDeckId(), 'B', 'Active deck should switch to B gaplessly');
    assert.strictEqual(gaplessNotifiedIndex, 3, 'onGaplessSwitch should receive next index');
    assert.strictEqual(audioB.paused, false, 'AudioB should now be playing');

    // Test 10: Seeking should not trigger an automatic transition
    engine.cancelCrossfade();
    engine.setPreferences({ crossfade: true, gapless: true, crossfadeDuration: 3.0 });
    engine.getNextTrackIndex = () => 4;
    engine.getTrackUrl = (idx) => `song_${idx}.mp3`;
    engine.shouldPreventTransition = () => true;
    engine.nextTrackPreloadedIndex = -1;
    audioB.duration = 100;
    audioB.currentTime = 99;

    engine._checkPlaybackTransition(audioB);
    assert.strictEqual(engine.isCrossfading, false, 'Seeking near the end should not start a crossfade');
    assert.strictEqual(engine.getActiveDeckId(), 'B', 'Seeking should keep the active deck unchanged');
    assert.strictEqual(engine.nextTrackPreloadedIndex, -1, 'Seeking should not preload the next track');

    // Test 11: Trailing Silence Trimming with Crossfade Enabled Concurrently
    engine.shouldPreventTransition = null;
    let trailingSilenceDetected = false;
    engine.onTrailingSilenceDetected = (idx, left) => {
        trailingSilenceDetected = true;
    };
    engine.getNextTrackIndex = () => 4;
    engine.getTrackUrl = (idx) => `song_${idx}.mp3`;
    // Mock getDeckRMS to simulate trailing digital silence (RMS < 0.005)
    engine.getDeckRMS = () => 0.0001;

    audioB.duration = 100;
    audioB.currentTime = 96; // 4s left (> 3s, so normal crossfade won't trigger immediately)

    // First time update -> silenceCounter = 1
    engine._checkPlaybackTransition(audioB);
    assert.strictEqual(engine.isCrossfading, false);
    assert.strictEqual(engine.silenceCounter, 1);

    // Second time update -> silenceCounter reaches 2, still below the 3-update threshold.
    engine._checkPlaybackTransition(audioB);
    assert.strictEqual(engine.isCrossfading, false);

    // Third time update -> trailing silence trim triggers an instant crossfade.
    engine._checkPlaybackTransition(audioB);
    assert.strictEqual(trailingSilenceDetected, true, 'onTrailingSilenceDetected should be triggered');
    assert.strictEqual(engine.isCrossfading, true, 'Crossfade should start immediately on silence detection');
    assert.strictEqual(engine.getActiveDeckId(), 'B', 'Active deck should remain B during crossfade');

    // Test 12: The active deck changes only after the fade completes.
    engine.cancelCrossfade();
    let completedCrossfadeIndex = -1;
    let activeDeckPauseCount = 0;
    engine.onCrossfadeComplete = (idx) => {
        completedCrossfadeIndex = idx;
    };
    engine.onPause = () => {
        activeDeckPauseCount++;
    };
    await engine.startCrossfade(5, 0.5);
    assert.strictEqual(engine.getActiveDeckId(), 'B', 'Active deck should remain outgoing during the fade');
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.strictEqual(engine.isCrossfading, false, 'Crossfade should be complete after the fade duration');
    assert.strictEqual(engine.getActiveDeckId(), 'A', 'Active deck should switch after the fade completes');
    assert.strictEqual(completedCrossfadeIndex, 5, 'Completion callback should receive the next track index');
    assert.strictEqual(activeDeckPauseCount, 0, 'Pausing the outgoing deck should not pause the active playback UI');

    console.log('All CrossfadePlaybackEngine unit tests passed successfully!');
})().catch(err => {
    console.error(err);
    process.exit(1);
});
