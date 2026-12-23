// ChatBubble: a floating liquid-glass bubble that opens ChatGPT in a frameless
// acrylic panel - no title bar, no browser chrome. Voice mode works as a "call"
// that keeps running while the panel is hidden.
//
//   Click bubble ...... show / hide ChatGPT        Drag bubble ... move it
//   Right-click ....... menu                       Double-click .. voice call
//   Ctrl+Alt+G  show / hide ChatGPT (brings the bubble back too)
//   Ctrl+Alt+V  voice call on / off
//   Ctrl+Alt+A  ask about the text selected in any app
//   Ctrl+Alt+N  new chat
//   Ctrl+Alt+H  hide / show the bubble

const {
  app, BrowserWindow, WebContentsView, ipcMain, Menu, Tray, globalShortcut,
  screen, session, shell, nativeImage, clipboard, nativeTheme, Notification, powerMonitor,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { pathToFileURL } = require('node:url');

app.setName('ChatBubble');
if (process.env.CB_DEBUG) app.commandLine.appendSwitch('remote-debugging-port', '9339');
app.setAppUserModelId('ChatBubble');
if (!app.requestSingleInstanceLock()) { app.quit(); return; }

const GAP = 10;                 // between bubble and panel
const M = 18;                   // transparent margin around the panel capsule (its shadow)
const PAD = 7;                  // glass rim between the capsule edge and ChatGPT
const CAP_R = 34, VIEW_R = 27;  // corner radii: capsule, ChatGPT inside it
const CHATGPT = 'https://chatgpt.com/';
const AUTH_HOSTS = /^https:\/\/([a-z0-9-]+\.)*(chatgpt\.com|openai\.com|google\.com|microsoftonline\.com|live\.com|apple\.com)\//i;

// ---------------------------------------------------------------- settings
const settingsFile = path.join(app.getPath('userData'), 'settings.json');
// look: style = glass | frost | tint | rainbow; icon = dot | chat; shape = squircle | circle
let settings = { glass: true, panelW: 460, panelH: 760, firstRun: true,
  style: 'glass', tint: '#5b8cff', icon: 'dot', shape: 'squircle', size: 72, notify: true };
try { Object.assign(settings, JSON.parse(fs.readFileSync(settingsFile, 'utf8'))); } catch {}
const save = () => { try { fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2)); } catch {} };

const bubbleSize = () => settings.size;          // the tile itself
const bubbleWin = () => settings.size + 32;      // its window: room for the shadow and the wobble

let bubble, panel, view, tray, settingsWin;

const logFile = path.join(app.getPath('userData'), 'chatbubble.log');
function log(...a) { try { fs.appendFileSync(logFile, `${new Date().toISOString()} ${a.join(' ')}\n`); } catch {} }
function debug(name, wc) {
  wc.on('did-fail-load', (_e, code, desc, url) => { if (code !== -3) log(name, 'fail-load', code, desc, url); });
  wc.on('did-finish-load', () => log(name, 'loaded', wc.getURL()));
  wc.on('render-process-gone', (_e, d) => log(name, 'renderer gone', d.reason));
  wc.on('console-message', e => { if (e.level === 'error') log(name, 'console', e.message); });
}
process.on('uncaughtException', e => log('uncaught', e.stack));
let voice = false, voiceSince = 0, quitting = false;

