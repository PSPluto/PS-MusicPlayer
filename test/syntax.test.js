const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const sourceRoot = path.join(projectRoot, 'src');
const files = [
    'audio-effects.js',
    'crossfade-playback-engine.js',
    'debug-renderer.js',
    'launch.js',
    'locales.js',
    'main.js',
    'renderer.js',
    'song-sorter.js',
    'taskbar.js',
    'theme-manager.js',
    'theme-settings.js',
    'title-formatter.js',
    'ui-managers.js',
    'visualizer.js',
    'vendor/webgl-fluid/fluid-simulation.js'
];

for (const relativePath of files) {
    const basePath = relativePath === 'launch.js' ? projectRoot : sourceRoot;
    const filePath = path.join(basePath, relativePath);
    if (!fs.existsSync(filePath)) {
        throw new Error(`Missing test target: ${relativePath}`);
    }
    execFileSync(process.execPath, ['--check', filePath], { stdio: 'inherit' });
}

console.log(`Syntax check passed for ${files.length} JavaScript files.`);