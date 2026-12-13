const assert = require('assert');
const fs = require('fs');
const path = require('path');

const cssPath = path.join(__dirname, '..', 'src', 'style.css');
const htmlPath = path.join(__dirname, '..', 'src', 'index.html');

const cssContent = fs.readFileSync(cssPath, 'utf-8');
const htmlContent = fs.readFileSync(htmlPath, 'utf-8');

// 1. Verify CSS Table of Contents and Core BEM Blocks exist
const requiredBlocks = [
    'mini-player',
    'progress-container',
    'player-controls',
    'controls-row',
    'playlist',
    'dropdown',
    'context-menu',
    'dialog'
];

requiredBlocks.forEach((block) => {
    assert.ok(
        cssContent.includes(`.${block}`),
        `style.css should include class for block: .${block}`
    );
});

// 2. Verify BEM Elements (Block__Element)
const requiredElements = [
    'mini-player__cover',
    'mini-player__info',
    'mini-player__title-viewport',
    'mini-player__artist-row',
    'progress-container__seek-bar',
    'progress-container__ab-panel',
    'controls-row__expand',
    'controls-row__volume',
    'playlist__header',
    'playlist__tabs',
    'playlist__search',
    'playlist__list',
    'playlist__item',
    'dropdown__item',
    'context-menu__item',
    'dialog__box'
];

requiredElements.forEach((element) => {
    assert.ok(
        cssContent.includes(`.${element}`),
        `style.css should include BEM element: .${element}`
    );
});

// 3. Verify BEM Modifiers (Block--Modifier / Element--Modifier)
const requiredModifiers = [
    'playlist--expanded',
    'playlist__tab--active',
    'playlist__item--playing',
    'dropdown--compact',
    'context-menu--open',
    'dialog__btn--confirm'
];

requiredModifiers.forEach((modifier) => {
    assert.ok(
        cssContent.includes(`.${modifier}`),
        `style.css should include BEM modifier: .${modifier}`
    );
});

// 4. Verify Backward Compatibility Selectors exist
const backwardCompatSelectors = [
    '.mini-player.controls-hidden',
    '.progress-container.ab-open',
    '.volume-wrapper.open',
    '.playlist.expanded',
    '.playlist-tab.active',
    '.playlist li.playing',
    '.dropdown-backdrop',
    '.eq-dropdown.compact'
];

backwardCompatSelectors.forEach((selector) => {
    assert.ok(
        cssContent.includes(selector),
        `style.css should preserve backward-compatible selector: ${selector}`
    );
});

// 5. Verify index.html contains BEM classes
const htmlExpectedClasses = [
    'mini-player__cover',
    'mini-player__info',
    'mini-player__title-viewport',
    'mini-player__artist-row',
    'progress-container__ab-panel',
    'controls-row__expand',
    'controls-row__volume',
    'playlist__header',
    'playlist__tabs',
    'playlist__search',
    'playlist__list',
    'dialog__box'
];

htmlExpectedClasses.forEach((cls) => {
    assert.ok(
        htmlContent.includes(cls),
        `index.html should include BEM class: ${cls}`
    );
});

console.log('All BEM architecture and compatibility tests passed successfully!');
