/**
 * CrossfadePlaybackEngine
 * Dual-deck audio playback engine with simultaneous overlap crossfade,
 * gapless preloading, and Web Audio API gain curve integration.
 */

class CrossfadePlaybackEngine {
    constructor({ audioA, audioB, audioCtx }) {
        this.audioA = audioA;
        this.audioB = audioB;
        this.audioCtx = audioCtx;
        this.activeDeckId = 'A'; // 'A' or 'B'
        this.isCrossfading = false;
        this.crossfadeToken = 0;
        this.crossfadeStartTime = 0;
        this.crossfadeDurationSec = 0;
        this.nextTrackPreloadedIndex = -1;

        // Preferences
        this.preferences = {
            crossfade: true,
            crossfadeDuration: 10.0,
            gapless: true
        };

        // Callbacks & Extension hooks
        this.onPlay = null;
        this.onPause = null;
        this.onEnded = null;
        this.onError = null;
        this.onTimeUpdate = null;
        this.onLoadedMetadata = null;
        this.onCrossfadeStart = null;
        this.onCrossfadeComplete = null;
        this.onPreloadTrack = null;
        this.onGaplessSwitch = null;
        this.onTrailingSilenceDetected = null;
        this.getNextTrackIndex = null;
        this.getTrackUrl = null;
        this.shouldPreventTransition = null;

        // Silence detection for Gapless (Trailing silence trimming)
        this.silenceCounter = 0;
        this.silenceThreshold = 0.001; // ~ -60dB threshold for digital trailing silence
        this.lastRms = 0;
        this.analyserA = null;
        this.analyserB = null;

        // Initialize Web Audio Graph if audioCtx is present
        if (this.audioCtx) {
            this.masterInputNode = this.audioCtx.createGain();
            this.masterInputNode.gain.value = 1.0;

            this.gainA = this.audioCtx.createGain();
            this.gainA.gain.value = 1.0;
            if (this.audioA) {
                this.sourceA = this.audioCtx.createMediaElementSource(this.audioA);
                if (typeof this.audioCtx.createAnalyser === 'function') {
                    this.analyserA = this.audioCtx.createAnalyser();
                    this.analyserA.fftSize = 256;
                    this.sourceA.connect(this.analyserA);
                    this.analyserA.connect(this.gainA);
                } else {
                    this.sourceA.connect(this.gainA);
                }
                this.gainA.connect(this.masterInputNode);
            }

            this.gainB = this.audioCtx.createGain();
            this.gainB.gain.value = 0.0;
            if (this.audioB) {
                this.sourceB = this.audioCtx.createMediaElementSource(this.audioB);
                if (typeof this.audioCtx.createAnalyser === 'function') {
                    this.analyserB = this.audioCtx.createAnalyser();
                    this.analyserB.fftSize = 256;
                    this.sourceB.connect(this.analyserB);
                    this.analyserB.connect(this.gainB);
                } else {
                    this.sourceB.connect(this.gainB);
                }
                this.gainB.connect(this.masterInputNode);
            }
        }

        if (this.audioA) this._setupDeckEvents(this.audioA, 'A');
        if (this.audioB) this._setupDeckEvents(this.audioB, 'B');
    }

    getMasterInputNode() {
        return this.masterInputNode;
    }

    getActiveDeckId() {
        return this.activeDeckId;
    }

    getActiveElement() {
        return (this.activeDeckId === 'A') ? this.audioA : this.audioB;
    }

    getInactiveElement() {
        return (this.activeDeckId === 'A') ? this.audioB : this.audioA;
    }

    getActiveGainNode() {
        return (this.activeDeckId === 'A') ? this.gainA : this.gainB;
    }

    getInactiveGainNode() {
        return (this.activeDeckId === 'A') ? this.gainB : this.gainA;
    }

    /**
     * 指定デッキの生オーディオ信号の実効値（RMS）を算出
     * フェード前のソース直後の信号を測定するため、曲自体の無音区間を正確に検知可能
     */
    getDeckRMS(deckId) {
        const analyser = (deckId === 'A') ? this.analyserA : this.analyserB;
        if (!analyser || typeof analyser.getFloatTimeDomainData !== 'function') return 1.0;
        if (!this._rmsBuffer || this._rmsBuffer.length !== analyser.fftSize) {
            this._rmsBuffer = new Float32Array(analyser.fftSize);
        }
        analyser.getFloatTimeDomainData(this._rmsBuffer);
        let sum = 0;
        for (let i = 0; i < this._rmsBuffer.length; i++) {
            const v = this._rmsBuffer[i];
            sum += v * v;
        }
        return Math.sqrt(sum / this._rmsBuffer.length);
    }

