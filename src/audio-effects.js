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

const AUDIO_EFFECT_PRESETS = {
    flat: {
        labelKey: 'audio-effects-preset-flat',
        settings: { lowFrequency: 0, reverb: 0, highFrequency: 0, stereoWidth: 100, compressor: 0 }
    },
    bass: {
        labelKey: 'audio-effects-preset-bass',
        settings: { lowFrequency: 5, reverb: 5, highFrequency: 1, stereoWidth: 100, compressor: 15 }
    },
    vocal: {
        labelKey: 'audio-effects-preset-vocal',
        settings: { lowFrequency: -2, reverb: 10, highFrequency: 4, stereoWidth: 100, compressor: 35 }
    },
    spacious: {
        labelKey: 'audio-effects-preset-spacious',
        settings: { lowFrequency: 1, reverb: 45, highFrequency: 2, stereoWidth: 160, compressor: 10 }
    },
    warm: {
        labelKey: 'audio-effects-preset-warm',
        settings: { lowFrequency: 3, reverb: 20, highFrequency: -3, stereoWidth: 110, compressor: 25 }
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

        this.lowFrequencyFilter = audioCtx.createBiquadFilter();
        this.lowFrequencyFilter.type = 'lowshelf';
        this.lowFrequencyFilter.frequency.value = 100;
        this.lowFrequencyFilter.gain.value = 0;
        this.highFrequencyFilter = audioCtx.createBiquadFilter();
        this.highFrequencyFilter.type = 'highshelf';
        this.highFrequencyFilter.frequency.value = 8000;
        this.highFrequencyFilter.gain.value = 0;
        this.settings = { lowFrequency: 0, reverb: 0, highFrequency: 0, stereoWidth: 100, compressor: 0 };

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

        this.widthSplitter = audioCtx.createChannelSplitter(2);
        this.widthMerger = audioCtx.createChannelMerger(2);
        this.widthLeftDirect = audioCtx.createGain();
        this.widthRightToLeft = audioCtx.createGain();
        this.widthLeftToRight = audioCtx.createGain();
        this.widthRightDirect = audioCtx.createGain();
        this.widthLeftDirect.gain.value = 1;
        this.widthRightToLeft.gain.value = 0;
        this.widthLeftToRight.gain.value = 0;
        this.widthRightDirect.gain.value = 1;

        // 5. Post-FX makeup gain
        this.liveMakeupGain = audioCtx.createGain();
        this.liveMakeupGain.gain.value = 1.0;

        // Connect graph
        let lastNode = audioSource;
        this.eqFilters.forEach(filter => {
            lastNode.connect(filter);
            lastNode = filter;
        });
        lastNode.connect(this.lowFrequencyFilter);
        this.lowFrequencyFilter.connect(this.highFrequencyFilter);

        this.highFrequencyFilter.connect(this.liveCompressor);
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

        this.liveMerger.connect(this.widthSplitter);
        this.widthSplitter.connect(this.widthLeftDirect, 0);
        this.widthSplitter.connect(this.widthRightToLeft, 1);
        this.widthSplitter.connect(this.widthLeftToRight, 0);
        this.widthSplitter.connect(this.widthRightDirect, 1);
        this.widthLeftDirect.connect(this.widthMerger, 0, 0);
        this.widthRightToLeft.connect(this.widthMerger, 0, 0);
        this.widthLeftToRight.connect(this.widthMerger, 0, 1);
        this.widthRightDirect.connect(this.widthMerger, 0, 1);

        this.widthMerger.connect(this.liveMakeupGain);
        this.liveMakeupGain.connect(analyser);
        analyser.connect(audioCtx.destination);
    }

    setLiveFxEnabled(enabled) {
        const now = this.audioCtx.currentTime;
        const ramp = 0.08;
        this.liveFxActive = !!enabled;
        this.liveCompressor.threshold.setTargetAtTime(this.liveFxActive ? -14 : 0, now, ramp);
        this.liveCompressor.ratio.setTargetAtTime(this.liveFxActive ? 5 : 1, now, ramp);
        this.liveSaturator.curve = this.liveFxActive ? buildSaturationCurve(3.5) : null;
        this.liveDelayL.delayTime.setTargetAtTime(this.liveFxActive ? 0.012 : 0, now, ramp);
        this.liveDelayR.delayTime.setTargetAtTime(0, now, ramp);
        this.liveMakeupGain.gain.setTargetAtTime(this.liveFxActive ? 0.92 : 1, now, ramp);
        this._updateReverb();
    }

    setLowFrequencyGain(value) {
        this.settings.lowFrequency = this._clamp(value, -12, 12);
        this.lowFrequencyFilter.gain.setTargetAtTime(this.settings.lowFrequency, this.audioCtx.currentTime, 0.05);
    }

    setHighFrequencyGain(value) {
        this.settings.highFrequency = this._clamp(value, -12, 12);
        this.highFrequencyFilter.gain.setTargetAtTime(this.settings.highFrequency, this.audioCtx.currentTime, 0.05);
    }

    setReverb(value) {
        this.settings.reverb = this._clamp(value, 0, 100);
        this._updateReverb();
    }

    setStereoWidth(value) {
        this.settings.stereoWidth = this._clamp(value, 0, 200);
        const width = this.settings.stereoWidth / 100;
        const now = this.audioCtx.currentTime;
        const ramp = 0.05;
        this.widthLeftDirect.gain.setTargetAtTime((1 + width) / 2, now, ramp);
        this.widthRightDirect.gain.setTargetAtTime((1 + width) / 2, now, ramp);
        this.widthRightToLeft.gain.setTargetAtTime((1 - width) / 2, now, ramp);
        this.widthLeftToRight.gain.setTargetAtTime((1 - width) / 2, now, ramp);
    }

    setCompressor(value) {
        this.settings.compressor = this._clamp(value, 0, 100);
        const amount = this.settings.compressor / 100;
        const threshold = this.liveFxActive ? Math.min(-14, -24 * amount) : -24 * amount;
        const ratio = this.liveFxActive ? Math.max(5, 1 + 7 * amount) : 1 + 7 * amount;
        const now = this.audioCtx.currentTime;
        this.liveCompressor.threshold.setTargetAtTime(threshold, now, 0.05);
        this.liveCompressor.ratio.setTargetAtTime(ratio, now, 0.05);
    }

    _clamp(value, min, max) {
        const numericValue = Number(value);
        if (!Number.isFinite(numericValue)) {
            throw new TypeError('Audio effect values must be finite numbers.');
        }
        return Math.max(min, Math.min(max, numericValue));
    }

    _updateReverb() {
        const wet = Math.max(this.settings.reverb / 100 * 0.4, this.liveFxActive ? 0.24 : 0);
        const now = this.audioCtx.currentTime;
        this.liveReverbGain.gain.setTargetAtTime(wet, now, 0.08);
        this.liveDryGain.gain.setTargetAtTime(1 - wet, now, 0.08);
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
        this.setCompressor(this.settings.compressor);
        return preset;
    }
}

module.exports = {
    EQUALIZER_PRESETS,
    AUDIO_EFFECT_PRESETS,
    EQ_BANDS,
    buildSaturationCurve,
    buildHallImpulse,
    AudioEffectsManager
};
