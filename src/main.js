const { app, BrowserWindow, ipcMain, screen, dialog, Tray, Menu, nativeImage, protocol } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn, execFile, execFileSync } = require('child_process');
const mm = require('music-metadata');
const { DEFAULT_THEME_ID, DEFAULT_CUSTOM_COLOR, THEME_IDS } = require('./theme-manager');

const APP_ROOT = path.resolve(__dirname, '..');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'sox',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
  }
]);

let soxPath = null;

function findSox() {
  if (soxPath !== null) return soxPath;

  const configuredPath = process.env.SOX_PATH;
  if (configuredPath && fs.existsSync(configuredPath)) {
    soxPath = configuredPath;
    return soxPath;
  }

  try {
    soxPath = execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', ['sox'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).split(/\r?\n/)[0].trim() || false;
  } catch (e) {
    soxPath = false;
  }
  return soxPath;
}

function registerSoxProtocol() {
  protocol.handle('sox', async (request) => {
    const executable = findSox();
    if (!executable) {
      return new Response('SoX is not installed', { status: 404 });
    }

    const requestUrl = new URL(request.url);
    const inputPath = requestUrl.searchParams.get('path');
    const requestedRate = Number(requestUrl.searchParams.get('rate'));
    const sampleRate = Number.isInteger(requestedRate) && requestedRate >= 8000 && requestedRate <= 384000
      ? requestedRate
      : 48000;

    if (!inputPath || !fs.existsSync(inputPath)) {
      return new Response('Audio file not found', { status: 404 });
    }

    const sox = spawn(executable, [inputPath, '-t', 'wav', '-', 'rate', '-v', String(sampleRate)], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    sox.stderr.on('data', (chunk) => console.warn(`[SoX] ${chunk.toString().trim()}`));

    let isClosed = false;
    const stream = new ReadableStream({
      start(controller) {
        const closeWithError = (error) => {
          if (isClosed) return;
          isClosed = true;
          controller.error(error);
        };

        sox.stdout.on('data', (chunk) => {
          if (!isClosed) controller.enqueue(new Uint8Array(chunk));
        });
        sox.stdout.on('end', () => {
          if (isClosed) return;
          isClosed = true;
          controller.close();
        });
        sox.stdout.on('error', closeWithError);
        sox.on('error', closeWithError);

        sox.once('close', () => {
          if (isClosed) return;
          isClosed = true;
          controller.close();
        });
      },
      cancel() {
        isClosed = true;
        if (!sox.killed) sox.kill();
      }
    });

    return new Response(stream, {
      headers: { 'Content-Type': 'audio/wav' }
    });
  });
}

// Win32 API via koffi for reading taskbar auto-hide and visibility state
let koffi = null;
let _koffiReady = false;
let _SHAppBarMessage = null;
let _APPBARDATA = null;
let _GetDesktopWindow = null;
let _FindWindow = null;
let _FindWindowEx = null;
let _IsWindowVisible = null;
let _GetWindowRect = null;
let _RECT = null;
let _rectBuffer = null;
let _GetSystemMetrics = null;
let isWidgetVisible = false;
let WinEventProc = null;
let _SetWinEventHook = null;
const EVENT_OBJECT_LOCATIONCHANGE = 0x800B;
const WINEVENT_OUTOFCONTEXT = 0x0000;

let user32 = null;
const SetWindowPos = null;


let _SetWindowPos = null;
let _GetWindowLongPtr = null;
let _SetWindowLongPtr = null;
let _SetWindowBand = null;

const HWND_TOPMOST = -1;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_NOACTIVATE = 0x0010;
const SWP_FRAMECHANGED = 0x0020;

const GWL_EXSTYLE = -20;
const WS_EX_TOOLWINDOW = 0x00000080;
const WS_EX_TOPMOST = 0x00000008;
const WS_EX_NOACTIVATE = 0x08000000; // フォーカスを奪わずに最前面化

const ZBID_UIACCESS = 2;
const ZBID_SYSTEM_TOOLS = 11;
const ZBID_POPUPS = 14;

try {
  koffi = require('koffi');
  const shell32 = koffi.load('shell32.dll');
  user32 = koffi.load('user32.dll');

  WinEventProc = koffi.proto('void __stdcall WinEventProc(int64 hWinEventHook, uint32 event, int64 hwnd, int32 idObject, int32 idChild, uint32 dwEventThread, uint32 dwmsEventTime)');
  _SetWinEventHook = user32.func('int64 __stdcall SetWinEventHook(uint32 eventMin, uint32 eventMax, int64 hmodWinEventProc, WinEventProc *pfnWinEventProc, uint32 idProcess, uint32 idThread, uint32 dwFlags)');
  _SetWindowPos = user32.func('bool __stdcall SetWindowPos(int64 hWnd, int64 hWndInsertAfter, int x, int y, int cx, int cy, uint32 uFlags)');

  try {
    _SetWindowBand = user32.func('bool __stdcall SetWindowBand(int64 hWnd, int64 hwndInsertAfter, uint32 dwBand)');
  } catch (e) { }

  try {
    _GetWindowLongPtr = user32.func('int64 __stdcall GetWindowLongPtrW(int64 hWnd, int nIndex)');
    _SetWindowLongPtr = user32.func('int64 __stdcall SetWindowLongPtrW(int64 hWnd, int nIndex, int64 dwNewLong)');
  } catch (e) {
    try {
      _GetWindowLongPtr = user32.func('int32 __stdcall GetWindowLongW(int64 hWnd, int nIndex)');
      _SetWindowLongPtr = user32.func('int32 __stdcall SetWindowLongW(int64 hWnd, int nIndex, int32 dwNewLong)');
    } catch (e2) { }
  }

  _RECT = koffi.struct('RECT_tb', {
    left: 'int32', top: 'int32', right: 'int32', bottom: 'int32'
  });
  // new _RECT() はやめて、毎回プレーンオブジェクトを作る
  _APPBARDATA = koffi.struct('APPBARDATA_tb', {
    cbSize: 'uint32',
    hWnd: 'int64',
    uCallbackMessage: 'uint32',
    uEdge: 'uint32',
    rc: _RECT,
    lParam: 'int64'
  });

  _SHAppBarMessage = shell32.func('uint64 __stdcall SHAppBarMessage(uint32 dwMessage, APPBARDATA_tb *pData)');
  _GetDesktopWindow = user32.func('int64 __stdcall GetDesktopWindow()');
  _FindWindow = user32.func('int64 __stdcall FindWindowW(char16* lpClassName, char16* lpWindowName)');
  _FindWindowEx = user32.func('int64 __stdcall FindWindowExW(int64 hWndParent, int64 hWndChildAfter, char16* lpszClass, char16* lpszWindow)');
  _IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(int64 hWnd)');
  _GetSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int nIndex)');

  // _Out_ を付けて出力パラメータとして宣言する
  _GetWindowRect = user32.func('bool __stdcall GetWindowRect(int64 hWnd, _Out_ RECT_tb *lpRect)');

  _koffiReady = true;
  console.log('[koffi] Win32 APIs loaded successfully');
} catch (e) {
  console.warn('[koffi] Failed to load Win32 APIs, falling back to workArea heuristic:', e.message);
}