// ------------------------------------------------------------------ bubble
function createBubble() {
  const wa = screen.getPrimaryDisplay().workArea;
  let { x, y } = settings.bubble || { x: wa.x + wa.width - bubbleWin() - 24, y: wa.y + wa.height - bubbleWin() - 40 };
  const onScreen = screen.getAllDisplays().some(d => x >= d.workArea.x - 20 && y >= d.workArea.y - 20 &&
    x + bubbleWin() <= d.workArea.x + d.workArea.width + 20 && y + bubbleWin() <= d.workArea.y + d.workArea.height + 20);
  if (!onScreen) { x = wa.x + wa.width - bubbleWin() - 24; y = wa.y + wa.height - bubbleWin() - 40; }

  bubble = new BrowserWindow({
    x, y, width: bubbleWin(), height: bubbleWin(),
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, focusable: false, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  bubble.setAlwaysOnTop(true, 'screen-saver');
  bubble.setIgnoreMouseEvents(true, { forward: true });   // only the circle itself takes clicks
  debug('bubble', bubble.webContents);
  bubble.loadFile(path.join(__dirname, 'bubble.html'));
  bubble.webContents.on('did-finish-load', () => { sendLook(); sendPet(); sendState(); sendBadge(); });
  bubble.once('ready-to-show', () => bubble.showInactive());
}

function sendState() {
  const s = voice ? 'voice' : (panelOpen ? 'open' : 'idle');
  if (bubble && !bubble.isDestroyed()) bubble.webContents.send('state', s);
  if (tray) tray.setToolTip(voice ? 'ChatGPT - in a voice call' : 'ChatGPT');
}

// ------------------------------------------------------------------- panel
const GLASS_CSS = `
  html { background:
      radial-gradient(120% 50% at 15% 0%, rgba(255,255,255,.07), transparent 60%),
      linear-gradient(165deg, rgba(38, 40, 50, .86), rgba(18, 19, 25, .90)) !important; }
  body, #__next, main, [class*="bg-token-main-surface"], [class*="bg-token-bg-primary"],
  [class*="bg-token-sidebar-surface"], .bg-white, .dark .dark\\:bg-gray-800 { background: transparent !important; }
  :root, .dark, .light {
    --main-surface-primary: transparent !important;
    --main-surface-background: transparent !important;
    --bg-primary: transparent !important;
    --sidebar-surface-primary: rgba(20, 20, 24, .28) !important;
    --sidebar-surface-secondary: rgba(255, 255, 255, .06) !important;
  }
  #thread-bottom-container, form [class*="bg-token-bg-primary"], #prompt-textarea { background: transparent !important; }
  ::-webkit-scrollbar { width: 6px; } ::-webkit-scrollbar-thumb { background: rgba(255,255,255,.18); border-radius: 3px; }
`;
// ChatGPT's class names are generated, so instead of selectors: any large pane with an
// opaque dark background is made see-through, and kept that way as the page changes.
const JS_GLASS = `(() => {
  if (!window.__cbGlass) {
    const touched = new Set();
    let on = false, timer = 0;
    const fix = () => {
      timer = 0;
      if (!on) return;
      const minW = innerWidth * 0.55;
      for (const el of document.querySelectorAll('body *')) {
        if (el.offsetWidth < minW || el.tagName === 'BUTTON' || el.closest('dialog[open]:not(#cookie-consent)')) continue;
        const m = getComputedStyle(el).backgroundColor.match(/rgba?\\(([^)]+)\\)/);
        if (!m) continue;
        const [r, g, b, a = 1] = m[1].split(',').map(Number);
        if (a >= 0.85 && r + g + b < 140) { el.style.setProperty('background-color', 'transparent', 'important'); touched.add(el); }
      }
    };
    new MutationObserver(() => { if (on && !timer) timer = setTimeout(fix, 250); })
      .observe(document.documentElement, { childList: true, subtree: true });
    window.__cbGlass = v => {
      on = v;
      if (v) fix(); else { for (const el of touched) el.style.removeProperty('background-color'); touched.clear(); }
    };
  }
  window.__cbGlass(%ON%);
})()`;
let glassKey = null;
async function applyGlass() {
  if (!view) return;
  const wc = view.webContents;
  if (glassKey) { await wc.removeInsertedCSS(glassKey).catch(() => {}); glassKey = null; }
  if (settings.glass) glassKey = await wc.insertCSS(GLASS_CSS).catch(() => null);
  await wc.executeJavaScript(JS_GLASS.replace('%ON%', String(!!settings.glass)), true).catch(() => {});
}

function createPanel() {
  panel = new BrowserWindow({
    width: settings.panelW + 2 * M, height: settings.panelH + 2 * M,
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    show: false, skipTaskbar: true, resizable: false,
    minimizable: false, maximizable: false, fullscreenable: false,
    webPreferences: { preload: path.join(__dirname, 'panel-preload.cjs'), contextIsolation: true, sandbox: true },
  });
  panel.setAlwaysOnTop(true, 'floating');
  panel.loadFile(path.join(__dirname, 'panel.html'));

  const ses = session.fromPartition('persist:chatgpt');
  ses.setUserAgent(ses.getUserAgent().replace(/\s(Electron|chat-bubble|ChatBubble)\/\S+/g, ''));
  const allowed = new Set(['media', 'audioCapture', 'clipboard-read', 'clipboard-sanitized-write', 'notifications', 'fullscreen']);
  ses.setPermissionRequestHandler((_wc, perm, cb) => cb(allowed.has(perm)));
  ses.setPermissionCheckHandler((_wc, perm) => allowed.has(perm));

  view = new WebContentsView({ webPreferences: { partition: 'persist:chatgpt', backgroundThrottling: false, sandbox: true } });
  view.setBackgroundColor('#00000000');
  view.setBorderRadius(VIEW_R);
  view.setVisible(false);
  panel.contentView.addChildView(view);
  view.setBounds({ x: M + PAD, y: M + PAD, width: settings.panelW - 2 * PAD, height: settings.panelH - 2 * PAD });

  const wc = view.webContents;
  wc.on('dom-ready', applyGlass);
  wc.on('did-navigate-in-page', applyGlass);
  wc.setWindowOpenHandler(({ url }) => {
    if (AUTH_HOSTS.test(url)) return { action: 'allow', overrideBrowserWindowOptions: { parent: panel, autoHideMenuBar: true, width: 520, height: 720 } };
    shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => { if (!AUTH_HOSTS.test(url)) { e.preventDefault(); shell.openExternal(url); } });
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) { wc.reload(); e.preventDefault(); }
    if (input.control && input.shift && input.key.toLowerCase() === 'i') { wc.openDevTools({ mode: 'detach' }); e.preventDefault(); }
  });
  wc.on('render-process-gone', () => setTimeout(() => wc.loadURL(homeUrl()), 1000));
  wc.on('did-navigate', checkDot);
  wc.on('did-navigate-in-page', checkDot);
  wc.on('did-finish-load', checkDot);
  debug('view', wc);
  wc.loadURL(homeUrl());

  panel.on('close', e => { if (!quitting) { e.preventDefault(); hidePanel(); } });
  panel.on('show', sendState);
  panel.on('hide', sendState);
}

