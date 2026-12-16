const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { extractArtworkPalette } = require('../src/artwork-palette');
const {
    DEFAULT_THEME_ID,
    DEFAULT_CUSTOM_COLOR,
    THEME_IDS,
    ThemeManager
} = require('../src/theme-manager');

const fluidHtml = fs.readFileSync(
    path.join(__dirname, '../src/vendor/webgl-fluid/fluid.html'),
    'utf8'
);
assert.ok(
    /canvas\s*\{[^}]*width:\s*664px;[^}]*height:\s*534px;/s.test(fluidHtml),
    'Fluid canvas must cover the expanded audio effects menu'
);
const fluidBootstrap = fluidHtml.match(/<script>([\s\S]*?)<\/script>/)[1];
const fluidSimulation = fs.readFileSync(
    path.join(__dirname, '../src/vendor/webgl-fluid/fluid-simulation.js'),
    'utf8'
);
assert.ok(
    fluidSimulation.indexOf('let config =') < fluidSimulation.indexOf('resizeCanvas();'),
    'Fluid canvas sizing must run after its fixed-size config is initialized'
);
assert.ok(/CANVAS_WIDTH:\s*1328/.test(fluidSimulation), 'Fluid drawing resolution must match its expanded CSS width');
assert.doesNotThrow(() => new vm.Script(`${fluidBootstrap}\n${fluidSimulation}`));

const artworkPixels = new Uint8ClampedArray(40 * 40 * 4);
for (let pixel = 0; pixel < 40 * 40; pixel++) {
    const offset = pixel * 4;
    const color = pixel < 800 ? [220, 30, 40] : [25, 70, 220];
    artworkPixels.set([...color, 255], offset);
}
const sampledPalette = extractArtworkPalette(
    { complete: true, naturalWidth: 40 },
    {
        createElement() {
            return {
                getContext() {
                    return {
                        drawImage() {},
                        getImageData() {
                            return { data: artworkPixels };
                        }
                    };
                }
            };
        }
    }
);
assert.deepStrictEqual(
    sampledPalette.slice().sort(),
    ['rgb(220, 30, 40)', 'rgb(25, 70, 220)'].sort()
);

function createElement() {
    const values = new Map();
    return {
        dataset: {},
        style: {
            setProperty(name, value) {
                values.set(name, value);
            },
            getPropertyValue(name) {
                return values.get(name);
            }
        }
    };
}

const rootElement = createElement();
const appElement = createElement();
const manager = new ThemeManager({ rootElement, appElement });

assert.strictEqual(rootElement.dataset.theme, DEFAULT_THEME_ID);
assert.strictEqual(appElement.dataset.theme, DEFAULT_THEME_ID);
assert.strictEqual(rootElement.style.getPropertyValue('--theme-accent-color'), 'rgb(20, 20, 20)');

manager.setArtwork('data:image/png;base64,abc');
assert.strictEqual(
    rootElement.style.getPropertyValue('--theme-artwork-image'),
    'url("data:image/png;base64,abc")'
);

manager.setAccentColor('rgb(12, 34, 56)');
assert.strictEqual(rootElement.style.getPropertyValue('--theme-accent-color'), 'rgb(12, 34, 56)');
assert.strictEqual(appElement.style.getPropertyValue('--theme-accent-color'), 'rgb(12, 34, 56)');

assert.deepStrictEqual(THEME_IDS, ['classic', 'artwork-blur', 'custom-color', 'fluid']);
assert.strictEqual(manager.setCustomColor('invalid'), false);
assert.strictEqual(manager.setCustomColor('#12ABef'), true);
assert.strictEqual(manager.setTheme('custom-color'), 'custom-color');
assert.strictEqual(rootElement.style.getPropertyValue('--theme-accent-color'), '#12abef');
assert.strictEqual(manager.setCustomColor(DEFAULT_CUSTOM_COLOR), true);
assert.strictEqual(rootElement.style.getPropertyValue('--theme-accent-color'), DEFAULT_CUSTOM_COLOR);

let receivedAudioFrame = null;
let disposed = false;
manager.registerTheme({
    id: 'test-audio',
    onAudioFrame(frame) {
        receivedAudioFrame = frame;
    },
    dispose() {
        disposed = true;
    }
});

assert.strictEqual(manager.setTheme('test-audio'), 'test-audio');
const frequencyData = new Uint8Array([0, 128, 255]);
manager.updateAudioFrame(frequencyData);
assert.strictEqual(receivedAudioFrame, frequencyData);

assert.strictEqual(manager.setTheme('classic'), DEFAULT_THEME_ID);
assert.strictEqual(disposed, true);
assert.strictEqual(manager.setTheme('unknown'), DEFAULT_THEME_ID);