function forceTopmost(window) {
  if (!_koffiReady || !_SetWindowPos || !window || window.isDestroyed()) return;
  try {
    const hwnd = window.getNativeWindowHandle().readBigInt64LE(0);

    // uiAccess="true" 特権を持つ TrayLocator.exe 経由で HWND の Z-Order Band を ZBID_UIACCESS (スタートメニューの上) へ昇格
    try {
      if (fs.existsSync(trayLocatorExePath)) {
        execFile(trayLocatorExePath, [hwnd.toString()]);
      }
    } catch (e) { }

    // Windows 8/10/11 の非公開 API SetWindowBand で ZBID_POPUPS (14) または ZBID_UIACCESS (2) に限定設定
    if (_SetWindowBand) {
      try {
        _SetWindowBand(hwnd, HWND_TOPMOST, ZBID_POPUPS);
      } catch (e1) {
        try { _SetWindowBand(hwnd, HWND_TOPMOST, ZBID_UIACCESS); } catch (e2) { }
      }
    }

    // WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_NOACTIVATE を拡張スタイルに強制追加
    if (_GetWindowLongPtr && _SetWindowLongPtr) {
      const exStyle = Number(_GetWindowLongPtr(hwnd, GWL_EXSTYLE));
      const newExStyle = exStyle | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE;
      _SetWindowLongPtr(hwnd, GWL_EXSTYLE, newExStyle);
    }

    // Electron API の表示レベルも 'screen-saver' を指定
    if (typeof window.setAlwaysOnTop === 'function') {
      window.setAlwaysOnTop(true, 'screen-saver');
    }

    // SWP_FRAMECHANGED と共に SetWindowPos で反映
    _SetWindowPos(
      hwnd,
      HWND_TOPMOST,
      0, 0, 0, 0,
      SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED
    );
  } catch (e) {
    console.error('[forceTopmost] error:', e.message);
  }
}

function getTaskbarHwnd() {
  if (!_koffiReady || !_FindWindow) {
    return 0;
  }

  try {
    // char16* 型の null は null で渡す (0 は不可)
    return Number(_FindWindow('Shell_TrayWnd', null));
  } catch (e) {
    return 0;
  }
}

function isTaskbarAutoHide() {
  if (!_koffiReady || !_SHAppBarMessage || !_APPBARDATA) {
    const { bounds, workArea } = screen.getPrimaryDisplay();
    return (bounds.height - workArea.height) <= 10;
  }

  try {
    const hwnd = getTaskbarHwnd();
    if (!hwnd) {
      return false;
    }

    const data = {
      cbSize: koffi.sizeof(_APPBARDATA),
      hWnd: hwnd,
      uCallbackMessage: 0,
      uEdge: 0,
      rc: { left: 0, top: 0, right: 0, bottom: 0 },
      lParam: 0
    };
    const state = Number(_SHAppBarMessage(4, data)); // ABM_GETSTATE = 4
    return (state & 0x1) !== 0; // ABS_AUTOHIDE = 0x0001
  } catch (e) {
    const { bounds, workArea } = screen.getPrimaryDisplay();
    return (bounds.height - workArea.height) <= 10;
  }
}

function getTaskbarRect() {
  if (!_koffiReady || !_FindWindow || !_GetWindowRect) {
    return null;
  }

  try {
    const hwnd = getTaskbarHwnd();
    if (!hwnd) {
      return null;
    }

    // プレーンオブジェクトを毎回新規作成して渡す
    const rect = { left: 0, top: 0, right: 0, bottom: 0 };
    const ok = Boolean(_GetWindowRect(hwnd, rect));
    if (!ok) {
      return null;
    }

    return rect; // _Out_ 指定により、koffiが自動で値を書き戻してくれる
  } catch (e) {
    console.error('[taskbar] getTaskbarRect error:', e.message);
    return null;
  }
}

