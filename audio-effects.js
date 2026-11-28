/**
 * Audio effects, equalizer presets and live stage audio graph manager.
 */

const EQUALIZER_PRESETS = {
    flat: {
        key: 'flat',
        labelKey: 'eq-flat',
        gains: [0, 0, 0, 0, 0]
    },
    bass: {
        key: 'bass',
        labelKey: 'eq-bass-boost',
        gains: [6, 3, 0, 0, 0]
    },
    treble: {
        key: 'treble',
        labelKey: 'eq-treble-boost',
        gains: [0, 0, 0, 3, 6]
    },
    vocal: {
        key: 'vocal',
        labelKey: 'eq-vocal',
        gains: [-2, 1, 4, 2, 0]
    },
    rock: {
        key: 'rock',
        labelKey: 'eq-rock',
        gains: [4, 2, -1, 2, 4]
    },
    pop: {
        key: 'pop',
        labelKey: 'eq-pop',
        gains: [2, 1, 2, 2, 1]
    },
    chill: {
        key: 'chill',
        labelKey: 'eq-chill',
        gains: [3, 2, 0, -2, -4]
    },
    radio: {
        key: 'radio',
        key: 'radio',
        labelKey: 'eq-radio',
        gains: [-6, -1, 5, 1, -5]
    },
    live: {
        key: 'live',
        labelKey: 'eq-live-stage',
        gains: [5, 0, -3, 3, 4],
        fx: true
    }
};

const EQ_BANDS = [
    { type: 'lowshelf',  frequency: 60,   q: 1 },
    { type: 'peaking',   frequency: 250,  q: 1 },
    { type: 'peaking',   frequency: 1000, q: 1 },
    { type: 'peaking',   frequency: 4000, q: 1 },
    { type: 'highshelf', frequency: 12000, q: 1 }
];

function buildSaturationCurve(amount) {
    const n = 8192;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        const x = (i * 2) / n - 1;
        curve[i] = (Math.PI + amount) * x / (Math.PI + amount * Math.abs(x));
    }
    return curve;
}

function buildHallImpulse(ctx, duration, decay) {
    const length = Math.floor(ctx.sampleRate * duration);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
        const data = impulse.getChannelData(ch);
        for (let i = 0; i < length; i++) {
            data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
        }
    }
    return impulse;
}