// ------------------------------------------------------------- your Dot
// When you're signed in and on your Dot (chatgpt.com/dots/...), the bubble shows the
// Dot's animated character and the panel opens on the Dot from then on.
const homeUrl = () => settings.dotUrl || CHATGPT;
const petFile = () => path.join(app.getPath('userData'), 'pet.webp');

// The character you picked for your Dot sits next to its name at the top of the chat.
// ChatGPT draws it live, but also keeps a finished 512px picture of it there, which
// only exists while the chat is on screen. Older pages had an animated sprite sheet.
const JS_DOT_PICTURE = `(async () => {
  const el = document.querySelector('[data-codex-pet-id]');
  if (el) return { kind: 'sprite', id: el.dataset.codexPetId, name: document.title,
    src: new URL(getComputedStyle(el).backgroundImage.slice(5, -2), location.href).href };
  const box = document.querySelector('[data-orbit-profile-trigger]')?.parentElement?.querySelector('[role=presentation]')
    || document.querySelector('.reply-chain-dot');
  const img = box && [...box.querySelectorAll('img')].find(i => i.complete && i.naturalWidth > 0);
  if (!img) return null;
  let data = img.src;
  if (!data.startsWith('data:')) {
    try {
      const blob = await (await fetch(img.src)).blob();
      data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });
    } catch { return null; }
  }
  return { kind: 'still', data, name: document.title };
})()`;

// Trims the empty space around a still picture so the Dot fills the bubble.
function trimPicture(dataUrl) {
  const img = nativeImage.createFromDataURL(dataUrl);
  const { width: w, height: h } = img.getSize();
  if (!w || !h) return null;
  const px = img.toBitmap();                     // 4 bytes a pixel, alpha last
  let l = w, t = h, r = -1, b = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (px[(y * w + x) * 4 + 3] > 24) { if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
  }
  if (r < 0) return null;
  const side = Math.min(w, h, Math.round(Math.max(r - l + 1, b - t + 1) * 1.08));
  const x = Math.max(0, Math.min(w - side, Math.round((l + r + 1 - side) / 2)));
  const y = Math.max(0, Math.min(h - side, Math.round((t + b + 1 - side) / 2)));
  return img.crop({ x, y, width: side, height: side }).toPNG();
}

let checkingDot = false;
async function checkDot() {
  if (checkingDot || !view) return;
  checkingDot = true;
  try { await findDot(); } catch (e) { log('dot', e.message); } finally { checkingDot = false; }
}