const trayLocatorExePath = path.join(APP_ROOT, 'TrayLocator', 'bin', 'Release', 'net10.0-windows', 'TrayLocator.exe');

let lastTaskbarX = null;
let lastTaskbarY = null;
let lastUiaFetchTime = 0;
let cachedUiaLeftX = null;

// UI Automation (TrayLocator.exe) 経由でトレイの最左端 X 座標 (物理ピクセル) を取得
function getTrayLeftXFromUIA() {
  const now = Date.now();
  // 150ms の高速応答でトレイ連打・伸縮時にも即座に追従
  if (now - lastUiaFetchTime < 150 && cachedUiaLeftX !== null) {
    return cachedUiaLeftX;
  }
  try {
    if (fs.existsSync(trayLocatorExePath)) {
      const output = execFileSync(trayLocatorExePath, { timeout: 300, encoding: 'utf8' }).trim();
      const val = parseInt(output, 10);
      if (!isNaN(val) && val > 300) {
        cachedUiaLeftX = val;
        lastUiaFetchTime = now;
        return val;
      }
    }
  } catch (e) {
    // ignore
  }
  return cachedUiaLeftX;
}

// システムトレイ(TrayNotifyWnd)のrectを返す。
// 取得できた場合: { left, top, right, bottom } (物理ピクセル)
// 取得できない場合: null
function getTrayNotifyRect() {
  if (!_koffiReady || !_FindWindow || !_FindWindowEx || !_GetWindowRect) {
    return null;
  }

  try {
    const trayHwnd = getTaskbarHwnd();
    if (!trayHwnd) return null;

    const notifyHwnd = Number(_FindWindowEx(trayHwnd, 0, 'TrayNotifyWnd', null));
    if (!notifyHwnd) return null;

    const rect = { left: 0, top: 0, right: 0, bottom: 0 };
    const ok = Boolean(_GetWindowRect(notifyHwnd, rect));
    if (!ok) return null;

    return rect;
  } catch (e) {
    console.error('[taskbar] getTrayNotifyRect error:', e.message);
    return null;
  }
}

function isTaskbarVisible() {
  const SM_CXSCREEN = 0;
  const SM_CYSCREEN = 1;

  if (!_koffiReady || !_GetWindowRect || !_GetSystemMetrics) {
    return true; // Assume visible if koffi not ready
  }

  try {
    const rect = getTaskbarRect();
    if (!rect) {
      return true;
    }

    const screenW = _GetSystemMetrics(SM_CXSCREEN);
    const screenH = _GetSystemMetrics(SM_CYSCREEN);

    // モニター表示領域 (0,0,screenW,screenH) とタスクバーrectの重なりを計算
    const overlapW = Math.min(rect.right, screenW) - Math.max(rect.left, 0);
    const overlapH = Math.min(rect.bottom, screenH) - Math.max(rect.top, 0);

    const rectW = rect.right - rect.left;
    const rectH = rect.bottom - rect.top;

    // タスクバーの向き（横長=下/上固定、縦長=左/右固定）を判定し、
    // 画面内にどれだけ「厚み」が残っているかを見る
    const isHorizontal = rectW >= rectH;
    const visibleThickness = isHorizontal ? overlapH : overlapW;

    const HIDDEN_THRESHOLD = 10; // 画面内に残っている厚みが10px未満なら隠れている
    const isHidden = visibleThickness < HIDDEN_THRESHOLD;

    return !isHidden;
  } catch (e) {
    console.error('[taskbar] isTaskbarVisible error:', e.message);
    return true;
  }
}

let mainWindow;
let visualizerWindow;
let isMainWindowAlwaysOnTop = false;
let taskbarProcess = null;
let taskbarRestartTimer = null;
let tray = null;
let savedWindowHeight = 210;
let contextMenuExpanded = false;
let contextMenuExpandedWidth = 380;
let contextMenuExpandedHeight = 210;
let sideMenuExpanded = false;
let sideMenuHeight = 310;
let lastVisualizerColor = 'rgb(20, 20, 20)';
let currentTrackData = null;
let autoHideTimer = null;

const MENU_GAP = 8;
const SHADOW_BLEED = 8; // matches island box-shadow blur radius