    /**
     * リアルタイムデバッグスナップショットを返す。
     * Web Audio API の GainNode.gain.value はスケジュール中でも
     * 現在の実際の値を返す（AudioParam の仕様）。
     */
    getDebugSnapshot() {
        let gainAVal, gainBVal;
        if (this.isCrossfading && this.audioCtx && this.crossfadeDurationSec > 0) {
            const now = this.audioCtx.currentTime;
            const elapsed = Math.max(0, Math.min(this.crossfadeDurationSec, now - this.crossfadeStartTime));
            const progress = elapsed / this.crossfadeDurationSec;
            // Equal-Power リアルタイム補間値
            const fadeOutPower = Math.cos(progress * 0.5 * Math.PI);
            const fadeInPower = Math.sin(progress * 0.5 * Math.PI);
            if (this.activeDeckId === 'A') {
                gainAVal = fadeOutPower;
                gainBVal = fadeInPower;
            } else {
                gainAVal = fadeInPower;
                gainBVal = fadeOutPower;
            }
        } else {
            gainAVal = this.gainA ? this.gainA.gain.value : (this.activeDeckId === 'A' ? 1.0 : 0.0);
            gainBVal = this.gainB ? this.gainB.gain.value : (this.activeDeckId === 'B' ? 1.0 : 0.0);
        }

        return {
            crossfade:           Boolean(this.preferences.crossfade),
            crossfadeDuration:   Number(this.preferences.crossfadeDuration) || 3.0,
            gapless:             Boolean(this.preferences.gapless),
            isCrossfading:       Boolean(this.isCrossfading),
            activeDeck:          this.activeDeckId,
            gainA:               gainAVal,
            gainB:               gainBVal,
            currentRms:          this.lastRms,
            silenceCounter:      this.silenceCounter,
            preloadedIndex:      this.nextTrackPreloadedIndex,
            srcA:                this.audioA ? this.audioA.src : '',
            srcB:                this.audioB ? this.audioB.src : ''
        };
    }

    // Property getters/setters for drop-in compatibility
    get currentTime() {
        const el = this.getActiveElement();
        return el ? el.currentTime : 0;
    }

    set currentTime(val) {
        const el = this.getActiveElement();
        if (el) el.currentTime = val;
    }

    get duration() {
        const el = this.getActiveElement();
        return el ? el.duration : 0;
    }

    get paused() {
        const el = this.getActiveElement();
        return el ? el.paused : true;
    }

    get volume() {
        const el = this.getActiveElement();
        return el ? el.volume : 1.0;
    }

    set volume(val) {
        if (this.audioA) this.audioA.volume = val;
        if (this.audioB) this.audioB.volume = val;
    }

    get src() {
        const el = this.getActiveElement();
        return el ? el.src : '';
    }

    set src(val) {
        this.cancelCrossfade();
        this.nextTrackPreloadedIndex = -1;
        const el = this.getActiveElement();
        if (el) el.src = val;
    }

    setPreferences(prefs) {
        if (!prefs) return;
        this.preferences = { ...this.preferences, ...prefs };
    }

    getPreferences() {
        return { ...this.preferences };
    }

    async play() {
        const el = this.getActiveElement();
        if (this.audioCtx && this.audioCtx.state === 'suspended') {
            await this.audioCtx.resume().catch(() => {});
        }
        return el ? el.play() : Promise.resolve();
    }

    pause() {
        const el = this.getActiveElement();
        if (el) el.pause();
    }

    cancelCrossfade() {
        if (!this.isCrossfading) return;
        this.crossfadeToken++;
        this.isCrossfading = false;

        if (this.audioCtx) {
            const now = this.audioCtx.currentTime;
            const activeGain = this.getActiveGainNode();
            const inactiveGain = this.getInactiveGainNode();
            const inactiveEl = this.getInactiveElement();

            if (activeGain) {
                activeGain.gain.cancelScheduledValues(now);
                activeGain.gain.setValueAtTime(1.0, now);
            }
            if (inactiveGain) {
                inactiveGain.gain.cancelScheduledValues(now);
                inactiveGain.gain.setValueAtTime(0.0, now);
            }
            if (inactiveEl) {
                inactiveEl.pause();
                inactiveEl.currentTime = 0;
            }
        }
    }