async function findDot() {
  const url = view.webContents.getURL();
  if (/^https:\/\/chatgpt\.com\/dots\/[^/?#]+/.test(url) && settings.dotUrl !== url) { settings.dotUrl = url; save(); }
  for (let i = 0; i < 10; i++) {
    const pet = await run(JS_DOT_PICTURE);
    // The page's title turns from "ChatGPT" into your Dot's name a moment after it loads.
    if (pet && pet.name === 'ChatGPT' && i < 9) { await sleep(800); continue; }
    if (pet) return savePet(pet);
    await sleep(800);
  }
}

async function savePet(pet) {
  let key, bytes, mime;
  if (pet.kind === 'sprite') {
    key = pet.src;
  } else {
    key = 'sha1:' + crypto.createHash('sha1').update(pet.data).digest('hex');
  }
  if (key !== settings.petSrc || !fs.existsSync(petFile())) {
    if (pet.kind === 'sprite') {
      const res = await session.fromPartition('persist:chatgpt').fetch(pet.src).catch(() => null);
      if (!res || !res.ok) return;
      const type = (res.headers.get('content-type') || '').split(';')[0].trim();
      mime = /^image\//.test(type) ? type : 'image/webp';
      bytes = Buffer.from(await res.arrayBuffer());
    } else {
      bytes = trimPicture(pet.data);
      mime = 'image/png';
      if (!bytes) return;
    }
    fs.writeFileSync(petFile(), bytes);
    Object.assign(settings, { petSrc: key, petId: pet.id || null, petName: pet.name, petStill: pet.kind === 'still', petMime: mime });
    save();
    log('pet saved', pet.kind, pet.name);
  } else if (pet.name !== 'ChatGPT' && pet.name !== settings.petName) { settings.petName = pet.name; save(); }
  sendPet();
}

// ------------------------------------------------------ Dot message alerts
// While the chat is closed, new messages from your Dot (e.g. a mail summary it
// posts on a schedule) raise a Windows notification and a badge on the bubble.
const JS_DOT_MESSAGES = `(() => {
  if (!location.pathname.startsWith('/dots/')) return null;
  const name = document.title.trim();
  return [...document.querySelectorAll('article[data-message-id]')].slice(-20).map(a => {
    const lines = a.innerText.trim().split('\\n').filter(Boolean);
    return { id: a.dataset.messageId, fromDot: lines[0] === name, text: lines.slice(1).join(' ').slice(0, 400) };
  });
})()`;
let unread = 0, lastReload = Date.now(), lastChange = Date.now();

async function checkMessages() {
  if (!view || !settings.dotUrl || !settings.notify) return;
  const msgs = await run(JS_DOT_MESSAGES);
  if (!Array.isArray(msgs) || !msgs.length) return;
  const known = new Set(settings.seenIds || []);
  const firstRun = !settings.seenIds;
  // Only messages below the newest one we've already seen are new. Older messages
  // the page loads in while scrolling are history, not news.
  let lastKnown = -1;
  msgs.forEach((m, i) => { if (known.has(m.id)) lastKnown = i; });
  let fresh = msgs.slice(lastKnown + 1).filter(m => !known.has(m.id));
  if (lastKnown === -1) fresh = fresh.slice(-1);         // nothing recognised: at most the latest
  if (fresh.length) lastChange = Date.now();
  settings.seenIds = [...new Set([...(settings.seenIds || []), ...msgs.map(m => m.id)])].slice(-500);
  save();
  if (firstRun) return;                                  // don't alert for history
  const fromDot = fresh.filter(m => m.fromDot && m.text);
  if (!fromDot.length || (panelOpen && panel.isFocused())) return;
  unread += fromDot.length;
  sendBadge();
  log('new dot messages', fromDot.length);
  const last = fromDot[fromDot.length - 1];
  if (Notification.isSupported()) {
    const n = new Notification({
      title: settings.petName || 'Your Dot',
      body: last.text.length > 240 ? last.text.slice(0, 237) + '...' : last.text,
      silent: false,
    });
    n.on('click', showPanel);
    n.show();
  }
}
function markSeen() { if (unread) { unread = 0; sendBadge(); } }
function sendBadge() {
  if (bubble && !bubble.isDestroyed()) bubble.webContents.send('badge', unread);
  if (tray) tray.setToolTip(unread ? `${settings.petName || 'ChatGPT'}: ${unread} new` : 'ChatGPT');
}

// The page normally updates live. As a safety net, while the chat is closed and
// nothing has changed for a while, reload the Dot quietly so new messages show up.
function startMessageWatch() {
  setInterval(checkMessages, 20000);
  setInterval(() => {
    if (!settings.notify || panelOpen || voice || !settings.dotUrl) return;
    if (Date.now() - lastChange > 4 * 60000 && Date.now() - lastReload > 4 * 60000) {
      lastReload = Date.now();
      view.webContents.loadURL(settings.dotUrl);
    }
  }, 30000);
  view.webContents.on('did-finish-load', () => setTimeout(checkMessages, 4000));
}

// Windows only shows notifications for an app with a Start-menu shortcut that
// carries its app ID, so keep one up to date.
// The installer makes this shortcut for the installed app.
function ensureShortcut() {
  if (app.isPackaged) return;
  try {
    const lnk = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'ChatBubble.lnk');
    shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'replace' : 'create', {
      target: process.execPath, args: `"${app.getAppPath()}"`, cwd: app.getAppPath(),
      description: 'ChatGPT bubble', appUserModelId: 'ChatBubble',
    });
  } catch (e) { log('shortcut', e.message); }
}