function createWindow() {
  const { width: screenWidth, height: screenHeight } = screen.getPrimaryDisplay().workAreaSize;

  mainWindow = new BrowserWindow({
    width: 380,
    height: 210,
    minWidth: 380,
    maxWidth: 380,
    minHeight: 210,
    maxHeight: 210,
    x: screenWidth - 400,
    y: screenHeight - 250,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: false,
    resizable: true,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  if (taskbarProcess) {
    try {
      const handleBuf = mainWindow.getNativeWindowHandle();
      const hwndVal = handleBuf.length >= 8 ? handleBuf.readBigInt64LE(0).toString() : handleBuf.readInt32LE(0).toString();
      sendToTaskbarWidget({ cmd: 'set-main-hwnd', hwnd: hwndVal });
    } catch (err) { }
  }

  // Hide to tray instead of closing/minimizing
  mainWindow.on('minimize', (e) => {
    e.preventDefault();
    if (mainWindow) mainWindow.hide();
    if (visualizerWindow) visualizerWindow.hide();
  });

  mainWindow.on('close', (e) => {
    if (!app.isQuiting) {
      e.preventDefault();
      if (mainWindow) mainWindow.hide();
      if (visualizerWindow) visualizerWindow.hide();
    }
  });
  // mainWindow.webContents.openDevTools({ mode: 'detach' });
  mainWindow.on('closed', () => {
    mainWindow = null;
    // If visualizer exists, close it when main window is closed
    if (visualizerWindow && !visualizerWindow.isDestroyed()) {
      try { visualizerWindow.close(); } catch (e) { visualizerWindow = null; }
      visualizerWindow = null;
    }
    // If taskbar widget process exists, close it when main window is closed
    if (taskbarProcess) {
      sendToTaskbarWidget({ cmd: 'quit' });
      taskbarProcess = null;
    }
    if (autoHideTimer) {
      clearInterval(autoHideTimer);
      autoHideTimer = null;
    }
  });
}

function createVisualizerWindow() {
  if (visualizerWindow && !visualizerWindow.isDestroyed()) {
    return visualizerWindow;
  }

  const { width: screenWidth, height: screenHeight } = screen.getPrimaryDisplay().workAreaSize;

  visualizerWindow = new BrowserWindow({
    width: 220,
    height: 120,
    // 位置
    x: 40,
    y: screenHeight - 200,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    alwaysOnTop: true,
    resizable: true,
    movable: true,
    minWidth: 220,
    minHeight: 120,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
    show: false,
  });

  visualizerWindow.loadFile(path.join(__dirname, 'visualizer.html'));
  visualizerWindow.setMenuBarVisibility(false);
  visualizerWindow.setAlwaysOnTop(true, 'screen-saver');

  visualizerWindow.webContents.on('did-finish-load', () => {
    if (lastVisualizerColor) {
      visualizerWindow.webContents.send('visualizer-color', lastVisualizerColor);
    }
    if (visualizerWindow && !visualizerWindow.isDestroyed() && visualizerWindow.isVisible()) {
      visualizerWindow.show();
      visualizerWindow.focus();
    }
  });

  visualizerWindow.on('closed', () => {
    visualizerWindow = null;
  });
  return visualizerWindow;
}

function syncStateToTaskbarWidget() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      const handleBuf = mainWindow.getNativeWindowHandle();
      const hwndVal = handleBuf.length >= 8 ? handleBuf.readBigInt64LE(0).toString() : handleBuf.readInt32LE(0).toString();
      sendToTaskbarWidget({
        cmd: 'set-main-hwnd',
        hwnd: hwndVal
      });
    } catch (err) { }
  }

  if (currentTrackData) {
    sendToTaskbarWidget({
      cmd: 'update-track',
      title: currentTrackData.title || '',
      artist: currentTrackData.artist || '',
      album: currentTrackData.album || '',
      albumArtist: currentTrackData.albumArtist || '',
      trackNumber: currentTrackData.trackNumber || 0,
      albumTrackCount: currentTrackData.albumTrackCount || 0,
      genres: currentTrackData.genres || '',
      picture: currentTrackData.picture || '',
      duration: currentTrackData.duration || 0,
      isPlaying: !!currentTrackData.isPlaying
    });
  }
  if (lastVisualizerColor) {
    sendToTaskbarWidget({
      cmd: 'visualizer-color',
      color: lastVisualizerColor
    });
  }
}

function spawnTaskbarWidget() {
  if (app.isQuiting) return;

  const exePath = path.join(APP_ROOT, 'TaskbarWidget', 'TaskbarWidget.exe');
  if (!fs.existsSync(exePath)) {
    console.warn('[TaskbarWidget] Native binary not found at:', exePath);
    return;
  }

  // 既にプロセスが正常に稼働中の場合は再二重起動しない
  if (taskbarProcess && !taskbarProcess.killed && taskbarProcess.exitCode === null) {
    return;
  }

  try {
    taskbarProcess = spawn(exePath, [], {
      stdio: ['pipe', 'pipe', 'inherit'],
      windowsHide: false
    });

    let stdoutBuffer = '';
    taskbarProcess.stdout.on('data', (data) => {
      stdoutBuffer += data.toString('utf8');
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line.trim());
          if (msg.event === 'taskbar-control') {
            handleTaskbarControl(msg.action);
          }
        } catch (e) { }
      }
    });

    taskbarProcess.on('exit', (code) => {
      console.log('[TaskbarWidget] Process exited with code:', code);
      taskbarProcess = null;

      // オートヒーリング（自己回復）：アプリ終了時以外に意図せず終了した場合、自動で再起動
      if (!app.isQuiting) {
        if (taskbarRestartTimer) clearTimeout(taskbarRestartTimer);
        taskbarRestartTimer = setTimeout(() => {
          if (!app.isQuiting) {
            console.log('[TaskbarWidget] Auto-recovering taskbar widget process...');
            spawnTaskbarWidget();
          }
        }, 1200);
      }
    });

    taskbarProcess.on('error', (err) => {
      console.error('[TaskbarWidget] Process error:', err);
    });

    // 起動直後と少し初期化が進んだタイミングで最新状態を同期
    syncStateToTaskbarWidget();
    setTimeout(() => syncStateToTaskbarWidget(), 150);
    setTimeout(() => syncStateToTaskbarWidget(), 600);
  } catch (e) {
    console.error('[TaskbarWidget] Spawn error:', e);
  }
}