    loadTrack(url, shouldPlay = true) {
        this.cancelCrossfade();
        const activeEl = this.getActiveElement();
        const activeGain = this.getActiveGainNode();
        const inactiveGain = this.getInactiveGainNode();
        const inactiveEl = this.getInactiveElement();

        if (this.audioCtx) {
            const now = this.audioCtx.currentTime;
            if (activeGain) {
                activeGain.gain.cancelScheduledValues(now);
                activeGain.gain.setValueAtTime(1.0, now);
            }
            if (inactiveGain) {
                inactiveGain.gain.cancelScheduledValues(now);
                inactiveGain.gain.setValueAtTime(0.0, now);
            }
        }
        if (inactiveEl) {
            inactiveEl.pause();
            inactiveEl.currentTime = 0;
        }

        activeEl.src = url;
        activeEl.currentTime = 0;
        this.nextTrackPreloadedIndex = -1;

        if (shouldPlay) {
            return this.play();
        } else {
            this.pause();
            return Promise.resolve();
        }
    }

    // Equal-Power Crossfade curves: constant acoustic energy (cos^2 + sin^2 = 1)
    static createEqualPowerFadeOutCurve(steps = 128) {
        const curve = new Float32Array(steps);
        for (let i = 0; i < steps; i++) {
            const x = i / (steps - 1);
            curve[i] = Math.cos(x * 0.5 * Math.PI);
        }
        return curve;
    }

    static createEqualPowerFadeInCurve(steps = 128) {
        const curve = new Float32Array(steps);
        for (let i = 0; i < steps; i++) {
            const x = i / (steps - 1);
            curve[i] = Math.sin(x * 0.5 * Math.PI);
        }
        return curve;
    }

    preloadTrack(nextIndex) {
        if (nextIndex < 0 || this.isCrossfading) return false;
        if (this.nextTrackPreloadedIndex === nextIndex) return true;

        const nextUrl = (typeof this.getTrackUrl === 'function')
            ? this.getTrackUrl(nextIndex)
            : '';
        if (!nextUrl) return false;

        const inactiveEl = this.getInactiveElement();
        const inactiveGain = this.getInactiveGainNode();
        if (inactiveEl) {
            inactiveEl.pause();
            if (this.audioCtx && inactiveGain) {
                const now = this.audioCtx.currentTime;
                inactiveGain.gain.cancelScheduledValues(now);
                inactiveGain.gain.setValueAtTime(0.0, now);
            }
            inactiveEl.src = nextUrl;
            inactiveEl.currentTime = 0;
            if (typeof inactiveEl.load === 'function') {
                inactiveEl.load();
            }
            this.nextTrackPreloadedIndex = nextIndex;
            if (typeof this.onPreloadTrack === 'function') {
                this.onPreloadTrack(nextIndex, nextUrl);
            }
            return true;
        }
        return false;
    }

    async switchTrackGapless(nextIndex) {
        if (this.isCrossfading || nextIndex < 0) return;
        const incomingDeckId = (this.activeDeckId === 'A') ? 'B' : 'A';
        const outgoingDeckId = this.activeDeckId;
        const incomingEl = (incomingDeckId === 'A') ? this.audioA : this.audioB;
        const outgoingEl = (outgoingDeckId === 'A') ? this.audioA : this.audioB;
        const incomingGain = (incomingDeckId === 'A') ? this.gainA : this.gainB;
        const outgoingGain = (outgoingDeckId === 'A') ? this.gainA : this.gainB;

        const nextUrl = (typeof this.getTrackUrl === 'function')
            ? this.getTrackUrl(nextIndex)
            : '';
        if (!nextUrl) return;

        if (this.nextTrackPreloadedIndex !== nextIndex || incomingEl.src !== nextUrl) {
            incomingEl.src = nextUrl;
            incomingEl.currentTime = 0;
        }

        if (this.audioCtx) {
            const now = this.audioCtx.currentTime;
            if (incomingGain) {
                incomingGain.gain.cancelScheduledValues(now);
                incomingGain.gain.setValueAtTime(1.0, now);
            }
            if (outgoingGain) {
                outgoingGain.gain.cancelScheduledValues(now);
                outgoingGain.gain.setValueAtTime(0.0, now);
            }
        }

        this.activeDeckId = incomingDeckId;
        this.nextTrackPreloadedIndex = -1;

        if (typeof this.onGaplessSwitch === 'function') {
            this.onGaplessSwitch(nextIndex, incomingDeckId);
        }

        try {
            await incomingEl.play();
        } catch (err) {
            console.warn('[CrossfadePlaybackEngine] Gapless switch play error:', err);
        }

        outgoingEl.pause();
        outgoingEl.currentTime = 0;
    }