function sendPet() {
  if (!bubble || bubble.isDestroyed() || !fs.existsSync(petFile())) return;
  bubble.webContents.send('pet', { src: `data:${settings.petMime || 'image/webp'};base64,` + fs.readFileSync(petFile()).toString('base64'),
    name: settings.petName, still: !!settings.petStill });
}

// ------------------------------------------------------------ settings window
const LOOK_KEYS = ['style', 'tint', 'icon', 'shape', 'size'];
function sendLook() {
  if (!bubble || bubble.isDestroyed()) return;
  const look = Object.fromEntries(LOOK_KEYS.map(k => [k, settings[k]]));
  bubble.webContents.send('look', { ...look, hasPet: fs.existsSync(petFile()), petStill: !!settings.petStill });
}

// Resizes the bubble window around its centre (for the size setting).
function resizeBubble() {
  const b = bubble.getBounds(), cx = b.x + b.width / 2, cy = b.y + b.height / 2, w = bubbleWin();
  bubble.setBounds({ x: Math.round(cx - w / 2), y: Math.round(cy - w / 2), width: w, height: w });
  const [x, y] = bubble.getPosition(); settings.bubble = { x, y };
  if (panelOpen) placePanel();
}

function settingsState() {
  return {
    ...Object.fromEntries(LOOK_KEYS.map(k => [k, settings[k]])),
    glass: settings.glass,
    notify: settings.notify,
    autostart: app.getLoginItemSettings(loginArgs()).openAtLogin,
    bubbleVisible: bubble.isVisible(),
    dot: settings.petName ? { name: settings.petName, linked: !!settings.dotUrl } : null,
    petUrl: fs.existsSync(petFile()) ? pathToFileURL(petFile()).href : null,
    petStill: !!settings.petStill,
  };
}

function setSetting(key, value) {
  switch (key) {
    case 'style': if (['glass', 'frost', 'tint', 'rainbow'].includes(value)) settings.style = value; break;
    case 'tint': if (/^#[0-9a-f]{6}$/i.test(value)) settings.tint = value; break;
    case 'icon': if (['dot', 'chat'].includes(value)) settings.icon = value; break;
    case 'shape': if (['squircle', 'circle'].includes(value)) settings.shape = value; break;
    case 'size': { const n = Math.round(Number(value)); if (n >= 48 && n <= 112) { settings.size = n; resizeBubble(); } break; }
    case 'glass': settings.glass = !!value; applyGlass(); break;
    case 'notify': settings.notify = !!value; break;
    case 'testNotify':
      if (Notification.isSupported()) new Notification({ title: settings.petName || 'Your Dot', body: 'This is how new messages will look.' }).show();
      return settingsState();
    case 'autostart': setAutostart(!!value); break;
    case 'bubbleVisible': value ? bubble.showInactive() : bubble.hide(); break;
    case 'forgetDot':
      delete settings.dotUrl; delete settings.petSrc; delete settings.petId; delete settings.petName; delete settings.petStill; delete settings.petMime; delete settings.seenIds;
      try { fs.unlinkSync(petFile()); } catch {}
      break;
    default: return settingsState();
  }
  save();
  sendLook();
  return settingsState();
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return; }
  const wa = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const W = 440, H = 640;
  settingsWin = new BrowserWindow({
    width: W, height: H, x: Math.round(wa.x + (wa.width - W) / 2), y: Math.round(wa.y + (wa.height - H) / 2),
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: false,
    title: 'ChatBubble settings', show: false, alwaysOnTop: true,
    webPreferences: { preload: path.join(__dirname, 'settings-preload.cjs'), contextIsolation: true, sandbox: true },
  });
  settingsWin.loadFile(path.join(__dirname, 'settings.html'));
  settingsWin.once('ready-to-show', () => settingsWin.show());
}

function registerSettingsIpc() {
  ipcMain.handle('settings:get', () => settingsState());
  ipcMain.handle('settings:set', (_e, key, value) => setSetting(key, value));
  ipcMain.on('settings:close', () => settingsWin && settingsWin.close());
  ipcMain.on('settings:open-dot', () => { showPanel(); });
}