function sendToTaskbarWidget(obj) {
  if (app.isQuiting) return;

  if (!taskbarProcess || taskbarProcess.killed || taskbarProcess.exitCode !== null) {
    spawnTaskbarWidget();
  }

  if (taskbarProcess && taskbarProcess.stdin && !taskbarProcess.stdin.destroyed) {
    try {
      taskbarProcess.stdin.write(JSON.stringify(obj) + '\n');
    } catch (e) {
      console.error('[TaskbarWidget] Stdin write error:', e);
    }
  }
}

function bringMainWindowToFront() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.focus();
  mainWindow.moveTop();
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(isMainWindowAlwaysOnTop, 'screen-saver');
    }
  }, 120);
}

function handleTaskbarControl(action) {
  if (action === 'toggle-main-window') {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isVisible() && mainWindow.isFocused()) {
        mainWindow.hide();
        if (visualizerWindow && !visualizerWindow.isDestroyed()) {
          visualizerWindow.hide();
        }
      } else {
        bringMainWindowToFront();
        if (visualizerWindow && !visualizerWindow.isDestroyed() && visualizerWindow.isVisible()) {
          visualizerWindow.show();
        }
      }
    } else {
      createWindow();
    }
  } else {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('taskbar-control', action);
    }
  }
}

function toggleVisualizerWindow() {
  if (!visualizerWindow || visualizerWindow.isDestroyed()) {
    createVisualizerWindow();
  }

  if (visualizerWindow.isVisible()) {
    visualizerWindow.hide();
    return false;
  }

  visualizerWindow.show();
  visualizerWindow.focus();
  return true;
}

ipcMain.handle('toggle-visualizer', () => toggleVisualizerWindow());

const PREFERENCES_PATH = path.join(APP_ROOT, 'preferences.json');
const DEFAULT_PREFERENCES = {
  crossfade: true,
  crossfadeDuration: 10.0,
  gapless: true,
  theme: DEFAULT_THEME_ID,
  themeColor: DEFAULT_CUSTOM_COLOR
};

function normalizePreferences(preferences) {
  const normalized = { ...DEFAULT_PREFERENCES, ...preferences };
  if (!THEME_IDS.includes(normalized.theme)) {
    normalized.theme = DEFAULT_THEME_ID;
  }
  if (typeof normalized.themeColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(normalized.themeColor)) {
    normalized.themeColor = DEFAULT_CUSTOM_COLOR;
  }
  return normalized;
}

function getPreferences() {
  try {
    if (fs.existsSync(PREFERENCES_PATH)) {
      const data = fs.readFileSync(PREFERENCES_PATH, 'utf8');
      const parsed = JSON.parse(data);
      return normalizePreferences(parsed);
    }
  } catch (e) {
    console.error('[Preferences] Error reading preferences.json:', e);
  }
  return normalizePreferences({});
}

function updatePreferences(newPartial) {
  const merged = normalizePreferences({ ...getPreferences(), ...newPartial });
  try {
    fs.writeFileSync(PREFERENCES_PATH, JSON.stringify(merged, null, 2), 'utf8');
  } catch (e) {
    console.error('[Preferences] Error saving preferences.json:', e);
  }
  return merged;
}

function updatePreferencesAndNotify(partial) {
  const updated = updatePreferences(partial);
  if (typeof updateTrayMenu === 'function') updateTrayMenu();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('preferences-updated', updated);
  }
  return updated;
}

let updateTrayMenu = null;
let debugWindow = null;
let themeSettingsWindow = null;

function createDebugWindow() {
  if (debugWindow && !debugWindow.isDestroyed()) {
    debugWindow.focus();
    return;
  }
  debugWindow = new BrowserWindow({
    width: 400,
    height: 680,
    minWidth: 360,
    minHeight: 400,
    title: '🛠 Debug Monitor',
    frame: false,
    transparent: false,
    resizable: true,
    alwaysOnTop: true,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });
  debugWindow.loadFile(path.join(__dirname, 'debug.html'));
  // debug-window-opened は debug-window-ready 受信後に送る（タイミング問題回避）
  debugWindow.on('closed', () => {
    debugWindow = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('debug-window-closed');
    }
  });
}

function createThemeSettingsWindow() {
  if (themeSettingsWindow && !themeSettingsWindow.isDestroyed()) {
    themeSettingsWindow.focus();
    return;
  }

  themeSettingsWindow = new BrowserWindow({
    width: 380,
    height: 360,
    resizable: false,
    title: 'テーマ設定',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });
  themeSettingsWindow.loadFile(path.join(__dirname, 'theme-settings.html'));
  themeSettingsWindow.on('closed', () => {
    themeSettingsWindow = null;
  });
}

ipcMain.on('close-theme-settings', () => {
  if (themeSettingsWindow && !themeSettingsWindow.isDestroyed()) {
    themeSettingsWindow.close();
  }
});

ipcMain.handle('open-debug-window', () => createDebugWindow());
ipcMain.on('close-debug-window', () => {
  if (debugWindow && !debugWindow.isDestroyed()) debugWindow.close();
});

// renderer.js からのデバッグ状態を debug window に中継
ipcMain.on('debug-state', (event, state) => {
  if (debugWindow && !debugWindow.isDestroyed()) {
    debugWindow.webContents.send('debug-update', state);
  }
});
ipcMain.on('debug-log-entry', (event, msg, type) => {
  if (debugWindow && !debugWindow.isDestroyed()) {
    debugWindow.webContents.send('debug-log', msg, type);
  }
});
// debug.html の DOMContentLoaded 後に renderer へ最新 state をリクエスト＋高頻度ループ開始
ipcMain.on('debug-window-ready', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    // ① 最新 state を即座に要求
    mainWindow.webContents.send('debug-request-state');
    // ② 高頻度 RAF ループを開始
    mainWindow.webContents.send('debug-window-opened');
  }
});

