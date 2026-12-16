const assert = require('assert');
const { AudioEffectsManager, AUDIO_EFFECT_PRESETS } = require('../src/audio-effects');

function createParam(value = 0) {
    return {
        value,
        setTargetAtTime(nextValue) {
            this.value = nextValue;
        }
    };
}

function createNode() {
    return {
        connections: [],
        connect(node, output, input) {
            this.connections.push({ node, output, input });
        }
    };
}

function createAudioContext() {
    const audioCtx = {
        currentTime: 0,
        sampleRate: 8000,
        createBiquadFilter() {
            return Object.assign(createNode(), {
                frequency: createParam(),
                Q: createParam(),
                gain: createParam(),
                type: ''
            });
        },
        createDynamicsCompressor() {
            return Object.assign(createNode(), {
                threshold: createParam(),
                knee: createParam(),
                ratio: createParam(),
                attack: createParam(),
                release: createParam()
            });
        },
        createWaveShaper() {
            return Object.assign(createNode(), { curve: null, oversample: 'none' });
        },
        createConvolver() {
            return Object.assign(createNode(), { buffer: null });
        },
        createGain() {
            return Object.assign(createNode(), { gain: createParam(1) });
        },
        createChannelSplitter() {
            return createNode();
        },
        createChannelMerger() {
            return createNode();
        },
        createDelay() {
            return Object.assign(createNode(), { delayTime: createParam() });
        },
        createBuffer(channels, length) {
            return {
                getChannelData() {
                    return new Float32Array(length);
                }
            };
        }
    };
    return audioCtx;
}

const audioCtx = createAudioContext();
const manager = new AudioEffectsManager(audioCtx, createNode(), createNode());

assert.deepStrictEqual(Object.keys(AUDIO_EFFECT_PRESETS), ['flat', 'bass', 'vocal', 'spacious', 'warm']);
Object.values(AUDIO_EFFECT_PRESETS).forEach(({ settings }) => {
    assert.deepStrictEqual(Object.keys(settings).sort(), [
        'compressor', 'highFrequency', 'lowFrequency', 'reverb', 'stereoWidth'
    ]);
    assert.ok(settings.lowFrequency >= -12 && settings.lowFrequency <= 12);
    assert.ok(settings.highFrequency >= -12 && settings.highFrequency <= 12);
    assert.ok(settings.reverb >= 0 && settings.reverb <= 100);
    assert.ok(settings.stereoWidth >= 0 && settings.stereoWidth <= 200);
    assert.ok(settings.compressor >= 0 && settings.compressor <= 100);
});

manager.setLowFrequencyGain(6);
manager.setHighFrequencyGain(-4);
manager.setReverb(50);
manager.setStereoWidth(0);
manager.setCompressor(100);

assert.strictEqual(manager.lowFrequencyFilter.gain.value, 6);
assert.strictEqual(manager.highFrequencyFilter.gain.value, -4);
assert.strictEqual(manager.liveReverbGain.gain.value, 0.2);
assert.strictEqual(manager.liveDryGain.gain.value, 0.8);
assert.strictEqual(manager.widthLeftDirect.gain.value, 0.5);
assert.strictEqual(manager.widthRightToLeft.gain.value, 0.5);
assert.strictEqual(manager.liveCompressor.threshold.value, -24);
assert.strictEqual(manager.liveCompressor.ratio.value, 8);

manager.setStereoWidth(200);
assert.strictEqual(manager.widthLeftDirect.gain.value, 1.5);
assert.strictEqual(manager.widthRightToLeft.gain.value, -0.5);

assert.throws(() => manager.setReverb(NaN), TypeError);
manager.applyPreset('live');
assert.strictEqual(manager.liveFxActive, true);
assert.ok(manager.liveReverbGain.gain.value >= 0.24);

console.log('All audio effect control tests passed successfully!');