    async startCrossfade(nextIndex, fadeDuration) {
        if (this.isCrossfading || nextIndex < 0) return;
        this.isCrossfading = true;
        this.crossfadeToken++;
        const thisToken = this.crossfadeToken;

        const outgoingDeckId = this.activeDeckId;
        const incomingDeckId = (this.activeDeckId === 'A') ? 'B' : 'A';
        const outgoingEl = (outgoingDeckId === 'A') ? this.audioA : this.audioB;
        const incomingEl = (incomingDeckId === 'A') ? this.audioA : this.audioB;
        const outgoingGain = (outgoingDeckId === 'A') ? this.gainA : this.gainB;
        const incomingGain = (incomingDeckId === 'A') ? this.gainA : this.gainB;

        const nextUrl = (typeof this.getTrackUrl === 'function')
            ? this.getTrackUrl(nextIndex)
            : '';
        if (!nextUrl) {
            this.isCrossfading = false;
            return;
        }

        if (this.nextTrackPreloadedIndex !== nextIndex || incomingEl.src !== nextUrl) {
            incomingEl.src = nextUrl;
            incomingEl.currentTime = 0;
        }

        if (this.audioCtx && this.audioCtx.state === 'suspended') {
            await this.audioCtx.resume().catch(() => {});
        }

        const now = this.audioCtx ? this.audioCtx.currentTime : 0;
        const fadeSec = Math.max(0.5, fadeDuration);
        this.crossfadeStartTime = now;
        this.crossfadeDurationSec = fadeSec;

        // Apply Equal-Power Gain Curves for seamless simultaneous overlap mixing
        if (this.audioCtx && outgoingGain && incomingGain) {
            const fadeOutCurve = CrossfadePlaybackEngine.createEqualPowerFadeOutCurve(128);
            const fadeInCurve = CrossfadePlaybackEngine.createEqualPowerFadeInCurve(128);

            outgoingGain.gain.cancelScheduledValues(now);
            outgoingGain.gain.setValueCurveAtTime(fadeOutCurve, now, fadeSec);

            incomingGain.gain.cancelScheduledValues(now);
            incomingGain.gain.setValueCurveAtTime(fadeInCurve, now, fadeSec);
        }

        // Notify client callback
        if (typeof this.onCrossfadeStart === 'function') {
            this.onCrossfadeStart(nextIndex, incomingDeckId);
        }

        // Start incoming deck simultaneously with outgoing deck!
        try {
            await incomingEl.play();
        } catch (err) {
            console.warn('[CrossfadePlaybackEngine] Incoming play error:', err);
        }

        // When fade completes, cleanly pause and reset the outgoing deck
        setTimeout(() => {
            if (thisToken !== this.crossfadeToken) return;
            this.activeDeckId = incomingDeckId;
            outgoingEl.pause();
            outgoingEl.currentTime = 0;
            if (this.audioCtx) {
                const finishNow = this.audioCtx.currentTime;
                if (outgoingGain) {
                    outgoingGain.gain.cancelScheduledValues(finishNow);
                    outgoingGain.gain.value = 0.0;
                }
                if (incomingGain) {
                    incomingGain.gain.cancelScheduledValues(finishNow);
                    incomingGain.gain.value = 1.0;
                }
            }
            this.isCrossfading = false;
            this.nextTrackPreloadedIndex = -1;
            if (typeof this.onCrossfadeComplete === 'function') {
                this.onCrossfadeComplete(nextIndex, incomingDeckId);
            }
        }, fadeSec * 1000 + 60);
    }