let nextFrameId = 0;
const animationFrames = new Map();
const cancelledFrames = [];
const messageListeners = new Map();
const sentMessages = [];
const fluidApp = createElement();
fluidApp.children = [];
fluidApp.clientWidth = 200;
fluidApp.clientHeight = 300;
fluidApp.prepend = (element) => {
    element.parentNode = fluidApp;
    fluidApp.children.unshift(element);
};
fluidApp.querySelectorAll = () => [
    { getBoundingClientRect: () => ({ left: 110, top: 70, width: 80, height: 40 }) },
    { getBoundingClientRect: () => ({ left: 120, top: 120, width: 100, height: 50 }) },
    { getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }) },
    { getBoundingClientRect: () => ({ left: 480, top: 60, width: 280, height: 240 }) },
    {
        computedOpacity: '0',
        getAttribute() { return null; },
        getBoundingClientRect: () => ({ left: 480, top: 60, width: 280, height: 360 })
    },
    {
        getAttribute(name) { return name === 'aria-hidden' ? 'true' : null; },
        getBoundingClientRect: () => ({ left: 480, top: 60, width: 280, height: 420 })
    }
];
fluidApp.getBoundingClientRect = () => ({ left: 100, top: 50, width: 200, height: 300 });
const view = {
    getComputedStyle(element) {
        return {
            display: 'block',
            visibility: 'visible',
            opacity: element.computedOpacity || '1',
            borderTopLeftRadius: '12px'
        };
    },
    requestAnimationFrame(callback) {
        const id = ++nextFrameId;
        animationFrames.set(id, callback);
        return id;
    },
    cancelAnimationFrame(id) {
        cancelledFrames.push(id);
    },
    addEventListener(name, callback) {
        messageListeners.set(name, callback);
    },
    removeEventListener(name, callback) {
        if (messageListeners.get(name) === callback) messageListeners.delete(name);
    }
};
const documentRef = {
    defaultView: view,
    createElement() {
        return {
            style: {},
            clientWidth: 664,
            clientHeight: 534,
            contentWindow: {
                postMessage(message) {
                    sentMessages.push(message);
                }
            },
            remove() {
                this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
                this.parentNode = null;
            }
        };
    }
};
const fluidRoot = createElement();
fluidRoot.ownerDocument = documentRef;
const fluidManager = new ThemeManager({ rootElement: fluidRoot, appElement: fluidApp });
fluidManager.setArtworkPalette(['rgb(220, 30, 40)', 'invalid']);
fluidManager.setTheme('fluid');
fluidManager.updateAudioFrame(new Uint8Array(128).fill(255), true, 0.2);
const fluidFrame = fluidApp.children[0];
assert.strictEqual(fluidFrame.src, 'vendor/webgl-fluid/fluid.html');
assert.strictEqual(fluidFrame.style.width, '664px');
assert.strictEqual(fluidFrame.style.height, '534px');
messageListeners.get('message')({
    source: fluidFrame.contentWindow,
    data: { type: 'fluid-ready' }
});
assert.strictEqual(sentMessages[0].type, 'artwork-palette');
assert.deepStrictEqual(sentMessages[0].palette, ['rgb(220, 30, 40)']);
assert.strictEqual(sentMessages[1].type, 'audio-frame');
assert.strictEqual(sentMessages[1].isPlaying, true);
assert.strictEqual(sentMessages[1].pressure, 0.2);
fluidManager.updateAudioFrame(new Uint8Array(128), false);
assert.strictEqual(sentMessages[2].isPlaying, false);
animationFrames.get(1)(40);
assert.strictEqual(fluidFrame.style.visibility, 'visible');
assert.strictEqual(fluidFrame.style.maskMode, 'alpha');
const maskData = fluidFrame.style.maskImage.match(/^url\("data:image\/svg\+xml,(.*)"\)$/)[1];
const maskSvg = decodeURIComponent(maskData);
assert.strictEqual((maskSvg.match(/<rect /g) || []).length, 3);
assert.ok(maskSvg.includes('width="664" height="534"'));
assert.ok(maskSvg.includes('x="10.0" y="20.0"'));
assert.ok(maskSvg.includes('x="20.0" y="70.0"'));
assert.ok(maskSvg.includes('x="380.0" y="10.0"'));
assert.strictEqual(fluidApp.children.length, 1);
fluidManager.setTheme('classic');
assert.strictEqual(fluidApp.children.length, 0);
assert.strictEqual(cancelledFrames.length, 1);
assert.strictEqual(messageListeners.has('message'), false);

console.log('All theme manager tests passed successfully!');