// Places the capsule beside the bubble; returns the bubble centre in panel-window
// coordinates, which is where the capsule grows out of and shrinks back into.
function placePanel() {
  const b = bubble.getBounds();
  const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
  const wa = screen.getDisplayNearestPoint({ x: Math.round(cx), y: Math.round(cy) }).workArea;
  const w = settings.panelW, h = settings.panelH, r = bubbleSize() / 2;
  let x = cx > wa.x + wa.width / 2 ? cx - r - GAP - w : cx + r + GAP;   // capsule left edge
  let y = cy + r - h;                                                    // bottoms line up
  x = Math.max(wa.x + 6, Math.min(x, wa.x + wa.width - w - 6));
  y = Math.max(wa.y + 6, Math.min(y, wa.y + wa.height - h - 6));
  panel.setBounds({ x: Math.round(x - M), y: Math.round(y - M), width: w + 2 * M, height: h + 2 * M });
  return { ox: Math.round(cx - (x - M) - M), oy: Math.round(cy - (y - M) - M) };
}

// Clicks pass through the transparent margin; only the capsule takes the mouse.
let panelOpen = false, hoverTimer = null, animTimer = null;
function trackHover() {
  clearInterval(hoverTimer);
  let last = null;
  hoverTimer = setInterval(() => {
    if (!panelOpen || !panel || panel.isDestroyed()) return;
    const p = screen.getCursorScreenPoint(), wb = panel.getBounds();
    const x = p.x - wb.x - M, y = p.y - wb.y - M, w = settings.panelW, h = settings.panelH;
    // inside the rounded rectangle?
    const dx = Math.max(CAP_R - x, 0, x - (w - CAP_R)), dy = Math.max(CAP_R - y, 0, y - (h - CAP_R));
    const inside = x >= 0 && y >= 0 && x <= w && y <= h && (dx === 0 || dy === 0 || Math.hypot(dx, dy) <= CAP_R);
    if (inside !== last) { last = inside; panel.setIgnoreMouseEvents(!inside, { forward: true }); }
  }, 40);
}

function showPanel() {
  if (!bubble.isVisible()) bubble.showInactive();
  clearTimeout(animTimer);
  const o = placePanel();
  const wasOpen = panelOpen;
  panelOpen = true;
  markSeen();
  panel.setIgnoreMouseEvents(false);
  panel.show();
  panel.focus();
  if (!wasOpen) setTimeout(checkDot, 1200);   // your Dot's picture is only on the page while it's shown
  if (wasOpen) { view.setVisible(true); view.webContents.focus(); sendState(); return; }
  panel.webContents.send('anim', { open: true, ...o });
  // ChatGPT is a native view and can't be animated: it appears once the capsule has grown.
  animTimer = setTimeout(() => { view.setVisible(true); view.webContents.focus(); }, 300);
  trackHover();
  sendState();
}
function hidePanel() {
  if (!panelOpen) return;
  panelOpen = false;
  clearTimeout(animTimer);
  view.setVisible(false);
  panel.webContents.send('anim', { open: false });
  animTimer = setTimeout(() => { panel.hide(); sendState(); }, 280);
  sendState();
}
function togglePanel() { panelOpen && panel.isFocused() ? hidePanel() : showPanel(); }

// ------------------------------------------------------- talking to the page
const sleep = ms => new Promise(r => setTimeout(r, ms));
const run = js => view.webContents.executeJavaScript(js, true).catch(() => null);

async function untilPage(fn, tries = 30) {
  for (let i = 0; i < tries; i++) {
    if (!view.webContents.isLoading()) { const r = await fn(); if (r) return r; }
    await sleep(600);
  }
  return null;
}

const JS_VOICE_BUTTON = `(() => {
  const btns = [...document.querySelectorAll('button')];
  const b = btns.find(b => b.matches('[data-testid="composer-speech-button"]'))
         || btns.find(b => /start call|voice mode|start voice|use voice/i.test(b.getAttribute('aria-label') || ''));
  if (!b) return null; b.click(); return 'ok';
})()`;
const JS_END_BUTTON = `(() => {
  const b = [...document.querySelectorAll('button')].find(b => /end voice|end call|exit voice|stop voice|hang up|leave call/i.test((b.getAttribute('aria-label') || '') + ' ' + b.textContent));
  if (!b) return null; b.click(); return 'ok';
})()`;
const JS_IN_CALL = `!![...document.querySelectorAll('button')].find(b => /end voice|end call|exit voice|stop voice|hang up|leave call/i.test((b.getAttribute('aria-label') || '') + ' ' + b.textContent))`;