ipcMain.handle('get-preferences', () => getPreferences());
ipcMain.handle('set-preferences', (event, partial) => {
  return updatePreferencesAndNotify(partial);
});

function createTray() {
  const assetsDir = path.join(__dirname, 'assets');
  const candidates = ['taskicon.png', 'Fav_Icon.svg'];
  let iconPath = null;
  try {
    const files = fs.readdirSync(assetsDir);
    for (const c of candidates) {
      const found = files.find(f => f.toLowerCase() === c.toLowerCase());
      if (found) { iconPath = path.join(assetsDir, found); break; }
    }
  } catch (e) {
    iconPath = null;
  }

  let trayIcon = nativeImage.createEmpty();
  if (iconPath) {
    try {
      const stat = fs.statSync(iconPath);
      if (stat && stat.isFile()) {
        trayIcon = nativeImage.createFromPath(iconPath);
        if (!trayIcon || trayIcon.isEmpty()) {
          const buf = fs.readFileSync(iconPath);
          trayIcon = nativeImage.createFromBuffer(Buffer.from(buf));
        }
        try { trayIcon = trayIcon.resize({ width: 16, height: 16 }); } catch (e) { }
      }
    } catch (e) {
      trayIcon = nativeImage.createEmpty();
    }
  }

  tray = new Tray(trayIcon);

  updateTrayMenu = () => {
    if (!tray || tray.isDestroyed()) return;
    const currentPrefs = getPreferences();
    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Show',
        click: () => {
          if (mainWindow) {
            bringMainWindowToFront();
          } else {
            createWindow();
          }
        }
      },
      {
        label: 'Hide',
        click: () => {
          if (mainWindow) mainWindow.hide();
        }
      },
      {
        label: 'Toggle Visualizer',
        click: () => {
          toggleVisualizerWindow();
        }
      },
      { type: 'separator' },
      {
        label: '設定',
        submenu: [
          {
            label: 'クロスフェード再生',
            type: 'checkbox',
            checked: Boolean(currentPrefs.crossfade),
            click: (menuItem) => {
              const updated = updatePreferences({ crossfade: menuItem.checked });
              updateTrayMenu();
              if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('preferences-updated', updated);
              }
            }
          },
          {
            label: 'ギャップレス再生（末尾無音カット）',
            type: 'checkbox',
            checked: Boolean(currentPrefs.gapless),
            click: (menuItem) => {
              const updated = updatePreferences({ gapless: menuItem.checked });
              updateTrayMenu();
              if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('preferences-updated', updated);
              }
            }
          },
          { type: 'separator' },
          {
            label: 'テーマ',
            submenu: [
              {
                label: '現行テーマ',
                type: 'radio',
                checked: currentPrefs.theme === 'classic',
                click: () => updatePreferencesAndNotify({ theme: 'classic' })
              },
              {
                label: 'ジャケット画像をぼかす',
                type: 'radio',
                checked: currentPrefs.theme === 'artwork-blur',
                click: () => updatePreferencesAndNotify({ theme: 'artwork-blur' })
              },
              {
                label: 'カスタムカラー',
                type: 'radio',
                checked: currentPrefs.theme === 'custom-color',
                click: () => updatePreferencesAndNotify({ theme: 'custom-color' })
              },
              {
                label: '音楽連動の流体',
                type: 'radio',
                checked: currentPrefs.theme === 'fluid',
                click: () => updatePreferencesAndNotify({ theme: 'fluid' })
              },
              { type: 'separator' },
              {
                label: 'テーマと色を設定…',
                click: () => createThemeSettingsWindow()
              }
            ]
          }
        ]
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          app.isQuiting = true;
          app.quit();
        }
      },
      { type: 'separator' },
      {
        label: '🛠 デバッグモニターを開く',
        click: () => createDebugWindow()
      }
    ]);
    tray.setContextMenu(contextMenu);
  };

  updateTrayMenu();
  tray.setToolTip('MusicPlayer');

// preferences.json の手動編集を監視して自動反映
try {
  let watchDebounce = null;
  fs.watch(PREFERENCES_PATH, () => {
    clearTimeout(watchDebounce);
    watchDebounce = setTimeout(() => {
      const p = getPreferences();
      if (typeof updateTrayMenu === 'function') updateTrayMenu();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('preferences-updated', p);
      }
    }, 150);
  });
} catch (e) { }
tray.on('click', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isVisible() && mainWindow.isFocused()) {
      mainWindow.hide();
      if (visualizerWindow && !visualizerWindow.isDestroyed()) {
        visualizerWindow.hide();
      }
    } else {
      bringMainWindowToFront();
      if (visualizerWindow && !visualizerWindow.isDestroyed() && visualizerWindow.isVisible()) {
        visualizerWindow.show();
      }
    }
  } else {
    createWindow();
  }
});
}

