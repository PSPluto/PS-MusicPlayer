const DEFAULT_THEME_ID = 'classic';
const DEFAULT_ACCENT_COLOR = 'rgb(20, 20, 20)';
const DEFAULT_CUSTOM_COLOR = '#6c63ff';
const THEME_IDS = Object.freeze([
    DEFAULT_THEME_ID,
    'artwork-blur',
    'custom-color',
    'fluid'
]);

function setArtworkImage(artwork, { rootElement }) {
    const imageValue = artwork
        ? `url(${JSON.stringify(artwork)})`
        : 'none';
    rootElement.style.setProperty('--theme-artwork-image', imageValue);
}

function setAccentColor(color, { rootElement, appElement }) {
    rootElement.style.setProperty('--theme-accent-color', color);
    appElement.style.setProperty('--theme-accent-color', color);
}

function isRgbColor(color) {
    if (typeof color !== 'string') return false;
    const match = color.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);
    return Boolean(match && match.slice(1).every((channel) => Number(channel) <= 255));
}

function createAccentTheme(id, resolveColor = (color) => color) {
    return {
        id,
        onArtworkChange: setArtworkImage,
        onAccentColorChange(color, context) {
            setAccentColor(resolveColor(color, context), context);
        }
    };
}

function createFluidTheme() {
    let frame = null;
    let isReady = false;
    let latestAudioFrame = null;
    let latestAudioPlaying = false;
    let latestAudioPressure = 0;
    let latestAccentColor = DEFAULT_ACCENT_COLOR;
    let latestArtworkPalette = [];
    let maskFrame = null;
    let lastMaskUpdate = 0;
    let lastMaskImage = '';
    let messageHandler = null;

    function updateIslandMask(time, appElement, view) {
        maskFrame = view.requestAnimationFrame((nextTime) => {
            updateIslandMask(nextTime, appElement, view);
        });
        if (time - lastMaskUpdate < 1000 / 30 || !frame) return;
        lastMaskUpdate = time;

        const appBounds = appElement.getBoundingClientRect();
        const width = Math.max(1, frame.clientWidth);
        const height = Math.max(1, frame.clientHeight);
        const shapes = Array.from(appElement.querySelectorAll('.island'))
            .map((island) => {
                const bounds = island.getBoundingClientRect();
                if (!bounds.width || !bounds.height) return null;
                const style = view.getComputedStyle(island);
                const isAriaHidden = island.getAttribute
                    && island.getAttribute('aria-hidden') === 'true';
                const opacity = Number.parseFloat(style.opacity);
                if (style.display === 'none' ||
                    style.visibility === 'hidden' ||
                    isAriaHidden ||
                    (Number.isFinite(opacity) && opacity <= 0.01)) {
                    return null;
                }
                return {
                    x: Math.max(0, bounds.left - appBounds.left),
                    y: Math.max(0, bounds.top - appBounds.top),
                    width: Math.min(width, bounds.width),
                    height: Math.min(height, bounds.height),
                    radius: Math.max(0, parseFloat(style.borderTopLeftRadius) || 0)
                };
            })
            .filter(Boolean);

        if (shapes.length === 0) {
            frame.style.visibility = 'hidden';
            return;
        }

        const rectangles = shapes.map(({ x, y, width: shapeWidth, height: shapeHeight, radius }) =>
            `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${shapeWidth.toFixed(1)}" height="${shapeHeight.toFixed(1)}" rx="${radius.toFixed(1)}" fill="white"/>`
        ).join('');
        const maskSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${rectangles}</svg>`;
        const maskImage = `url("data:image/svg+xml,${encodeURIComponent(maskSvg)}")`;
        if (maskImage !== lastMaskImage) {
            frame.style.maskImage = maskImage;
            frame.style.webkitMaskImage = maskImage;
            frame.style.maskMode = 'alpha';
            lastMaskImage = maskImage;
        }
        frame.style.visibility = 'visible';
    }

    function sendLatestAudioFrame() {
        if (!isReady || !frame || !latestAudioFrame) return;
        frame.contentWindow.postMessage({
            type: 'audio-frame',
            frequencyData: latestAudioFrame,
            pressure: latestAudioPressure,
            isPlaying: latestAudioPlaying,
            accentColor: latestAccentColor
        }, '*');
    }

    function sendLatestArtworkPalette() {
        if (!isReady || !frame) return;
        frame.contentWindow.postMessage({
            type: 'artwork-palette',
            palette: latestArtworkPalette
        }, '*');
    }

    return {
        id: 'fluid',
        apply({ appElement, documentRef }) {
            if (!documentRef || !documentRef.defaultView) {
                throw new Error('Fluid theme requires a browser document');
            }
            const view = documentRef.defaultView;
            frame = documentRef.createElement('iframe');
            frame.className = 'fluid-simulation-frame';
            frame.title = 'Audio-reactive fluid simulation';
            frame.style.display = 'block';
            frame.style.visibility = 'hidden';
            frame.style.width = '664px';
            frame.style.height = '534px';
            frame.src = 'vendor/webgl-fluid/fluid.html';
            appElement.prepend(frame);

            messageHandler = (event) => {
                if (!frame || event.source !== frame.contentWindow) return;
                if (event.data && event.data.type === 'fluid-ready') {
                    isReady = true;
                    sendLatestArtworkPalette();
                    sendLatestAudioFrame();
                } else if (event.data && event.data.type === 'fluid-error') {
                    console.warn('[Theme] Fluid simulation unavailable:', event.data.message);
                }
            };
            view.addEventListener('message', messageHandler);
            maskFrame = view.requestAnimationFrame((time) => {
                updateIslandMask(time, appElement, view);
            });
        },
        onAccentColorChange(color, context) {
            latestAccentColor = color;
            setAccentColor(color, context);
            sendLatestAudioFrame();
        },
        onPaletteChange(palette) {
            latestArtworkPalette = palette;
            sendLatestArtworkPalette();
        },
        onAudioFrame(frequencyData, context, isPlaying, pressure) {
            latestAudioFrame = frequencyData && typeof frequencyData.slice === 'function'
                ? Array.from(frequencyData)
                : null;
            if (typeof isPlaying === 'boolean') latestAudioPlaying = isPlaying;
            if (Number.isFinite(pressure)) latestAudioPressure = pressure;
            sendLatestAudioFrame();
        },
        dispose({ appElement, documentRef }) {
            const view = documentRef.defaultView;
            if (maskFrame !== null) view.cancelAnimationFrame(maskFrame);
            if (messageHandler) view.removeEventListener('message', messageHandler);
            if (frame && frame.parentNode === appElement) frame.remove();
            frame = null;
            isReady = false;
            latestAudioFrame = null;
            latestAudioPlaying = false;
            latestAudioPressure = 0;
            latestArtworkPalette = [];
            maskFrame = null;
            messageHandler = null;
            lastMaskUpdate = 0;
            lastMaskImage = '';
        }
    };
}

class ThemeManager {
    constructor({ rootElement, appElement }) {
        if (!rootElement || !appElement) {
            throw new TypeError('ThemeManager requires rootElement and appElement');
        }

        this.context = {
            rootElement,
            appElement,
            documentRef: rootElement.ownerDocument
        };
        this.themes = new Map();
        this.activeTheme = null;
        this.artwork = null;
        this.artworkPalette = [];
        this.accentColor = DEFAULT_ACCENT_COLOR;
        this.customColor = DEFAULT_CUSTOM_COLOR;
        this.context.customColor = this.customColor;

        this.registerTheme(createAccentTheme(DEFAULT_THEME_ID));
        this.registerTheme(createAccentTheme('artwork-blur'));
        this.registerTheme(createAccentTheme('custom-color', (_color, context) => context.customColor));
        this.registerTheme(createFluidTheme());
        this.setTheme(DEFAULT_THEME_ID);
    }

    registerTheme(theme) {
        if (!theme || typeof theme.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(theme.id)) {
            throw new TypeError('Theme must have a valid id');
        }
        if (this.themes.has(theme.id)) {
            throw new Error(`Theme is already registered: ${theme.id}`);
        }
        this.themes.set(theme.id, theme);
    }

    setTheme(themeId) {
        const nextTheme = this.themes.get(themeId) || this.themes.get(DEFAULT_THEME_ID);
        if (this.activeTheme === nextTheme) return nextTheme.id;

        if (this.activeTheme && typeof this.activeTheme.dispose === 'function') {
            this.activeTheme.dispose(this.context);
        }

        this.activeTheme = nextTheme;
        this.context.rootElement.dataset.theme = nextTheme.id;
        this.context.appElement.dataset.theme = nextTheme.id;

        if (typeof nextTheme.apply === 'function') {
            nextTheme.apply(this.context);
        }
        this.activeTheme.onArtworkChange?.(this.artwork, this.context);
        this.activeTheme.onAccentColorChange?.(this.accentColor, this.context);
        this.activeTheme.onPaletteChange?.(this.artworkPalette, this.context);
        return nextTheme.id;
    }

    setArtwork(artwork) {
        this.artwork = typeof artwork === 'string' && artwork ? artwork : null;
        this.activeTheme.onArtworkChange?.(this.artwork, this.context);
    }

    setArtworkPalette(palette) {
        this.artworkPalette = Array.isArray(palette)
            ? palette.filter(isRgbColor).slice(0, 5)
            : [];
        this.activeTheme.onPaletteChange?.(this.artworkPalette, this.context);
    }

    setAccentColor(color) {
        this.accentColor = typeof color === 'string' && color
            ? color
            : DEFAULT_ACCENT_COLOR;
        this.activeTheme.onAccentColorChange?.(this.accentColor, this.context);
    }

    setCustomColor(color) {
        if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return false;
        this.customColor = color.toLowerCase();
        this.context.customColor = this.customColor;
        if (this.activeTheme.id === 'custom-color') {
            this.activeTheme.onAccentColorChange?.(this.accentColor, this.context);
        }
        return true;
    }

    updateAudioFrame(frequencyData, isPlaying, pressure) {
        this.activeTheme.onAudioFrame?.(frequencyData, this.context, isPlaying, pressure);
    }
}

module.exports = {
    DEFAULT_THEME_ID,
    DEFAULT_CUSTOM_COLOR,
    THEME_IDS,
    ThemeManager
};
