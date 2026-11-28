/* debug-renderer.js  ― デバッグウィンドウ専用スクリプト */
'use strict';

const { ipcRenderer } = require('electron');

// ── DOM refs ──────────────────────────────────────────────
const elCrossfade   = document.getElementById('stat-crossfade');
const elGapless     = document.getElementById('stat-gapless');
const elSilence     = document.getElementById('stat-silence-detect');
const elCrossfading = document.getElementById('stat-crossfading');
const elDuration    = document.getElementById('stat-crossfade-duration');
const elActiveDeck  = document.getElementById('stat-active-deck');
const elPreloaded   = document.getElementById('stat-preloaded');
const elMeterA      = document.getElementById('meter-a');
const elMeterB      = document.getElementById('meter-b');
const elPctA        = document.getElementById('pct-a');
const elPctB        = document.getElementById('pct-b');
const elLabelA      = document.getElementById('label-deck-a');
const elLabelB      = document.getElementById('label-deck-b');
const elSrcA        = document.getElementById('stat-src-a');
const elSrcB        = document.getElementById('stat-src-b');
const elLog         = document.getElementById('debug-log');
const elFps         = document.getElementById('debug-fps');

// ── UI helpers ────────────────────────────────────────────
function setPill(el, isOn, labelOn, labelOff) {
    el.className = 'debug__pill ' + (isOn ? 'debug__pill--on' : 'debug__pill--off');
    el.textContent = isOn ? labelOn : labelOff;
}

function setMeter(fillEl, pctEl, value) {
    const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
    fillEl.style.width = pct + '%';
    pctEl.textContent  = pct + '%';
}

function filename(src) {
    if (!src) return '-';
    try {
        const url = new URL(src);
        const p = decodeURIComponent(url.pathname);
        return p.split(/[\\/]/).pop() || src;
    } catch {
        return src.split(/[\\/]/).pop() || src;
    }
}

// ── Event log ─────────────────────────────────────────────
const MAX_LOG = 60;
function addLog(msg, type) {
    const t = type || '';
    const now = new Date();
    const ts = [now.getHours(), now.getMinutes(), now.getSeconds()]
        .map(n => String(n).padStart(2, '0')).join(':');
    const entry = document.createElement('div');
    entry.className = 'debug__log-entry';
    const timeSpan = document.createElement('span');
    timeSpan.className = 'debug__log-time';
    timeSpan.textContent = ts;
    const msgSpan = document.createElement('span');
    msgSpan.className = 'debug__log-msg debug__log-msg--' + t;
    msgSpan.textContent = msg;
    entry.appendChild(timeSpan);
    entry.appendChild(msgSpan);
    elLog.insertBefore(entry, elLog.firstChild);
    while (elLog.children.length > MAX_LOG) elLog.removeChild(elLog.lastChild);
}

// ── Toolbar actions ───────────────────────────────────────
const btnClearLog = document.getElementById('btn-clear-log');
const btnCloseWindow = document.getElementById('btn-close-window');

function clearLog() {
    elLog.innerHTML = '';
    addLog('ログをクリアしました');
}

function closeWindow() {
    ipcRenderer.send('close-debug-window');
}

if (btnClearLog) btnClearLog.addEventListener('click', clearLog);
if (btnCloseWindow) btnCloseWindow.addEventListener('click', closeWindow);
window.clearLog = clearLog;
window.closeWindow = closeWindow;

// ── FPS counter ───────────────────────────────────────────
let lastFpsTime = performance.now();
let fpsFrames = 0;
(function tickFps() {
    fpsFrames++;
    const now = performance.now();
    if (now - lastFpsTime >= 1000) {
        elFps.textContent = fpsFrames + ' fps';
        fpsFrames = 0;
        lastFpsTime = now;
    }
    requestAnimationFrame(tickFps);
}());

// ── State updates from main (relayed from renderer.js) ────
ipcRenderer.on('debug-update', function (_event, state) {
    // Feature toggles
    setPill(elCrossfade, state.crossfade, 'ON', 'OFF');
    setPill(elGapless,   state.gapless,   'ON', 'OFF');
    elDuration.textContent = (state.crossfadeDuration != null)
        ? Number(state.crossfadeDuration).toFixed(1) + ' s'
        : '-- s';

    // Crossfade active state
    if (state.isCrossfading) {
        elCrossfading.className = 'debug__pill debug__pill--crossfading';
        elCrossfading.textContent = 'フェード中…';
    } else {
        elCrossfading.className = 'debug__pill debug__pill--inactive';
        elCrossfading.textContent = '待機中';
    }

    // Trailing silence detection state
    if (elSilence) {
        if (!state.gapless) {
            elSilence.textContent = 'OFF';
            elSilence.style.color = '#666';
        } else if (state.silenceCounter > 0) {
            elSilence.textContent = `無音検知中 (${state.silenceCounter})`;
            elSilence.style.color = '#c085e8';
        } else if (state.currentRms !== undefined && state.currentRms > 0) {
            elSilence.textContent = `監視中 (RMS: ${state.currentRms.toFixed(4)})`;
            elSilence.style.color = '#5cd85c';
        } else {
            elSilence.textContent = '待機中';
            elSilence.style.color = '#888';
        }
    }

    // Active deck
    const deckA = state.activeDeck === 'A';
    elActiveDeck.textContent = state.activeDeck || '-';
    elLabelA.className = 'debug__meter-label ' + (deckA  ? 'debug__meter-label--active' : 'debug__meter-label--inactive');
    elLabelB.className = 'debug__meter-label ' + (!deckA ? 'debug__meter-label--active' : 'debug__meter-label--inactive');
    elLabelA.textContent = deckA  ? 'Deck A ▶' : 'Deck A';
    elLabelB.textContent = !deckA ? 'Deck B ▶' : 'Deck B';

    // Gain meters
    setMeter(elMeterA, elPctA, state.gainA != null ? state.gainA : 1);
    setMeter(elMeterB, elPctB, state.gainB != null ? state.gainB : 0);

    // Preload index
    elPreloaded.textContent = state.preloadedIndex >= 0 ? '#' + state.preloadedIndex : '-';

    // Src filenames
    elSrcA.textContent = filename(state.srcA);
    elSrcA.title = state.srcA || '';
    elSrcB.textContent = filename(state.srcB);
    elSrcB.title = state.srcB || '';
});

// ── Event log messages ────────────────────────────────────
ipcRenderer.on('debug-log', function (_event, msg, type) {
    addLog(msg, type);
});

// ── Notify main that this window is ready ─────────────────
addLog('デバッグモニター 起動', 'event');
ipcRenderer.send('debug-window-ready');