    _checkPlaybackTransition(deckEl) {
        if (this.isCrossfading) return;
        if (typeof this.shouldPreventTransition === 'function' && this.shouldPreventTransition()) return;

        const duration = deckEl.duration;
        const currentTime = deckEl.currentTime;
        if (!duration || !isFinite(duration) || duration <= 0) return;

        const timeLeft = duration - currentTime;
        const nextIndex = (typeof this.getNextTrackIndex === 'function')
            ? this.getNextTrackIndex()
            : -1;
        if (nextIndex < 0) return;

        // 次曲のプリロード（クロスフェードまたはギャップレスが有効な場合）
        // 再生が開始されて1秒以上経過、または残り時間が15秒以内の時点で裏デッキへ先読み
        if (this.preferences.crossfade || this.preferences.gapless) {
            if ((currentTime >= 1.0 || timeLeft <= 15.0) && this.nextTrackPreloadedIndex !== nextIndex) {
                this.preloadTrack(nextIndex);
            }
        }

        // 1. ギャップレス（末尾無音カット）判定
        // 曲終盤（残り20秒以内 または 曲の75%以降、かつ再生開始から2秒以上経過）で無音を検知
        const fadeDur = Number(this.preferences.crossfadeDuration) || 10.0;
        const targetFade = Math.min(fadeDur, Math.max(duration * 0.45, 1.0));

        if (this.preferences.gapless && currentTime >= 2.0 && (timeLeft <= Math.max(20.0, targetFade * 1.5) || (currentTime / duration) >= 0.75)) {
            const currentRms = this.getDeckRMS(this.activeDeckId);
            this.lastRms = currentRms;

            if (currentRms < this.silenceThreshold) {
                this.silenceCounter++;
                // 連続で無音（約0.6〜0.8秒）が続いたら末尾無音区間と判定
                if (this.silenceCounter >= 3) {
                    this.silenceCounter = 0;
                    if (typeof this.onTrailingSilenceDetected === 'function') {
                        this.onTrailingSilenceDetected(nextIndex, timeLeft);
                    }
                    if (this.preferences.crossfade) {
                        // クロスフェード併用時：前曲が無音になったため、設定されたフェード時間で次曲を開始
                        this.startCrossfade(nextIndex, targetFade);
                        return;
                    } else {
                        // クロスフェード無効時：EOFを待たずに即座に次曲へシームレス切り替え
                        this.switchTrackGapless(nextIndex);
                        return;
                    }
                }
            } else {
                this.silenceCounter = 0;
            }
        } else {
            this.silenceCounter = 0;
        }

        // 2. 通常のクロスフェード判定（音が鳴り続けている状態で残り時間判定に到達した場合）
        if (this.preferences.crossfade) {
            if (timeLeft <= targetFade && timeLeft > 0.08) {
                this.startCrossfade(nextIndex, targetFade);
            }
        }
    }

    _setupDeckEvents(deckEl, deckId) {
        deckEl.onplay = () => {
            if (deckId === this.activeDeckId && typeof this.onPlay === 'function') {
                this.onPlay(deckEl, deckId);
            }
            if (this.audioCtx && this.audioCtx.state === 'suspended') {
                this.audioCtx.resume().catch(() => {});
            }
        };

        deckEl.onpause = () => {
            if (deckId === this.activeDeckId && typeof this.onPause === 'function') {
                this.onPause(deckEl, deckId);
            }
        };

        deckEl.onerror = (e) => {
            if (deckId === this.activeDeckId && typeof this.onError === 'function') {
                this.onError(e, deckEl, deckId);
            }
        };

        deckEl.ontimeupdate = () => {
            if (deckId !== this.activeDeckId) return;
            if (typeof this.onTimeUpdate === 'function') {
                this.onTimeUpdate(deckEl, deckId);
            }
            this._checkPlaybackTransition(deckEl);
        };

        deckEl.onended = () => {
            if (deckId !== this.activeDeckId) return;

            // ギャップレス再生が有効でプリロード済みの次曲がある場合、シームレスにデッキ交代
            if (!this.preferences.crossfade && this.preferences.gapless && this.nextTrackPreloadedIndex >= 0) {
                const preloadedIdx = this.nextTrackPreloadedIndex;
                this.switchTrackGapless(preloadedIdx);
                return;
            }

            if (typeof this.onEnded === 'function') {
                this.onEnded(deckEl, deckId);
            }
        };

        deckEl.onloadedmetadata = () => {
            if (deckId !== this.activeDeckId) return;
            if (typeof this.onLoadedMetadata === 'function') {
                this.onLoadedMetadata(deckEl, deckId);
            }
        };
    }

    createProxy() {
        return new Proxy(this, {
            get: (target, prop) => {
                if (prop in target) {
                    const val = target[prop];
                    return typeof val === 'function' ? val.bind(target) : val;
                }
                const activeEl = target.getActiveElement();
                if (activeEl && prop in activeEl) {
                    const val = activeEl[prop];
                    return typeof val === 'function' ? val.bind(activeEl) : val;
                }
                return undefined;
            },
            set: (target, prop, value) => {
                if (prop in target) {
                    target[prop] = value;
                    return true;
                }
                // 低レベルのデッキイベントリスナー破壊を防止
                const eventMap = {
                    ontimeupdate: 'onTimeUpdate',
                    onended: 'onEnded',
                    onloadedmetadata: 'onLoadedMetadata',
                    onplay: 'onPlay',
                    onpause: 'onPause',
                    onerror: 'onError'
                };
                if (prop in eventMap) {
                    target[eventMap[prop]] = value;
                    return true;
                }
                const activeEl = target.getActiveElement();
                if (activeEl) {
                    activeEl[prop] = value;
                    return true;
                }
                return false;
            }
        });
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = CrossfadePlaybackEngine;
}