async function startVoice() {
  showPanel();
  const ok = await untilPage(() => run(JS_VOICE_BUTTON));
  if (ok) { voice = true; voiceSince = Date.now(); sendState(); }
}
async function endVoice() {
  await run(JS_END_BUTTON);
  voice = false; sendState();
}
const toggleVoice = () => (voice ? endVoice() : startVoice());

setInterval(async () => {
  if (!voice || !view || Date.now() - voiceSince < 8000) return;
  if ((await run(JS_IN_CALL)) === false) { voice = false; sendState(); }
}, 2000);

async function newChat() {
  showPanel();
  const u = new URL(view.webContents.getURL() || CHATGPT);
  if (u.href !== homeUrl()) { view.webContents.loadURL(homeUrl()); await sleep(400); }
  await untilPage(() => run(`(() => { const el = document.querySelector('#prompt-textarea'); if (!el) return null; el.focus(); return 'ok'; })()`));
}

async function askAbout(text) {
  await newChat();
  if (!text) return;
  const lit = JSON.stringify(`"""\n${text.trim()}\n"""\n\n`);
  await untilPage(() => run(`(() => { const el = document.querySelector('#prompt-textarea'); if (!el) return null;
    el.focus(); document.execCommand('insertText', false, ${lit}); return 'ok'; })()`));
}

// Copies whatever is selected in the app that has focus (after the hotkey's keys are released).
const COPY_PS = `
Add-Type -Name K -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern short GetAsyncKeyState(int k);'
$sw = [Diagnostics.Stopwatch]::StartNew()
while ((([W.K]::GetAsyncKeyState(0x11) -bor [W.K]::GetAsyncKeyState(0x12) -bor [W.K]::GetAsyncKeyState(0x10)) -band 0x8000) -and $sw.ElapsedMilliseconds -lt 1500) { Start-Sleep -Milliseconds 25 }
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait('^c'); Start-Sleep -Milliseconds 150`;
async function askSelection() {
  const before = clipboard.readText();
  clipboard.writeText('');
  await new Promise(res => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', COPY_PS], { windowsHide: true }, () => res()));
  const sel = clipboard.readText();
  if (!sel) clipboard.writeText(before);
  await askAbout(sel || before);
}

// -------------------------------------------------------------------- menus
function menuTemplate() {
  return [
    { label: panelOpen ? 'Hide ChatGPT' : 'Show ChatGPT', accelerator: 'Ctrl+Alt+G', click: togglePanel },
    { label: voice ? 'End voice call' : 'Voice call', accelerator: 'Ctrl+Alt+V', click: toggleVoice },
    { label: 'New chat', accelerator: 'Ctrl+Alt+N', click: newChat },
    { label: 'Ask about selection', accelerator: 'Ctrl+Alt+A', click: askSelection },
    { label: 'Ask about clipboard', click: () => askAbout(clipboard.readText()) },
    { type: 'separator' },
    { label: 'Glass background', type: 'checkbox', checked: settings.glass, click: m => { settings.glass = m.checked; save(); applyGlass(); } },
    { label: bubble.isVisible() ? 'Hide bubble' : 'Show bubble', accelerator: 'Ctrl+Alt+H', click: toggleBubble },
    { label: 'Start with Windows', type: 'checkbox', checked: app.getLoginItemSettings(loginArgs()).openAtLogin, click: m => setAutostart(m.checked) },
    { label: 'Reload ChatGPT', click: () => view.webContents.reload() },
    { label: 'Settings...', click: openSettings },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ];
}
const popupMenu = () => Menu.buildFromTemplate(menuTemplate()).popup({ window: bubble });
function toggleBubble() { bubble.isVisible() ? bubble.hide() : bubble.showInactive(); }

// The installed app is its own exe; the development copy is electron.exe plus this folder.
const loginArgs = () => ({ path: process.execPath, args: app.isPackaged ? [] : [app.getAppPath()] });
function setAutostart(on) { app.setLoginItemSettings({ ...loginArgs(), openAtLogin: on }); }

// A small round tray icon, drawn here so no image file is needed.
function trayIcon() {
  const n = 32, buf = Buffer.alloc(n * n * 4), r = 14.5, c = (n - 1) / 2;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const d = Math.hypot(x - c, y - c), a = Math.max(0, Math.min(1, r - d + 0.5));
    const inner = Math.hypot(x - c, y - c + 1) < 6.5 || (x > 8 && x < 14 && y > 18 && y < 24 && x - 8 > y - 18);
    const i = (y * n + x) * 4, white = inner ? 255 : 0;
    buf[i] = white || 0x7d; buf[i + 1] = white || 0xc3; buf[i + 2] = white || 0x19; buf[i + 3] = Math.round(a * 255);
  }
  return nativeImage.createFromBitmap(buf, { width: n, height: n });
}