class AudioEffectsManager {
    constructor(audioCtx, audioSource, analyser) {
        this.audioCtx = audioCtx;
        this.analyser = analyser;
        this.currentPresetKey = 'flat';
        this.liveFxActive = false;

        // 5-band EQ filters
        this.eqFilters = EQ_BANDS.map(band => {
            const filter = audioCtx.createBiquadFilter();
            filter.type = band.type;
            filter.frequency.value = band.frequency;
            filter.Q.value = band.q;
            filter.gain.value = 0;
            return filter;
        });

        // 1. DynamicsCompressor
        this.liveCompressor = audioCtx.createDynamicsCompressor();
        this.liveCompressor.threshold.value = 0;
        this.liveCompressor.knee.value = 4;
        this.liveCompressor.ratio.value = 1;
        this.liveCompressor.attack.value = 0.002;
        this.liveCompressor.release.value = 0.15;

        // 2. WaveShaper
        this.liveSaturator = audioCtx.createWaveShaper();
        this.liveSaturator.curve = null;
        this.liveSaturator.oversample = '4x';

        // 3. Convolver & Reverb gains
        this.liveConvolver = audioCtx.createConvolver();
        this.liveConvolver.buffer = buildHallImpulse(audioCtx, 2.2, 2.8);

        this.liveReverbGain = audioCtx.createGain();
        this.liveReverbGain.gain.value = 0;
        this.liveDryGain = audioCtx.createGain();
        this.liveDryGain.gain.value = 1;
        this.liveReverbMerge = audioCtx.createGain();

        // 4. Stereo Widener
        this.liveSplitter = audioCtx.createChannelSplitter(2);
        this.liveMerger = audioCtx.createChannelMerger(2);
        this.liveDelayL = audioCtx.createDelay(0.05);
        this.liveDelayR = audioCtx.createDelay(0.05);
        this.liveDelayL.delayTime.value = 0;
        this.liveDelayR.delayTime.value = 0;

        // 5. Post-FX makeup gain
        this.liveMakeupGain = audioCtx.createGain();
        this.liveMakeupGain.gain.value = 1.0;

        // Connect graph
        let lastNode = audioSource;
        this.eqFilters.forEach(filter => {
            lastNode.connect(filter);
            lastNode = filter;
        });

        lastNode.connect(this.liveCompressor);
        this.liveCompressor.connect(this.liveSaturator);

        this.liveSaturator.connect(this.liveDryGain);
        this.liveSaturator.connect(this.liveConvolver);
        this.liveConvolver.connect(this.liveReverbGain);
        this.liveDryGain.connect(this.liveReverbMerge);
        this.liveReverbGain.connect(this.liveReverbMerge);

        this.liveReverbMerge.connect(this.liveSplitter);
        this.liveSplitter.connect(this.liveDelayL, 0);
        this.liveSplitter.connect(this.liveDelayR, 1);
        this.liveDelayL.connect(this.liveMerger, 0, 0);
        this.liveDelayR.connect(this.liveMerger, 0, 1);

        this.liveMerger.connect(this.liveMakeupGain);
        this.liveMakeupGain.connect(analyser);
        analyser.connect(audioCtx.destination);
    }

    setLiveFxEnabled(enabled) {
        const now = this.audioCtx.currentTime;
        const ramp = 0.08;

        if (enabled && !this.liveFxActive) {
            this.liveCompressor.threshold.setTargetAtTime(-14, now, ramp);
            this.liveCompressor.ratio.setTargetAtTime(5, now, ramp);

            this.liveSaturator.curve = buildSaturationCurve(3.5);

            this.liveReverbGain.gain.setTargetAtTime(0.24, now, ramp);
            this.liveDryGain.gain.setTargetAtTime(0.76, now, ramp);

            this.liveDelayL.delayTime.setTargetAtTime(0.012, now, ramp);
            this.liveDelayR.delayTime.setTargetAtTime(0.0, now, ramp);

            this.liveMakeupGain.gain.setTargetAtTime(0.92, now, ramp);

            this.liveFxActive = true;
        } else if (!enabled && this.liveFxActive) {
            this.liveCompressor.threshold.setTargetAtTime(0, now, ramp);
            this.liveCompressor.ratio.setTargetAtTime(1, now, ramp);

            this.liveSaturator.curve = null;

            this.liveReverbGain.gain.setTargetAtTime(0, now, ramp);
            this.liveDryGain.gain.setTargetAtTime(1, now, ramp);

            this.liveDelayL.delayTime.setTargetAtTime(0, now, ramp);
            this.liveDelayR.delayTime.setTargetAtTime(0, now, ramp);

            this.liveMakeupGain.gain.setTargetAtTime(1.0, now, ramp);

            this.liveFxActive = false;
        }
    }

    applyPreset(presetKey) {
        const preset = EQUALIZER_PRESETS[presetKey] || EQUALIZER_PRESETS.flat;
        this.currentPresetKey = preset.key;

        const now = this.audioCtx.currentTime;
        preset.gains.forEach((gainValue, index) => {
            if (this.eqFilters[index]) {
                this.eqFilters[index].gain.setTargetAtTime(gainValue, now, 0.05);
            }
        });

        this.setLiveFxEnabled(!!preset.fx);
        return preset;
    }
}

module.exports = {
    EQUALIZER_PRESETS,
    EQ_BANDS,
    buildSaturationCurve,
    buildHallImpulse,
    AudioEffectsManager
};
