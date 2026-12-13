const { ipcRenderer } = require('electron');
const { DEFAULT_CUSTOM_COLOR, DEFAULT_THEME_ID, THEME_IDS } = require('./theme-manager');

const form = document.getElementById('theme-form');
const themeSelect = document.getElementById('theme-select');
const colorField = document.getElementById('color-field');
const colorInput = document.getElementById('theme-color');
const description = document.getElementById('theme-description');
const errorMessage = document.getElementById('settings-error');

const descriptions = {
    classic: 'アルバムアートから抽出した色を使う現行テーマです。',
    'artwork-blur': '再生中のジャケット画像をぼかしてアイランドの背景に表示します。',
    'custom-color': '選択した色をアイランドのアクセントカラーに使います。',
    fluid: '再生音の低音・中音・高音に反応して流体のような背景が動きます。'
};

function updateThemeFields() {
    colorField.hidden = themeSelect.value !== 'custom-color';
    description.textContent = descriptions[themeSelect.value] || '';
}

themeSelect.addEventListener('change', updateThemeFields);

form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorMessage.textContent = '';

    try {
        await ipcRenderer.invoke('set-preferences', {
            theme: THEME_IDS.includes(themeSelect.value) ? themeSelect.value : DEFAULT_THEME_ID,
            themeColor: colorInput.value || DEFAULT_CUSTOM_COLOR
        });
        ipcRenderer.send('close-theme-settings');
    } catch (error) {
        errorMessage.textContent = `設定を保存できませんでした: ${error.message}`;
    }
});

document.getElementById('cancel-button').addEventListener('click', () => {
    ipcRenderer.send('close-theme-settings');
});

ipcRenderer.invoke('get-preferences').then((preferences) => {
    if (preferences) {
        themeSelect.value = THEME_IDS.includes(preferences.theme)
            ? preferences.theme
            : DEFAULT_THEME_ID;
        colorInput.value = preferences.themeColor || DEFAULT_CUSTOM_COLOR;
    }
    updateThemeFields();
}).catch((error) => {
    errorMessage.textContent = `設定を読み込めませんでした: ${error.message}`;
});