// -------------------------------------------------------------------- start
app.on('second-instance', (_e, argv) => (argv.includes('--settings') ? openSettings() : showPanel()));
app.on('window-all-closed', e => e.preventDefault?.());
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => globalShortcut.unregisterAll());

app.whenReady().then(() => {
  nativeTheme.themeSource = 'dark';
  createBubble();
  createPanel();
  ensureShortcut();
  startMessageWatch();

  tray = new Tray(trayIcon());
  tray.setToolTip('ChatGPT');
  tray.on('click', togglePanel);
  tray.on('right-click', () => tray.popUpContextMenu(Menu.buildFromTemplate(menuTemplate())));

  const keys = {
    'Ctrl+Alt+G': togglePanel,
    'Ctrl+Alt+V': toggleVoice,
    'Ctrl+Alt+A': askSelection,
    'Ctrl+Alt+N': newChat,
    'Ctrl+Alt+H': toggleBubble,
  };
  for (const [k, fn] of Object.entries(keys)) if (!globalShortcut.register(k, fn)) console.warn(`${k} is taken by another app`);

  if (settings.firstRun) { settings.firstRun = false; save(); setAutostart(true); }
  // Installed after running the development copy: take over its start-with-Windows entry.
  // (getLoginItemSettings only lists entries for this exe, so read the registry itself.)
  if (app.isPackaged) {
    execFile('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'ChatBubble'], { windowsHide: true }, (err, out) => {
      if (!err && out && !out.toLowerCase().includes(process.execPath.toLowerCase())) { setAutostart(true); log('autostart moved to', process.execPath); }
    });
  }

  // bubble interaction from the page
  let dragStart = null;
  ipcMain.on('interactive', (_e, on) => bubble.setIgnoreMouseEvents(!on, { forward: true }));
  ipcMain.on('drag-start', () => { const [x, y] = bubble.getPosition(); dragStart = { x, y, p: screen.getCursorScreenPoint() }; });
  ipcMain.on('drag-move', () => {
    if (!dragStart) return;
    const p = screen.getCursorScreenPoint();
    // setBounds, not setPosition: at 200% scale setPosition can nudge the size each
    // call, and the tile, centred in the window, then drifts away from the cursor.
    const w = bubbleWin();
    bubble.setBounds({ x: dragStart.x + p.x - dragStart.p.x, y: dragStart.y + p.y - dragStart.p.y, width: w, height: w });
    if (panelOpen) placePanel();
  });
  ipcMain.on('drag-end', () => {
    dragStart = null;
    const [x, y] = bubble.getPosition(); settings.bubble = { x, y }; save();
  });
  ipcMain.on('click', togglePanel);
  ipcMain.on('dblclick', toggleVoice);
  ipcMain.on('menu', popupMenu);
  registerSettingsIpc();
  screen.on('display-removed', () => { if (bubble.isVisible()) { const wa = screen.getPrimaryDisplay().workArea; const w = bubbleWin(); bubble.setBounds({ x: wa.x + wa.width - w - 24, y: wa.y + wa.height - w - 40, width: w, height: w }); } });

  // Locking the screen, sleeping or changing displays can make Windows rescale the
  // bubble window to another DPI and never give it its size back, which clips the
  // tile. Put its size back whenever the displays settle.
  let fixTimers = [];
  const refit = () => {
    fixTimers.forEach(clearTimeout);
    fixTimers = [300, 2000].map(ms => setTimeout(() => {
      if (!bubble || bubble.isDestroyed()) return;
      const b = bubble.getBounds(), w = bubbleWin();
      log('refit', JSON.stringify(b));
      // set a different size first so the real one is applied even if Electron thinks it's unchanged
      bubble.setBounds({ x: b.x, y: b.y, width: w + 1, height: w + 1 });
      const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
      bubble.setBounds({ x: Math.round(cx - w / 2), y: Math.round(cy - w / 2), width: w, height: w });
      if (panelOpen) placePanel();
    }, ms));
  };
  screen.on('display-metrics-changed', refit);
  screen.on('display-added', refit);
  screen.on('display-removed', refit);
  powerMonitor.on('unlock-screen', refit);
  powerMonitor.on('resume', refit);
});