app.whenReady().then(() => {
  registerSoxProtocol();
  createWindow();
  createTray();
  spawnTaskbarWidget();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

ipcMain.handle('get-sox-info', () => ({
  available: Boolean(findSox())
}));

app.on('before-quit', () => {
  app.isQuiting = true;
  if (taskbarRestartTimer) {
    clearTimeout(taskbarRestartTimer);
    taskbarRestartTimer = null;
  }
  if (taskbarProcess) {
    sendToTaskbarWidget({ cmd: 'quit' });
    try {
      taskbarProcess.kill();
    } catch (e) { }
    taskbarProcess = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});



ipcMain.handle('get-music-files', async () => {
  // Broaden Scanning: Scan the entire user Music folder, not just a specific subfolder.
  const musicRoot = app.getPath('music');

  function getFiles(dir) {
    let results = [];
    try {
      if (!fs.existsSync(dir)) return [];
      const list = fs.readdirSync(dir);
      list.forEach(file => {
        const fullPath = path.join(dir, file);
        const stat = fs.statSync(fullPath);
        if (stat && stat.isDirectory()) {
          // Skip hidden directories (like AppData or similar if accidentally reached)
          if (!file.startsWith('.')) {
            results = results.concat(getFiles(fullPath));
          }
        } else if (file.toLowerCase().endsWith('.mp3') ||
          file.toLowerCase().endsWith('.m4a') ||
          file.toLowerCase().endsWith('.wav') ||
          file.toLowerCase().endsWith('.flac')) {
          results.push(fullPath);
        }
      });
    } catch (e) {
      console.error('Error scanning dir:', dir, e);
    }
    return results;
  }

  function normalizeFilePath(filePath) {
    try {
      const realPath = fs.realpathSync(filePath);
      return process.platform === 'win32' ? realPath.toLowerCase() : realPath;
    } catch (e) {
      return process.platform === 'win32' ? path.normalize(filePath).toLowerCase() : path.normalize(filePath);
    }
  }

  const files = getFiles(musicRoot).map(normalizeFilePath);
  return [...new Set(files)];
});

function optimizeCoverArt(rawBuf, originalFormat) {
  if (!rawBuf || rawBuf.length === 0) return null;
  const originalSize = rawBuf.length;
  const mimeType = originalFormat && originalFormat.includes('/')
    ? originalFormat
    : `image/${originalFormat === 'jpg' ? 'jpeg' : (originalFormat || 'jpeg')}`;

  try {
    const img = nativeImage.createFromBuffer(rawBuf);
    if (img.isEmpty()) {
      return `data:${mimeType};base64,${rawBuf.toString('base64')}`;
    }

    const { width, height } = img.getSize();
    const maxDim = Math.max(width, height);

    // 1) 元から軽量かつ適切な寸法の場合（<= 400KB かつ maxDim <= 800px）
    // 再エンコードせずオリジナルのまま無劣化で渡す
    if (originalSize <= 400 * 1024 && maxDim <= 800) {
      return `data:${mimeType};base64,${rawBuf.toString('base64')}`;
    }

    // 2) ファイルサイズと寸法に応じた動的なターゲット解像度 & JPEG品質
    let targetDim = 800;
    let quality = 90;

    if (originalSize > 2.5 * 1024 * 1024 || maxDim > 2000) {
      // 2.5MB超の超大容量画像: 512px / 品質85% (確実に50〜70KB程度に抑制しSMTC安全域へ)
      targetDim = 512;
      quality = 85;
    } else if (originalSize > 1.2 * 1024 * 1024 || maxDim > 1200) {
      // 1.2MB〜2.5MB: 640px / 品質88% (約80〜120KB)
      targetDim = 640;
      quality = 88;
    } else {
      // 400KB〜1.2MB: 800px / 品質90% (高画質重視、約120〜180KB)
      targetDim = 800;
      quality = 90;
    }

    let targetImg = img;
    if (maxDim > targetDim) {
      const scale = targetDim / maxDim;
      targetImg = img.resize({
        width: Math.round(width * scale),
        height: Math.round(height * scale),
        quality: 'better'
      });
    }

    const jpegBuf = targetImg.toJPEG(quality);
    return `data:image/jpeg;base64,${jpegBuf.toString('base64')}`;
  } catch (e) {
    console.warn('[optimizeCoverArt] Resize failed, using raw:', e);
    return `data:${mimeType};base64,${rawBuf.toString('base64')}`;
  }
}

ipcMain.handle('get-metadata', async (event, filePath) => {
  try {
    const metadata = await mm.parseFile(filePath);
    let pictureBase64 = null;
    if (metadata.common.picture && metadata.common.picture.length > 0) {
      const pic = metadata.common.picture[0];
      pictureBase64 = optimizeCoverArt(Buffer.from(pic.data), pic.format);
    }
    return {
      title: metadata.common.title || path.basename(filePath),
      artist: metadata.common.artist || 'Unknown Artist',
      album: metadata.common.album || 'Unknown Album',
      albumArtist: metadata.common.albumartist || metadata.common.artist || '',
      trackNumber: (metadata.common.track && metadata.common.track.no) ? metadata.common.track.no : 0,
      albumTrackCount: (metadata.common.track && metadata.common.track.of) ? metadata.common.track.of : 0,
      diskNumber: (metadata.common.disk && metadata.common.disk.no) ? metadata.common.disk.no : 1,
      genres: Array.isArray(metadata.common.genre) ? metadata.common.genre.join(', ') : (metadata.common.genre || ''),
      duration: (metadata.format && metadata.format.duration) ? metadata.format.duration : 0,
      picture: pictureBase64
    };
  } catch (err) {
    return {
      title: path.basename(filePath),
      artist: 'Unknown Artist',
      album: 'Unknown Album',
      albumArtist: '',
      trackNumber: 0,
      albumTrackCount: 0,
      diskNumber: 1,
      genres: '',
      duration: 0,
      picture: null
    };
  }
});

ipcMain.handle('select-icon-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select playlist icon',
    properties: ['openFile'],
    filters: [
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'svg', 'gif', 'webp'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });
  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return null;
  }
  return result.filePaths[0];
});

function applyWindowSize(width, height, updateSavedHeight = true) {
  if (updateSavedHeight) savedWindowHeight = height;
  mainWindow.setMinimumSize(width, height);
  mainWindow.setMaximumSize(width, height);
  mainWindow.setSize(width, height);
}

ipcMain.on('resize-window', (event, mode) => {
  contextMenuExpanded = false;
  contextMenuExpandedWidth = 380;
  contextMenuExpandedHeight = savedWindowHeight;
  if (mode === 'expanded') {
    applyWindowSize(380, 560);
  } else {
    applyWindowSize(380, 210);
  }
  if (sideMenuExpanded) {
    applyWindowSize(380 + 280 + MENU_GAP + SHADOW_BLEED, Math.max(savedWindowHeight, sideMenuHeight), false);
  }
});

ipcMain.handle('expand-for-context-menu', (event, menuWidth, extraHeight = 0) => {
  const newWidth = 380 + menuWidth + MENU_GAP + SHADOW_BLEED;
  const newHeight = savedWindowHeight + extraHeight;
  if (contextMenuExpanded && contextMenuExpandedWidth === newWidth && contextMenuExpandedHeight === newHeight) {
    return;
  }
  applyWindowSize(newWidth, newHeight, false);
  contextMenuExpanded = true;
  contextMenuExpandedWidth = newWidth;
  contextMenuExpandedHeight = newHeight;
});

ipcMain.handle('collapse-after-context-menu', () => {
  if (!contextMenuExpanded) {
    return;
  }
  contextMenuExpanded = false;
  contextMenuExpandedWidth = 380;
  contextMenuExpandedHeight = savedWindowHeight;
  if (!sideMenuExpanded) {
    applyWindowSize(380, savedWindowHeight, false);
  }
});

const expandSideMenu = (event, requiredHeight = 310) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const width = 380 + 280 + MENU_GAP + SHADOW_BLEED;
  sideMenuHeight = Math.max(310, Number.isFinite(requiredHeight) ? Math.ceil(requiredHeight) : 310);
  const height = Math.max(savedWindowHeight, sideMenuHeight);
  applyWindowSize(width, height, false);
  sideMenuExpanded = true;
};
ipcMain.handle('expand-for-side-menu', expandSideMenu);
ipcMain.handle('expand-for-audio-effects', expandSideMenu);

const collapseSideMenu = () => {
  if (!sideMenuExpanded || !mainWindow || mainWindow.isDestroyed()) return;
  applyWindowSize(contextMenuExpanded ? contextMenuExpandedWidth : 380,
    contextMenuExpanded ? contextMenuExpandedHeight : savedWindowHeight, false);
  sideMenuExpanded = false;
  sideMenuHeight = 310;
};
ipcMain.handle('collapse-after-side-menu', collapseSideMenu);
ipcMain.handle('collapse-after-audio-effects', collapseSideMenu);

ipcMain.on('set-always-on-top', (event, value) => {
  if (typeof value !== 'boolean') return;
  isMainWindowAlwaysOnTop = value;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAlwaysOnTop(isMainWindowAlwaysOnTop, 'screen-saver');
  }
});

ipcMain.on('visualizer-data', (event, data) => {
  if (visualizerWindow && !visualizerWindow.isDestroyed()) {
    visualizerWindow.webContents.send('visualizer-data', data);
  }
});

ipcMain.on('visualizer-color', (event, color) => {
  if (typeof color === 'string' && color.trim()) {
    lastVisualizerColor = color;
  }
  if (visualizerWindow && !visualizerWindow.isDestroyed()) {
    visualizerWindow.webContents.send('visualizer-color', color);
  }
  sendToTaskbarWidget({
    cmd: 'visualizer-color',
    color: color || ''
  });
});

ipcMain.on('track-change', (event, data) => {
  currentTrackData = data;
  sendToTaskbarWidget({
    cmd: 'update-track',
    title: data ? (data.title || '') : '',
    artist: data ? (data.artist || '') : '',
    album: data ? (data.album || '') : '',
    albumArtist: data ? (data.albumArtist || '') : '',
    trackNumber: data ? (data.trackNumber || 0) : 0,
    albumTrackCount: data ? (data.albumTrackCount || 0) : 0,
    genres: data ? (data.genres || '') : '',
    picture: data ? (data.picture || '') : '',
    duration: data ? (data.duration || 0) : 0,
    isPlaying: data ? !!data.isPlaying : false
  });
});

ipcMain.on('position-change', (event, data) => {
  sendToTaskbarWidget({
    cmd: 'update-position',
    position: data ? (data.position || 0) : 0,
    duration: data ? (data.duration || 0) : 0
  });
});

ipcMain.on('playback-change', (event, isPlaying) => {
  if (currentTrackData) {
    currentTrackData.isPlaying = isPlaying;
  }
  sendToTaskbarWidget({
    cmd: 'update-playback',
    isPlaying: !!isPlaying
  });
});

ipcMain.on('taskbar-control', (event, action) => {
  handleTaskbarControl(action);
});