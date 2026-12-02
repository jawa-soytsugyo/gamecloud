const WASM_BASE = "./vendor/cs16-wasm";

function ensureDir(fs, dirPath) {
  if (!dirPath) return;
  if (typeof fs.mkdirTree === "function") {
    fs.mkdirTree(dirPath);
    return;
  }
  const parts = dirPath.split("/").filter(Boolean);
  let current = "";
  for (const part of parts) {
    current += `/${part}`;
    try {
      if (!fs.analyzePath(current).exists) fs.mkdir(current);
    } catch {
      // Directory exists
    }
  }
}

/**
 * Ensures cstrike/liblist.gam specifies gamedll_linux "dlls/cs.so" so Xash3D WASM loads cs_emscripten_wasm32.so.
 * @param {Uint8Array} bytes
 * @returns {Uint8Array}
 */
function patchLiblistGam(bytes) {
  const text = new TextDecoder().decode(bytes);
  if (/gamedll_linux/i.test(text)) {
    const fixed = text.replace(/gamedll_linux\s+"[^"]*"/i, 'gamedll_linux "dlls/cs.so"');
    return new TextEncoder().encode(fixed);
  }
  return new TextEncoder().encode(`${text.trimEnd()}\ngamedll_linux "dlls/cs.so"\n`);
}

function toOwnedUint8Array(b) {
  if (!(b instanceof Uint8Array)) {
    return new Uint8Array(b);
  }
  return b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b : b.slice();
}

const GRAPHICS_PRESETS = {
  potato: {
    maxSize: "256",
    anisotropy: "1",
    decals: "8",
    shells: "0",
    smokepuffs: "0",
    corpsestay: "10",
    dynamic: "0",
    shadows: "0",
    detail: "0",
    weather: "0",
    roomOff: "1",
    minModels: "1",
    hiModels: "0",
    lowEnd: true,
    potato: true,
    resW: 426
  },
  ultra: {
    maxSize: "256",
    anisotropy: "1",
    decals: "16",
    shells: "8",
    smokepuffs: "16",
    corpsestay: "20",
    dynamic: "0",
    shadows: "0",
    detail: "0",
    weather: "0",
    roomOff: "1",
    minModels: "1",
    hiModels: "0",
    lowEnd: true,
    potato: false,
    resW: 480
  },
  fast: {
    maxSize: "512",
    anisotropy: "1",
    decals: "32",
    shells: "20",
    smokepuffs: "32",
    corpsestay: "45",
    dynamic: "0",
    shadows: "0",
    detail: "0",
    weather: "0",
    roomOff: "0",
    minModels: "0",
    hiModels: "0",
    lowEnd: true,
    potato: false,
    resW: 640
  },
  balanced: {
    maxSize: "512",
    anisotropy: "2",
    decals: "64",
    shells: "40",
    smokepuffs: "60",
    corpsestay: "120",
    dynamic: "1",
    shadows: "0",
    detail: "0",
    weather: "1",
    roomOff: "0",
    minModels: "0",
    hiModels: "1",
    lowEnd: false,
    potato: false,
    resW: 800
  },
  high: {
    maxSize: "1024",
    anisotropy: "8",
    decals: "200",
    shells: "80",
    smokepuffs: "100",
    corpsestay: "300",
    dynamic: "1",
    shadows: "1",
    detail: "1",
    weather: "1",
    roomOff: "0",
    minModels: "0",
    hiModels: "1",
    lowEnd: false,
    potato: false,
    resW: 1024
  },
  pc: {
    maxSize: "2048",
    anisotropy: "16",
    decals: "300",
    shells: "120",
    smokepuffs: "120",
    corpsestay: "600",
    dynamic: "1",
    shadows: "1",
    detail: "1",
    weather: "1",
    roomOff: "0",
    minModels: "0",
    hiModels: "1",
    lowEnd: false,
    potato: false,
    resW: 1280
  },
  original: {
    maxSize: "2048",
    anisotropy: "16",
    decals: "300",
    shells: "120",
    smokepuffs: "120",
    corpsestay: "600",
    dynamic: "1",
    shadows: "1",
    detail: "1",
    weather: "1",
    roomOff: "0",
    minModels: "0",
    hiModels: "1",
    lowEnd: false,
    potato: false,
    resW: 1920
  }
};

export function getGraphicsSettingsForQuality(quality) {
  return GRAPHICS_PRESETS[quality] || GRAPHICS_PRESETS.balanced;
}

function clampSensitivity(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 3;
  return Math.max(0.5, Math.min(12, Math.round(n * 100) / 100));
}

function clampVolume(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0.85;
  return Math.max(0, Math.min(1, Math.round(n * 100) / 100));
}

function clampZoomSensitivity(val, fallback = 1.2) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0.4, Math.min(2.0, Math.round(n * 100) / 100));
}

const VALID_CROSSHAIR_SIZES = new Set(["auto", "small", "medium", "large"]);
const VALID_BOT_CHATTER = new Set(["normal", "radio", "minimal", "off"]);

function normalizeCrosshairColor(val) {
  const str = String(val || "").trim();
  if (/^\d{1,3}\s+\d{1,3}\s+\d{1,3}$/.test(str)) {
    const parts = str.split(/\s+/).map((n) => Math.max(0, Math.min(255, Number(n) || 0)));
    return parts.join(" ");
  }
  return "50 250 50";
}

function normalizeCrosshairSize(val) {
  const s = String(val || "auto").trim().toLowerCase();
  return VALID_CROSSHAIR_SIZES.has(s) ? s : "auto";
}

function normalizeNetGraph(val) {
  const n = Number(val);
  if (n === 1 || n === 2 || n === 3) return n;
  return 0;
}

function normalizeMatchRules(rules = {}) {
  const r = rules && typeof rules === "object" ? rules : {};
  const startMoney = Number.isFinite(Number(r.startMoney))
    ? Math.max(800, Math.min(16000, Math.round(Number(r.startMoney))))
    : 800;
  const roundTime = Number.isFinite(Number(r.roundTime))
    ? Math.max(1, Math.min(9, Math.round(Number(r.roundTime) * 100) / 100))
    : 2.5;
  const freezeTime = Number.isFinite(Number(r.freezeTime))
    ? Math.max(0, Math.min(15, Math.round(Number(r.freezeTime))))
    : 3;
  const buyTime = Number.isFinite(Number(r.buyTime))
    ? Math.max(0.25, Math.min(5, Math.round(Number(r.buyTime) * 100) / 100))
    : 1.5;
  const c4Timer = Number.isFinite(Number(r.c4Timer))
    ? Math.max(15, Math.min(90, Math.round(Number(r.c4Timer))))
    : 35;
  const friendlyFire = Boolean(r.friendlyFire);
  const rawChatter = String(r.botChatter || "normal").trim().toLowerCase();
  const botChatter = VALID_BOT_CHATTER.has(rawChatter) ? rawChatter : "normal";
  return { startMoney, roundTime, freezeTime, buyTime, c4Timer, friendlyFire, botChatter };
}

function upsertCvar(text, name, value) {
  const line = `${name} "${value}"`;
  const re = new RegExp(`^\\s*${name}\\b.*$`, "gim");
  if (re.test(text)) {
    return text.replace(re, line);
  }
  return `${text.trimEnd()}\n${line}\n`;
}

const USERCONFIG_STRIP_RE =
  /^\s*(?:fps_max|mp_decals|r_decals|r_dynamic|r_shadows|r_detailtextures|cl_shadows|cl_weather|max_shells|max_smokepuffs|cl_corpsestay|cl_showfps|hud_fastswitch|hud_centerid|cl_righthand|cl_radartype|cl_dynamiccrosshair|cl_crosshair_color|cl_crosshair_size|cl_crosshair_translucent|net_graph|ex_interp|rate|cl_updaterate|cl_cmdrate|cl_lw|cl_lc|sv_aim|volume|room_off|sensitivity|zoom_sensitivity_ratio|gl_picmip|gl_playermip|gl_texturemode|gl_max_size|gl_anisotropy|gl_keeptjunctions|fastsprites|cl_himodels|cl_minmodels|_snd_mixahead)\b.*$/gim;

/**
 * Cleans Windows GSClient config.cfg settings that conflict with browser Xash3D
 * (e.g. VGUI menus, low volume, gl_round_down 3, gl_keeptjunctions 0, gl_overbright 0, blocky smoke).
 * @param {Uint8Array} bytes
 * @param {object|string} options
 * @returns {Uint8Array}
 */
export function patchConfigCfg(bytes, options = {}) {
  const opts = typeof options === "string" ? { quality: options } : options || {};
  const {
    quality = "balanced",
    mobileMode = false,
    sensitivity = 3,
    zoomSensitivity,
    volume = 0.85,
    rightHand = true,
    fastSwitch = true,
    centerId = false,
    radarType = 0,
    crosshairColor = "50 250 50",
    crosshairSize = "auto",
    crosshairTranslucent = true,
    dynamicCrosshair = true,
    netGraph = 0
  } = opts;
  let text = new TextDecoder().decode(bytes);
  const { maxSize, anisotropy, minModels, hiModels, weather, detail, roomOff } =
    getGraphicsSettingsForQuality(quality);
  const sens = clampSensitivity(sensitivity);
  const zoomSens = clampZoomSensitivity(zoomSensitivity, mobileMode ? 0.85 : 1.2);
  const vol = clampVolume(volume);
  const chColor = normalizeCrosshairColor(crosshairColor);
  const chSize = normalizeCrosshairSize(crosshairSize);
  const ng = normalizeNetGraph(netGraph);

  text = text.replace(/setinfo\s+"_vgui_menus"\s+"1"/gi, 'setinfo "_vgui_menus" "0"');
  text = text.replace(/gl_max_size\s+"[^"]*"/gi, `gl_max_size "${maxSize}"`);
  text = text.replace(/gl_round_down\s+"[^"]*"/gi, 'gl_round_down "0"');
  text = text.replace(/gl_keeptjunctions\s+"[^"]*"/gi, 'gl_keeptjunctions "1"');
  text = text.replace(/gl_overbright\s+"[^"]*"/gi, 'gl_overbright "1"');
  text = text.replace(/gl_polyoffset\s+"[^"]*"/gi, 'gl_polyoffset "0.1"');
  text = text.replace(/gl_ansio\s+"[^"]*"/gi, `gl_anisotropy "${anisotropy}"`);
  text = text.replace(/^gl_texturemode\s+.*$/gim, "");
  text = text.replace(/^gl_picmip\s+.*$/gim, "");
  text = text.replace(/^gl_playermip\s+.*$/gim, "");
  text = text.replace(/fastsprites\s+"[^"]*"/gi, 'fastsprites "0"');
  text = text.replace(/cl_himodels\s+"[^"]*"/gi, `cl_himodels "${hiModels}"`);
  text = text.replace(/cl_minmodels\s+"[^"]*"/gi, `cl_minmodels "${minModels}"`);
  text = text.replace(/m_rawinput\s+"0"/gi, 'm_rawinput "1"');
  text = text.replace(/^volume\s+"[^"]*"/gim, `volume "${vol}"`);
  text = text.replace(/^bgmvolume\s+"[^"]*"/gim, 'bgmvolume "0.5"');
  text = text.replace(/^suitvolume\s+"[^"]*"/gim, 'suitvolume "0.5"');
  text = text.replace(/^voice_enable\s+"[^"]*"/gim, 'voice_enable "0"');
  text = text.replace(/^voice_forcemicrecord\s+"[^"]*"/gim, 'voice_forcemicrecord "0"');

  text = upsertCvar(text, "_snd_mixahead", "0.08");
  text = upsertCvar(text, "volume", String(vol));
  text = upsertCvar(text, "room_off", roomOff);
  text = upsertCvar(text, "cl_weather", weather);
  text = upsertCvar(text, "r_detailtextures", detail);
  text = upsertCvar(text, "hud_fastswitch", fastSwitch ? "1" : "0");
  text = upsertCvar(text, "hud_centerid", centerId ? "1" : "0");
  text = upsertCvar(text, "cl_radartype", radarType ? "1" : "0");
  text = upsertCvar(text, "cl_crosshair_color", chColor);
  text = upsertCvar(text, "cl_crosshair_size", chSize);
  text = upsertCvar(text, "cl_crosshair_translucent", crosshairTranslucent ? "1" : "0");
  text = upsertCvar(text, "cl_dynamiccrosshair", dynamicCrosshair ? "1" : "0");
  text = upsertCvar(text, "net_graph", String(ng));
  text = upsertCvar(text, "rate", "25000");
  text = upsertCvar(text, "cl_updaterate", "101");
  text = upsertCvar(text, "cl_cmdrate", "101");
  text = upsertCvar(text, "cl_lw", "1");
  text = upsertCvar(text, "cl_lc", "1");
  text = upsertCvar(text, "ex_interp", "0.01");
  text = upsertCvar(text, "sv_aim", "0");
  text = upsertCvar(text, "gamma", "2.5");
  text = upsertCvar(text, "brightness", "1.0");
  text = upsertCvar(text, "cl_righthand", rightHand ? "1" : "0");
  text = upsertCvar(text, "sensitivity", String(sens));
  text = upsertCvar(text, "zoom_sensitivity_ratio", String(zoomSens));

  return new TextEncoder().encode(text);
}

/**
 * Patches cstrike/userconfig.cfg (executed at the end of config.cfg) so GSClient's
 * low-spec overrides never sabotage CS 1.6 lighting, textures, decals, or gameplay defaults.
 * @param {Uint8Array} bytes
 * @param {object|string} options
 * @returns {Uint8Array}
 */
export function patchUserConfigCfg(bytes, options = {}) {
  const opts = typeof options === "string" ? { quality: options } : options || {};
  const {
    quality = "balanced",
    mobileMode = false,
    sensitivity = 3,
    zoomSensitivity,
    volume = 0.85,
    showFps = false,
    rightHand = true,
    fastSwitch = true,
    centerId = false,
    radarType = 0,
    crosshairColor = "50 250 50",
    crosshairSize = "auto",
    crosshairTranslucent = true,
    dynamicCrosshair = true,
    netGraph = 0
  } = opts;
  let text = new TextDecoder().decode(bytes);
  const {
    maxSize,
    anisotropy,
    decals,
    shells,
    smokepuffs,
    corpsestay,
    dynamic,
    shadows,
    detail,
    weather,
    roomOff,
    minModels,
    hiModels
  } = getGraphicsSettingsForQuality(quality);
  const sens = clampSensitivity(sensitivity);
  const zoomSens = clampZoomSensitivity(zoomSensitivity, mobileMode ? 0.85 : 1.2);
  const vol = clampVolume(volume);
  const chColor = normalizeCrosshairColor(crosshairColor);
  const chSize = normalizeCrosshairSize(crosshairSize);
  const ng = normalizeNetGraph(netGraph);

  text = text.replace(USERCONFIG_STRIP_RE, "").replace(/\n{3,}/g, "\n\n").trimEnd();

  const defaults = [
    `fps_max "${mobileMode ? 60 : 100}"`,
    `volume "${vol}"`,
    `room_off "${roomOff}"`,
    `hud_fastswitch "${fastSwitch ? 1 : 0}"`,
    `hud_centerid "${centerId ? 1 : 0}"`,
    `cl_righthand "${rightHand ? 1 : 0}"`,
    `cl_radartype "${radarType ? 1 : 0}"`,
    `cl_crosshair_color "${chColor}"`,
    `cl_crosshair_size "${chSize}"`,
    `cl_crosshair_translucent "${crosshairTranslucent ? 1 : 0}"`,
    `cl_dynamiccrosshair "${dynamicCrosshair ? 1 : 0}"`,
    `net_graph "${ng}"`,
    'rate "25000"',
    'cl_updaterate "101"',
    'cl_cmdrate "101"',
    'cl_lw "1"',
    'cl_lc "1"',
    'ex_interp "0.01"',
    'sv_aim "0"',
    `mp_decals "${decals}"`,
    `r_decals "${decals}"`,
    `r_dynamic "${dynamic}"`,
    `r_detailtextures "${detail}"`,
    `cl_shadows "${shadows}"`,
    `cl_weather "${weather}"`,
    'r_shadows "0"',
    `max_shells "${shells}"`,
    `max_smokepuffs "${smokepuffs}"`,
    `cl_corpsestay "${corpsestay}"`,
    `cl_showfps "${showFps ? 1 : 0}"`,
    `sensitivity "${sens}"`,
    `zoom_sensitivity_ratio "${zoomSens}"`,
    `gl_max_size "${maxSize}"`,
    `gl_anisotropy "${anisotropy}"`,
    'gl_keeptjunctions "1"',
    'fastsprites "0"',
    `cl_himodels "${hiModels}"`,
    `cl_minmodels "${minModels}"`,
    '_snd_mixahead "0.08"'
  ].join("\n");

  const out = text ? `${text}\n${defaults}\n` : `${defaults}\n`;
  return new TextEncoder().encode(out);
}

/**
 * Patches cstrike/game.cfg (executed by ReGameDLL on every map load) so authentic CS 1.6 rules
 * (roundtime, freezetime, buytime, startmoney, scenario icon, bot_quota_mode) are NEVER
 * silently clobbered by the GSClient pack's trailing `mp_freezetime 0` / `mp_roundtime 0`.
 * @param {Uint8Array} bytes
 * @param {object} rules
 * @returns {Uint8Array}
 */
export function patchGameCfg(bytes, rules = {}) {
  const { startMoney, roundTime, freezeTime, buyTime, c4Timer, friendlyFire, botChatter } =
    normalizeMatchRules(rules);
  let text = new TextDecoder().decode(bytes);
  text = text
    .replace(
      /^\s*(?:mp_freezetime|mp_roundtime|mp_buytime|mp_startmoney|mp_c4timer|mp_friendlyfire|mp_show_scenarioicon|mp_old_bomb_defused_sound|bot_quota_mode|bot_chatter)\b.*$/gim,
      ""
    )
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();

  const authenticRules = [
    `mp_startmoney "${startMoney}"`,
    `mp_roundtime "${roundTime}"`,
    `mp_freezetime "${freezeTime}"`,
    `mp_buytime "${buyTime}"`,
    `mp_c4timer "${c4Timer}"`,
    `mp_friendlyfire "${friendlyFire ? 1 : 0}"`,
    'mp_show_scenarioicon "1"',
    'mp_old_bomb_defused_sound "1"',
    'bot_quota_mode "fill"',
    `bot_chatter "${botChatter}"`
  ].join("\n");

  const out = text ? `${text}\n\n${authenticRules}\n` : `${authenticRules}\n`;
  return new TextEncoder().encode(out);
}

/**
 * Patches cstrike/server.cfg and cstrike/listenserver.cfg so authentic CS 1.6 match rules stick.
 * @param {Uint8Array} bytes
 * @param {object} rules
 * @returns {Uint8Array}
 */
export function patchServerCfg(bytes, rules = {}) {
  const { startMoney, roundTime, freezeTime, buyTime, c4Timer, friendlyFire } =
    normalizeMatchRules(rules);
  let text = new TextDecoder().decode(bytes);
  text = text
    .replace(/^\s*(?:mp_freezetime|mp_roundtime|mp_buytime|mp_startmoney|mp_c4timer|mp_friendlyfire)\b.*$/gim, "")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();

  const additions = [
    `mp_startmoney "${startMoney}"`,
    `mp_roundtime "${roundTime}"`,
    `mp_freezetime "${freezeTime}"`,
    `mp_buytime "${buyTime}"`,
    `mp_c4timer "${c4Timer}"`,
    `mp_friendlyfire "${friendlyFire ? 1 : 0}"`
  ].join("\n");

  const out = text ? `${text}\n${additions}\n` : `${additions}\n`;
  return new TextEncoder().encode(out);
}

function buildAuthenticMotd() {
  const text = [
    "Counter-Strike 1.6",
    "",
    "Original CS 1.6 - GameCloud",
    "1: Terrorists | 2: Counter-Terrorists",
    "B: Buy | G: Drop | Z/X/C: Radio | F: Flashlight | T: Spray"
  ].join("\n");
  return new TextEncoder().encode(`${text}\n`);
}

/**
 * Launches real Counter-Strike 1.6 inside WebGL2 Canvas via Xash3D-FWGS + cs16-client WASM.
 */
export class XashLauncher {
  constructor(opts) {
    this.canvas = opts.canvas;
    this.onLog = opts.onLog || (() => {});
    this.onStatus = opts.onStatus || (() => {});
    this.onReady = opts.onReady || (() => {});
    this.onMapLoaded = opts.onMapLoaded || (() => {});
    this.onDisconnect = opts.onDisconnect || (() => {});
    this.onMenuStateChange = opts.onMenuStateChange || (() => {});
    this.onExit = opts.onExit || (() => {});
    this.isMobileHudActive = opts.isMobileHudActive || (() => false);
    this.em = null;
    this.running = false;
    this.hasBooted = false;
    this.inGame = false;
    this.touchLookEnabled = false;
    this.virtualFinger = null;
    this.audioContext = null;
    this.multiplayerNet = null;
    this._connectTimer = null;
    this._cursorObserver = null;
    this._resizeObserver = null;
    this._lastCursor = null;
    this._launchWidth = 1024;
    this._botCount = 4;
    this._botDifficulty = 1;
    this._sensitivity = 3;
    this._showFps = false;
    this._rightHand = true;
    this._canvasRect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    this._scrollX = 0;
    this._scrollY = 0;
    this._bindCanvasInputHooks();
  }

  _updateCanvasMetrics() {
    if (!this.canvas) return;
    const r = this.canvas.getBoundingClientRect();
    this._canvasRect.left = r.left;
    this._canvasRect.top = r.top;
    this._canvasRect.right = r.right;
    this._canvasRect.bottom = r.bottom;
    this._canvasRect.width = r.width;
    this._canvasRect.height = r.height;
    this._scrollX = window.scrollX || 0;
    this._scrollY = window.scrollY || 0;
  }

  _bindCanvasInputHooks() {
    if (!this.canvas || this._hooksBound) return;
    this._hooksBound = true;

    // Cache canvas rect & scroll offsets off the hot path (0 getBoundingClientRect/scrollX reads during look)
    const refreshMetrics = () => this._updateCanvasMetrics();
    if (typeof ResizeObserver === "function") {
      this._resizeObserver = new ResizeObserver(refreshMetrics);
      this._resizeObserver.observe(this.canvas);
    }
    window.addEventListener("resize", refreshMetrics, { passive: true });
    window.addEventListener("scroll", refreshMetrics, { passive: true });
    document.addEventListener("fullscreenchange", refreshMetrics);
    document.addEventListener("webkitfullscreenchange", refreshMetrics);
    this._updateCanvasMetrics();

    // Guard canvas.requestPointerLock so Xash3D/SDL2 never hijacks taps when mobile HUD is active.
    // On PC, Xash3D/SDL2 natively calls requestPointerLock in FPS gameplay and exits it in menus!
    if (typeof this.canvas.requestPointerLock === "function") {
      const origRequestPointerLock = this.canvas.requestPointerLock.bind(this.canvas);
      this.canvas.requestPointerLock = (...args) => {
        if (this.isMobileHudActive()) {
          return Promise.resolve();
        }
        try {
          const p = origRequestPointerLock({ unadjustedMovement: true });
          if (p && typeof p.catch === "function") {
            return p.catch(() => origRequestPointerLock());
          }
          return p;
        } catch {
          return origRequestPointerLock();
        }
      };
    }

    document.addEventListener("pointerlockchange", () => {
      if (this.isMobileHudActive() && document.pointerLockElement === this.canvas) {
        document.exitPointerLock?.();
      }
    });

    // Prevent browser right-click menu so MOUSE2 (zoom/silencer/burst) works like real CS 1.6
    this.canvas.addEventListener("contextmenu", (e) => {
      e.preventDefault();
    });

    // Always resume Web Audio on first canvas click (pointer lock is handled natively by Xash3D/SDL2)
    this.canvas.addEventListener("mousedown", () => {
      this.resumeAudio();
    });

    const unlock = () => this.resumeAudio();
    document.addEventListener("pointerdown", unlock, { passive: true });
    document.addEventListener("keydown", unlock, { passive: true });
    document.addEventListener("touchstart", unlock, { passive: true });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) this.resumeAudio();
    });

    // Observe canvas.style.cursor set by Xash3D/SDL2 ("none" in FPS gameplay, "default" in menus)
    this._cursorObserver = new MutationObserver(() => {
      if (!this.running) return;
      const cur = this.canvas.style.cursor || "default";
      if (cur !== this._lastCursor) {
        this._lastCursor = cur;
        this.onMenuStateChange({ menuVisible: cur !== "none", cursor: cur });
      }
    });
    this._cursorObserver.observe(this.canvas, { attributes: true, attributeFilter: ["style"] });
  }

  /**
   * Resumes SDL2's AudioContext so CS 1.6 sound plays reliably under Chrome autoplay policies.
   */
  resumeAudio() {
    const ctx = this.em?.SDL2?.audioContext || this.audioContext;
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
  }

  /**
   * Starts Counter-Strike 1.6 with unpacked `valve/` + `cstrike/` virtual files.
   */
  async launch(config) {
    if (this.running) {
      this.onLog("[GameCloud] CS 1.6 allaqachon ishlamoqda.");
      return;
    }

    if (typeof window.Xash3D !== "function") {
      this.onStatus("Xash3D topilmadi");
      throw new Error("vendor/cs16-wasm/xash-cs.js yuklanmadi.");
    }

    const {
      unpacked,
      playerName = "GameCloud",
      startMap = "de_dust2",
      botCount = 4,
      botDifficulty = 1,
      audioContext = null,
      renderWidth = null,
      renderHeight = null,
      quality = "balanced",
      mobileMode = false,
      lowRamMode = false,
      sensitivity = 3,
      zoomSensitivity,
      volume = 0.85,
      showFps = false,
      rightHand = true,
      fastSwitch = true,
      centerId = false,
      radarType = 0,
      crosshairColor = "50 250 50",
      crosshairSize = "auto",
      crosshairTranslucent = true,
      dynamicCrosshair = true,
      netGraph = 0,
      matchRules = {},
      multiplayerNet = null,
      multiplayerRole = "solo",
      connectAddress = "10.10.0.1:27015"
    } = config;
    this.audioContext = audioContext;
    this.multiplayerNet = multiplayerNet;
    this._clearClientConnectLoop();

    if (!unpacked || unpacked.files.size === 0 || !unpacked.hasCstrike || !unpacked.hasValve) {
      this.onStatus("Fayllar yetarli emas");
      throw new Error("Keshlangan arxiv ichida valve/ va cstrike/ papkalari topilmadi.");
    }

    // Note: intentionally omit desynchronized:true — it causes tearing/flickering/black frames on Chrome WebGL2
    const gl = this.canvas.getContext("webgl2", {
      alpha: false,
      depth: true,
      stencil: false,
      antialias: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false
    });

    if (!gl) {
      this.onStatus("WebGL2 yo‘q");
      throw new Error("Brauzeringiz WebGL2 ni qo‘llab-quvvatlamaydi.");
    }

    this.onStatus("Dvigatel yuklanmoqda...");
    this.onLog(`[GameCloud] WASM va menyu resurslari yuklanmoqda (${unpacked.files.size} ta fayl)...`);

    // Load Xash3D extras.pk3 (fonts, menu buttons, UI icons)
    let extrasBytes = null;
    try {
      const extrasRes = await fetch(`${WASM_BASE}/extras.pk3`);
      if (extrasRes.ok) {
        extrasBytes = new Uint8Array(await extrasRes.arrayBuffer());
      }
    } catch (e) {
      this.onLog(`[Ogohlantirish] extras.pk3 yuklanmadi: ${e?.message || e}`);
    }

    const renderW = renderWidth || this.canvas.width || 1024;
    const renderH = renderHeight || this.canvas.height || 576;
    this.canvas.width = renderW;
    this.canvas.height = renderH;
    this._launchWidth = renderW;
    this._updateCanvasMetrics();

    const {
      maxSize,
      anisotropy,
      decals,
      shells,
      smokepuffs,
      corpsestay,
      dynamic,
      shadows,
      detail,
      weather,
      roomOff,
      minModels,
      hiModels,
      lowEnd,
      potato
    } = getGraphicsSettingsForQuality(quality);
    const startingInMenu = !startMap || startMap === "menu";
    const parsedBots = Math.max(0, Math.min(30, Number(botCount) || 0));
    const parsedDifficulty = Math.max(0, Math.min(3, Number(botDifficulty) || 0));
    const parsedSensitivity = clampSensitivity(sensitivity);
    const parsedZoomSens = clampZoomSensitivity(zoomSensitivity, mobileMode ? 0.85 : 1.2);
    const parsedVolume = clampVolume(volume);
    const parsedShowFps = Boolean(showFps);
    const parsedRightHand = Boolean(rightHand);
    const parsedFastSwitch = Boolean(fastSwitch);
    const parsedCenterId = Boolean(centerId);
    const parsedRadarType = radarType ? 1 : 0;
    const parsedChColor = normalizeCrosshairColor(crosshairColor);
    const parsedChSize = normalizeCrosshairSize(crosshairSize);
    const parsedChTranslucent = Boolean(crosshairTranslucent);
    const parsedDynamicCh = Boolean(dynamicCrosshair);
    const parsedNetGraph = normalizeNetGraph(netGraph);
    const rules = normalizeMatchRules(matchRules);
    const maxPlayers = "32";

    this._botCount = multiplayerRole === "client" ? 0 : parsedBots;
    this._botDifficulty = parsedDifficulty;
    this._sensitivity = parsedSensitivity;
    this._zoomSensitivity = parsedZoomSens;
    this._volume = parsedVolume;
    this._showFps = parsedShowFps;
    this._rightHand = parsedRightHand;
    this._botChatter = rules.botChatter;

    const cfgPatchOpts = {
      quality,
      mobileMode,
      sensitivity: parsedSensitivity,
      zoomSensitivity: parsedZoomSens,
      volume: parsedVolume,
      showFps: parsedShowFps,
      rightHand: parsedRightHand,
      fastSwitch: parsedFastSwitch,
      centerId: parsedCenterId,
      radarType: parsedRadarType,
      crosshairColor: parsedChColor,
      crosshairSize: parsedChSize,
      crosshairTranslucent: parsedChTranslucent,
      dynamicCrosshair: parsedDynamicCh,
      netGraph: parsedNetGraph
    };

    const args = [
      "-windowed",
      "-width",
      String(renderW),
      "-height",
      String(renderH),
      "-game",
      "cstrike",
      "-maxplayers",
      maxPlayers,
      "+_vgui_menus",
      "0",
      "+name",
      playerName.trim() || "GameCloud",
      "+hostname",
      "GameCloud",
      "+bot_quota",
      String(this._botCount),
      "+bot_difficulty",
      String(parsedDifficulty),
      "+bot_join_after_player",
      "1",
      "+bot_auto_vacate",
      multiplayerRole === "host" || parsedBots < 20 ? "1" : "0",
      "+bot_chatter",
      rules.botChatter,
      "+bot_defer_to_human",
      "1",
      "+bot_quota_mode",
      "fill",
      "+mp_autoteambalance",
      "1",
      "+mp_limitteams",
      "0",
      "+mp_startmoney",
      String(rules.startMoney),
      "+mp_freezetime",
      String(rules.freezeTime),
      "+mp_buytime",
      String(rules.buyTime),
      "+mp_roundtime",
      String(rules.roundTime),
      "+mp_c4timer",
      String(rules.c4Timer),
      "+mp_friendlyfire",
      rules.friendlyFire ? "1" : "0",
      "+mp_show_scenarioicon",
      "1",
      "+mp_flashlight",
      "1",
      "+mp_footsteps",
      "1",
      "+sv_gravity",
      "800",
      "+sv_accelerate",
      "5",
      "+sv_airaccelerate",
      "10",
      "+sv_maxspeed",
      "320",
      "+sv_stepsize",
      "18",
      "+sv_friction",
      "4",
      "+sv_stopspeed",
      "75",
      "+sv_maxvelocity",
      "2000",
      "+maxplayers",
      maxPlayers,
      "+touch_config_file",
      "touch.cfg",
      "+touch_enable",
      mobileMode && !startingInMenu ? "1" : "0",
      "+touch_in_menu",
      "0",
      "+touch_nonlinear_look",
      "0",
      "+touch_yaw",
      "125",
      "+touch_pitch",
      "95",
      "+m_rawinput",
      "1",
      "+mlook",
      "+sensitivity",
      String(parsedSensitivity),
      "+zoom_sensitivity_ratio",
      String(parsedZoomSens),
      "+hud_fastswitch",
      parsedFastSwitch ? "1" : "0",
      "+hud_centerid",
      parsedCenterId ? "1" : "0",
      "+cl_radartype",
      String(parsedRadarType),
      "+cl_righthand",
      parsedRightHand ? "1" : "0",
      "+cl_crosshair_color",
      parsedChColor,
      "+cl_crosshair_size",
      parsedChSize,
      "+cl_crosshair_translucent",
      parsedChTranslucent ? "1" : "0",
      "+cl_dynamiccrosshair",
      parsedDynamicCh ? "1" : "0",
      "+net_graph",
      String(parsedNetGraph),
      "+cl_autowepswitch",
      "1",
      "+rate",
      "25000",
      "+cl_updaterate",
      "101",
      "+cl_cmdrate",
      "101",
      "+cl_lw",
      "1",
      "+cl_lc",
      "1",
      "+ex_interp",
      "0.01",
      "+sv_aim",
      "0",
      "+volume",
      String(parsedVolume),
      "+room_off",
      roomOff,
      "+s_lerping",
      "1",
      "+_snd_mixahead",
      "0.08",
      "+voice_enable",
      "0",
      "+voice_forcemicrecord",
      "0",
      "+fps_max",
      mobileMode ? "60" : "100",
      "+vid_highdpi",
      "0",
      "+vid_scale",
      "1.0",
      "+gl_max_size",
      maxSize,
      "+gl_round_down",
      "0",
      "+gl_texture_nearest",
      "0",
      "+gl_lightmap_nearest",
      "0",
      "+gl_anisotropy",
      anisotropy,
      "+gl_keeptjunctions",
      "1",
      "+gl_overbright",
      "1",
      "+gl_fog",
      "1",
      "+gl_polyoffset",
      "0.1",
      "+gl_clear",
      "1",
      "+gl_stencilbits",
      "0",
      "+r_shadows",
      "0",
      "+cl_shadows",
      shadows,
      "+cl_weather",
      weather,
      "+gl_msaa",
      "0",
      "+gl_msaa_samples",
      "0",
      "+r_large_lightmaps",
      "0",
      "+r_ripple",
      "0",
      "+r_traceglow",
      "0",
      "+r_detailtextures",
      detail,
      "+r_dynamic",
      dynamic,
      "+r_decals",
      decals,
      "+mp_decals",
      decals,
      "+max_shells",
      shells,
      "+max_smokepuffs",
      smokepuffs,
      "+cl_corpsestay",
      corpsestay,
      "+cl_showfps",
      parsedShowFps ? "1" : "0",
      "+hpk_maxsize",
      "0.5",
      "+gl_vbo",
      "1",
      "+gl_vbo_dlightmode",
      "1",
      "+r_lighting_extended",
      "1",
      "+r_lighting_ambient",
      "0.28",
      "+r_lighting_modulate",
      "0.85",
      "+gamma",
      "2.5",
      "+brightness",
      "1.0",
      "+fastsprites",
      "0",
      "+cl_himodels",
      hiModels,
      "+cl_minmodels",
      minModels,
      "+violence_ablood",
      "1",
      "+violence_hblood",
      "1",
      "+violence_agibs",
      potato ? "0" : "1",
      "+violence_hgibs",
      potato ? "0" : "1",
      "+gl_check_errors",
      "0",
      "+developer",
      "0"
    ];

    if (lowRamMode || mobileMode || lowEnd) {
      args.push("+host_lowmemorymode", "1");
    }

    if (lowEnd) {
      args.push(
        "+cl_gunsmoke",
        "0",
        "+cl_weapon_sparks",
        "0",
        "+cl_weapon_wallpuff",
        "0"
      );
    } else {
      args.push(
        "+cl_gunsmoke",
        "1",
        "+cl_weapon_sparks",
        "1",
        "+cl_weapon_wallpuff",
        "1"
      );
    }

    if (potato) {
      args.push("+r_drawparticles", "0", "+r_drawtracers", "0");
    } else {
      args.push("+r_drawparticles", "1", "+r_drawtracers", "1");
    }

    if (multiplayerRole === "host") {
      args.push(
        "+sv_lan",
        "0",
        "+public",
        "1",
        "+port",
        "27015",
        "+sv_allowdownload",
        "0",
        "+sv_allowupload",
        "0"
      );
    }

    if (!startingInMenu && multiplayerRole !== "client") {
      args.push("+map", startMap);
    }

    const filesMap = {
      "xash.wasm": `${WASM_BASE}/xash.wasm`,
      "filesystem_stdio.wasm": `${WASM_BASE}/filesystem_stdio.wasm`,
      "/rodir/filesystem_stdio.so": `${WASM_BASE}/filesystem_stdio.wasm`,
      "/rwdir/filesystem_stdio.so": `${WASM_BASE}/filesystem_stdio.wasm`,
      "libref_gles3compat.wasm": `${WASM_BASE}/libref_gles3compat.wasm`,
      "cl_dlls/menu_emscripten_wasm32.wasm": `${WASM_BASE}/menu_emscripten_wasm32.wasm`,
      "dlls/cs_emscripten_wasm32.so": `${WASM_BASE}/cs_emscripten_wasm32.wasm`,
      "cl_dlls/client_emscripten_wasm32.wasm": `${WASM_BASE}/client_emscripten_wasm32.wasm`
    };

    try {
      const selfRef = this;
      const preloadedSDL2 = this.audioContext ? { audioContext: this.audioContext } : undefined;
      this.hasBooted = true;
      this.inGame = false;
      this._lastCursor = null;
      this._lastNetRecvMs = 0;

      this.em = await window.Xash3D({
        arguments: args,
        canvas: this.canvas,
        ctx: gl,
        // Let Xash3D/SDL2 manage pointer lock natively so menus (Create game -> Ok) never lose cursor!
        elementPointerLock: false,
        ...(preloadedSDL2 ? { SDL2: preloadedSDL2 } : {}),
        ...(multiplayerNet
          ? {
              recvfrom: (...a) => {
                const ret = multiplayerNet.recvfrom(...a);
                if (ret >= 0) selfRef._lastNetRecvMs = Date.now();
                return ret;
              },
              sendto: (...a) => multiplayerNet.sendto(...a)
            }
          : {}),
        dynamicLibraries: [
          "filesystem_stdio.wasm",
          "libref_gles3compat.wasm",
          "cl_dlls/menu_emscripten_wasm32.wasm",
          "dlls/cs_emscripten_wasm32.so",
          "cl_dlls/client_emscripten_wasm32.wasm",
          "/rodir/filesystem_stdio.so",
          "/rwdir/filesystem_stdio.so"
        ],
        onRuntimeInitialized: function onRuntimeInitialized() {
          selfRef.em = this;
          selfRef.onStatus("Fayllar yozilmoqda...");
          const fs = this.FS;
          let count = 0;
          const scannedMaps = [];
          const createdDirs = new Set(["/", "/rodir"]);

          // Zero-copy MEMFS mount with cached directory creation (eliminates ~3000 redundant mkdirTree calls)
          for (const [relPath, bytes] of unpacked.files.entries()) {
            unpacked.files.delete(relPath);
            const target = `/rodir/${relPath}`;
            const slash = target.lastIndexOf("/");
            if (slash > 0) {
              const dir = target.slice(0, slash);
              if (!createdDirs.has(dir)) {
                ensureDir(fs, dir);
                createdDirs.add(dir);
              }
            }
            const lower = relPath.toLowerCase();
            if (lower.startsWith("cstrike/maps/") && lower.endsWith(".bsp")) {
              const mapName = relPath.slice("cstrike/maps/".length, -4);
              if (mapName) scannedMaps.push(mapName);
            }
            let dataToWrite = bytes;
            if (lower === "cstrike/liblist.gam") {
              dataToWrite = patchLiblistGam(bytes);
            } else if (lower === "cstrike/config.cfg") {
              dataToWrite = patchConfigCfg(bytes, cfgPatchOpts);
            } else if (lower === "cstrike/userconfig.cfg") {
              dataToWrite = patchUserConfigCfg(bytes, cfgPatchOpts);
            } else if (lower === "cstrike/game.cfg") {
              dataToWrite = patchGameCfg(bytes, rules);
            } else if (lower === "cstrike/server.cfg" || lower === "cstrike/listenserver.cfg") {
              dataToWrite = patchServerCfg(bytes, rules);
            } else if (lower === "cstrike/motd.txt") {
              dataToWrite = buildAuthenticMotd();
            }
            fs.writeFile(target, toOwnedUint8Array(dataToWrite), { canOwn: true });
            count += 1;
          }

          if (extrasBytes) {
            ensureDir(fs, "/rodir/valve");
            fs.writeFile("/rodir/valve/extras.pk3", toOwnedUint8Array(extrasBytes), { canOwn: true });
            extrasBytes = null;
            count += 1;
          }

          ensureDir(fs, "/rodir/cstrike");
          // Remove built-in missing-texture bitmap buttons, keeping ONLY an invisible full-screen _look zone for touch & gyro camera!
          fs.writeFile(
            "/rodir/cstrike/touch.cfg",
            toOwnedUint8Array(
              new TextEncoder().encode(
                '// GameCloud custom HUD\ntouch_removeall\ntouch_addbutton "look" "" "_look" 0 0 1 1 0 0 0 0 0\n'
              )
            ),
            { canOwn: true }
          );
          // Dynamically generate mapcycle.txt matching only maps present in the loaded pack
          const keptMapsList = Array.isArray(unpacked.keptMaps)
            ? unpacked.keptMaps
            : unpacked.keptMaps instanceof Set
              ? Array.from(unpacked.keptMaps)
              : null;
          const availableMaps = Array.from(
            new Set(keptMapsList && keptMapsList.length > 0 ? keptMapsList : scannedMaps)
          );
          if (availableMaps.length > 0) {
            availableMaps.sort();
            fs.writeFile(
              "/rodir/cstrike/mapcycle.txt",
              toOwnedUint8Array(new TextEncoder().encode(`${availableMaps.join("\n")}\n`)),
              { canOwn: true }
            );
          }

          if (selfRef.multiplayerNet) {
            selfRef.multiplayerNet.init(this);
          }

          fs.chdir("/rodir");
          selfRef.running = true;
          selfRef.touchLookEnabled = Boolean(mobileMode && !startingInMenu);
          selfRef.resumeAudio();
          selfRef.onStatus("Ishlamoqda");
          selfRef.onLog(`[GameCloud] ${count} ta fayl yuklandi. CS 1.6 ishga tushdi!`);

          // Defer onReady until after Emscripten's callMain() has initialized engine command subsystem
          setTimeout(() => {
            if (selfRef.running) {
              selfRef._updateCanvasMetrics();
              if (selfRef.touchLookEnabled) {
                selfRef._installInvisibleLookZone();
              }
              selfRef.onReady();
              if (multiplayerRole === "client" && connectAddress) {
                selfRef._startClientConnectLoop(connectAddress);
              }
            }
          }, 300);
        },
        onAbort: (reason) => {
          selfRef._clearClientConnectLoop();
          selfRef.running = false;
          selfRef.inGame = false;
          selfRef.onStatus("Dvigatel to‘xtadi");
          selfRef.onLog(`[Xato] Dvigatel to‘xtadi: ${reason}`);
          selfRef.onExit({ reason: String(reason || "abort") });
        },
        onExit: (code) => {
          selfRef._clearClientConnectLoop();
          selfRef.running = false;
          selfRef.inGame = false;
          selfRef.onStatus("To‘xtatilgan");
          selfRef.onExit({ code });
        },
        locateFile: (p) => filesMap[p] || p,
        print: (line) => {
          const msg = String(line);
          this.onLog(msg);
          if (/Spawn Server:|level loaded at|Custom resource propagation complete|Scoring will not start|R_GenerateVBO:|overviews\//i.test(msg)) {
            if (!this.inGame) {
              this.inGame = true;
              this._clearClientConnectLoop();
              this.onStatus("Ishlamoqda");
              this._updateCanvasMetrics();
              if (this.touchLookEnabled) {
                this._installInvisibleLookZone();
              }
              this.onMapLoaded();
            }
          } else if (/Host_EndGame:|disconnected from server|Server shutdown/i.test(msg)) {
            if (this.inGame) {
              this.inGame = false;
              document.exitPointerLock?.();
              this.onDisconnect();
            }
          }
        },
        printErr: (line) => {
          const msg = `[Err] ${String(line)}`;
          console.warn(msg);
          this.onLog(msg);
        }
      });
    } catch (err) {
      this._clearClientConnectLoop();
      this.running = false;
      this.inGame = false;
      this.onStatus("Xatolik");
      this.onLog(`[Xato] ${err?.message || err}`);
      throw err;
    }
  }

  _clearClientConnectLoop() {
    if (this._connectTimer) {
      clearTimeout(this._connectTimer);
      this._connectTimer = null;
    }
  }

  _startClientConnectLoop(connectAddress) {
    this._clearClientConnectLoop();
    if (!connectAddress || !this.running || this.inGame) return;

    const maxWaitMs = 10000;
    const waitIntervalMs = 500;
    const retryIntervalMs = 4500;
    const activeGraceMs = 8000;
    const maxAttempts = 8;
    const waitStart = Date.now();
    let attempt = 0;
    let attemptStartMs = 0;

    const runAttempt = () => {
      this._connectTimer = null;
      if (!this.running || this.inGame) return;
      // Avoid interrupting an active GoldSrc handshake/download while packets are arriving from Host
      if (
        attempt >= 1 &&
        this._lastNetRecvMs > attemptStartMs &&
        Date.now() - this._lastNetRecvMs < activeGraceMs
      ) {
        this.onStatus("Server ma’lumotlari yuklanmoqda...");
        this._connectTimer = setTimeout(runAttempt, 1500);
        return;
      }
      if (attempt >= maxAttempts) {
        this.onStatus("Ulanib bo‘lmadi — qayta urinib ko‘ring");
        return;
      }
      attempt += 1;
      attemptStartMs = Date.now();
      this.onStatus(`Hostga ulanilmoqda (${attempt}/${maxAttempts})...`);
      this.sendCommand(`connect ${connectAddress}`);
      this._connectTimer = setTimeout(runAttempt, retryIntervalMs);
    };

    const waitForHost = () => {
      this._connectTimer = null;
      if (!this.running || this.inGame) return;
      if (this.multiplayerNet?.isServerReady?.() === false && Date.now() - waitStart < maxWaitMs) {
        this.onStatus("Host xaritani yuklamoqda...");
        this._connectTimer = setTimeout(waitForHost, waitIntervalMs);
        return;
      }
      runAttempt();
    };

    waitForHost();
  }

  sendCommand(cmd, quiet = false) {
    if (!this.em || !this.running || !cmd) return;
    const trimmed = cmd.trim();
    if (!trimmed) return;
    try {
      if (typeof this.em.ccall === "function") {
        this.em.ccall("Cmd_ExecuteString", null, ["string"], [trimmed]);
      }
      if (!quiet && !/^[+-]/.test(trimmed)) {
        this.onLog(`> ${trimmed}`);
      }
      if (/^disconnect\b/i.test(trimmed)) {
        this.inGame = false;
        document.exitPointerLock?.();
        this.onDisconnect();
      }
    } catch (err) {
      this.onLog(`[Buyruq xatosi] ${err?.message || err}`);
    }
  }

  /**
   * Clears Xash3D's default bitmap buttons and registers a single invisible full-screen _look zone
   * so synthetic touch-look (screen drag + gyroscope) rotates camera pitch/yaw with zero missing-texture overlays.
   */
  _installInvisibleLookZone() {
    this.sendCommand("touch_removeall", true);
    this.sendCommand('touch_addbutton "look" "" "_look" 0 0 1 1 0 0 0 0 0', true);
  }

  /**
   * Enables Xash3D's native touch-look mode while removing built-in bitmap buttons
   * so our customizable HTML HUD + gyroscope can rotate the camera without pointer lock.
   */
  enableTouchLookMode() {
    if (!this.running || this.touchLookEnabled) return;
    this.touchLookEnabled = true;
    this._updateCanvasMetrics();
    this.sendCommand('touch_config_file "touch.cfg"', true);
    this.sendCommand("touch_enable 1", true);
    this._installInvisibleLookZone();
    this.sendCommand("touch_in_menu 0", true);
    this.sendCommand("touch_nonlinear_look 0", true);
    this.sendCommand("touch_yaw 125", true);
    this.sendCommand("touch_pitch 95", true);
    setTimeout(() => {
      if (this.running && this.touchLookEnabled) {
        this._installInvisibleLookZone();
      }
    }, 250);
  }

  /**
   * Disables touch-look mode so desktop mouse aiming or native menu taps work cleanly.
   */
  disableTouchLookMode() {
    if (!this.running || !this.touchLookEnabled) return;
    this.endLookTouch();
    this.touchLookEnabled = false;
    this.sendCommand("touch_enable 0", true);
  }

  /**
   * Cleanly lifts the synthetic virtual touch finger so SDL2 doesn't leave a touch stuck down.
   */
  endLookTouch() {
    if (!this.virtualFinger) return;
    try {
      this._dispatchTouch("touchend", this.virtualFinger);
    } catch {
      // Ignore
    }
    this.virtualFinger = null;
  }

  /**
   * Dispatches a synthetic Emscripten-compatible touch event onto the Xash3D canvas.
   */
  _dispatchTouch(type, finger) {
    const touchObj = {
      identifier: finger.id,
      clientX: finger.x,
      clientY: finger.y,
      pageX: finger.x + this._scrollX,
      pageY: finger.y + this._scrollY,
      screenX: finger.x,
      screenY: finger.y,
      target: this.canvas
    };
    const ev = new Event(type, { bubbles: true, cancelable: true });
    const active = type === "touchend" ? [] : [touchObj];
    Object.defineProperty(ev, "touches", { value: active });
    Object.defineProperty(ev, "targetTouches", { value: active });
    Object.defineProperty(ev, "changedTouches", { value: [touchObj] });
    this.canvas.dispatchEvent(ev);
  }

  /**
   * Sends relative aim movement (dx, dy) to Xash3D via native touch-look (SDL_FINGERMOTION)
   * when pointer lock is not active (mobile touch-drag and gyroscope), or mousemove if locked.
   */
  sendLookDelta(dx, dy) {
    if (!this.running || !this.canvas) return;

    const rect = this._canvasRect;
    if (rect.width < 10 || rect.height < 10) {
      this._updateCanvasMetrics();
      if (rect.width < 10 || rect.height < 10) return;
    }

    if (document.pointerLockElement === this.canvas) {
      const cx = Math.round(rect.left + rect.width / 2);
      const cy = Math.round(rect.top + rect.height / 2);
      this.canvas.dispatchEvent(
        new MouseEvent("mousemove", {
          bubbles: true,
          cancelable: true,
          clientX: cx,
          clientY: cy,
          screenX: cx,
          screenY: cy,
          movementX: dx,
          movementY: dy
        })
      );
      return;
    }

    if (!this.touchLookEnabled) {
      this.enableTouchLookMode();
    }

    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const margin = 36;

    if (!this.virtualFinger) {
      this.virtualFinger = { id: 42, x: cx, y: cy };
      this._dispatchTouch("touchstart", this.virtualFinger);
    }

    const nextX = this.virtualFinger.x + dx;
    const nextY = this.virtualFinger.y + dy;

    // Re-center virtual finger before hitting canvas bounds so 360-degree turning never stops
    if (
      nextX < rect.left + margin ||
      nextX > rect.right - margin ||
      nextY < rect.top + margin ||
      nextY > rect.bottom - margin
    ) {
      this._dispatchTouch("touchend", this.virtualFinger);
      this.virtualFinger.x = cx;
      this.virtualFinger.y = cy;
      this._dispatchTouch("touchstart", this.virtualFinger);
      this.virtualFinger.x = cx + dx;
      this.virtualFinger.y = cy + dy;
    } else {
      this.virtualFinger.x = nextX;
      this.virtualFinger.y = nextY;
    }

    this._dispatchTouch("touchmove", this.virtualFinger);
  }

  /**
   * Applies live graphics and performance cvars mid-game without restarting the match.
   * Uses verified Xash3D GLES3 cvars matching GRAPHICS_PRESETS cleanly.
   * @param {"potato" | "ultra" | "fast" | "balanced" | "high" | "pc"} quality
   */
  applyGraphicsQuality(quality) {
    if (!this.running) return;
    const {
      maxSize,
      anisotropy,
      decals,
      shells,
      smokepuffs,
      corpsestay,
      dynamic,
      shadows,
      detail,
      weather,
      roomOff,
      minModels,
      hiModels,
      lowEnd,
      potato,
      resW
    } = getGraphicsSettingsForQuality(quality);
    const launchW = this._launchWidth || this.canvas?.width || 1280;
    const vidScale = Math.max(0.35, Math.min(1.0, resW / launchW)).toFixed(2);
    const fx = lowEnd ? "0" : "1";
    this.sendCommand(`vid_scale "${vidScale}"`);
    this.sendCommand(`gl_max_size "${maxSize}"`);
    this.sendCommand(`gl_anisotropy "${anisotropy}"`);
    this.sendCommand(`cl_himodels "${hiModels}"`);
    this.sendCommand(`cl_minmodels "${minModels}"`);
    this.sendCommand(`r_dynamic "${dynamic}"`);
    this.sendCommand(`r_detailtextures "${detail}"`);
    this.sendCommand(`cl_shadows "${shadows}"`);
    this.sendCommand(`cl_weather "${weather}"`);
    this.sendCommand(`room_off "${roomOff}"`);
    this.sendCommand('r_shadows "0"');
    this.sendCommand(`cl_gunsmoke "${fx}"`);
    this.sendCommand(`cl_weapon_sparks "${fx}"`);
    this.sendCommand(`cl_weapon_wallpuff "${fx}"`);
    this.sendCommand(`r_drawparticles "${potato ? "0" : "1"}"`);
    this.sendCommand(`r_drawtracers "${potato ? "0" : "1"}"`);
    this.sendCommand(`mp_decals "${decals}"`);
    this.sendCommand(`r_decals "${decals}"`);
    this.sendCommand(`max_shells "${shells}"`);
    this.sendCommand(`max_smokepuffs "${smokepuffs}"`);
    this.sendCommand(`cl_corpsestay "${corpsestay}"`);
    this.sendCommand("violence_ablood 1");
    this.sendCommand("violence_hblood 1");
    this.sendCommand(`violence_agibs ${potato ? 0 : 1}`);
    this.sendCommand(`violence_hgibs ${potato ? 0 : 1}`);
  }

  /**
   * Backward-compatible alias for applyGraphicsQuality().
   * @param {"potato" | "ultra" | "fast" | "balanced" | "high" | "pc" | "original"} quality
   */
  applyLivePerformancePreset(quality) {
    this.applyGraphicsQuality(quality);
  }

  /**
   * Updates bot count (0..30) and/or bot difficulty (0=Easy, 1=Normal, 3=Expert) live mid-game.
   */
  applyBotSettings({ count, difficulty } = {}) {
    if (!this.running) return;
    const chatter = this._botChatter || "normal";
    if (count !== undefined) {
      this._botCount = Math.max(0, Math.min(30, Number(count) || 0));
    }
    if (difficulty !== undefined) {
      this._botDifficulty = Math.max(0, Math.min(3, Number(difficulty) || 0));
      this.sendCommand(`bot_difficulty "${this._botDifficulty}"`);
      this.sendCommand(`bot_chatter "${chatter}"`);
      this.sendCommand("bot_defer_to_human 1");
      this.sendCommand("bot_kick");
      const targetQuota = this._botCount;
      setTimeout(() => {
        if (this.running) {
          this.sendCommand(`bot_auto_vacate "${targetQuota >= 20 ? 0 : 1}"`);
          this.sendCommand(`bot_quota "${targetQuota}"`);
        }
      }, 160);
      return;
    }
    if (count !== undefined) {
      this.sendCommand(`bot_chatter "${chatter}"`);
      this.sendCommand("bot_defer_to_human 1");
      this.sendCommand(`bot_auto_vacate "${this._botCount >= 20 ? 0 : 1}"`);
      this.sendCommand(`bot_quota "${this._botCount}"`);
    }
  }

  /**
   * Sets mouse sensitivity (clamped to 0.5..12) live mid-game.
   * @param {number} val
   */
  setMouseSensitivity(val) {
    const sens = clampSensitivity(val);
    this._sensitivity = sens;
    if (this.running) {
      this.sendCommand(`sensitivity ${sens}`);
    }
  }

  /**
   * Sets sniper zoom sensitivity ratio (0.4..2.0) live mid-game.
   * @param {number} val
   */
  setZoomSensitivity(val) {
    const ratio = clampZoomSensitivity(val, 1.2);
    this._zoomSensitivity = ratio;
    if (this.running) {
      this.sendCommand(`zoom_sensitivity_ratio ${ratio}`);
    }
  }

  /**
   * Sets master game audio volume (0.0..1.0) live mid-game.
   * @param {number} val
   */
  setVolume(val) {
    const vol = clampVolume(val);
    this._volume = vol;
    if (this.running) {
      this.sendCommand(`volume ${vol}`);
    }
  }

  /**
   * Updates authentic CS 1.6 crosshair cvars live mid-game.
   */
  setCrosshair({ color, size, translucent, dynamic } = {}) {
    if (!this.running) return;
    if (color !== undefined) {
      this.sendCommand(`cl_crosshair_color "${normalizeCrosshairColor(color)}"`);
    }
    if (size !== undefined) {
      this.sendCommand(`cl_crosshair_size "${normalizeCrosshairSize(size)}"`);
    }
    if (translucent !== undefined) {
      this.sendCommand(`cl_crosshair_translucent "${translucent ? 1 : 0}"`);
    }
    if (dynamic !== undefined) {
      this.sendCommand(`cl_dynamiccrosshair "${dynamic ? 1 : 0}"`);
    }
  }

  /**
   * Updates authentic CS 1.6 HUD options live mid-game.
   */
  setHudOptions({ radarType, fastSwitch, centerId, netGraph, showFps, rightHand } = {}) {
    if (showFps !== undefined) this.setShowFps(showFps);
    if (rightHand !== undefined) this.setRightHand(rightHand);
    if (!this.running) return;
    if (radarType !== undefined) {
      this.sendCommand(`cl_radartype "${radarType ? 1 : 0}"`);
    }
    if (fastSwitch !== undefined) {
      this.sendCommand(`hud_fastswitch "${fastSwitch ? 1 : 0}"`);
    }
    if (centerId !== undefined) {
      this.sendCommand(`hud_centerid "${centerId ? 1 : 0}"`);
    }
    if (netGraph !== undefined) {
      this.sendCommand(`net_graph "${normalizeNetGraph(netGraph)}"`);
    }
  }

  /**
   * Applies authentic CS 1.6 match/server rules live mid-game (Solo or Host).
   */
  applyMatchRules(rules = {}) {
    const norm = normalizeMatchRules(rules);
    this._botChatter = norm.botChatter;
    if (!this.running) return;
    if (rules.startMoney !== undefined) this.sendCommand(`mp_startmoney "${norm.startMoney}"`);
    if (rules.roundTime !== undefined) this.sendCommand(`mp_roundtime "${norm.roundTime}"`);
    if (rules.freezeTime !== undefined) this.sendCommand(`mp_freezetime "${norm.freezeTime}"`);
    if (rules.buyTime !== undefined) this.sendCommand(`mp_buytime "${norm.buyTime}"`);
    if (rules.c4Timer !== undefined) this.sendCommand(`mp_c4timer "${norm.c4Timer}"`);
    if (rules.friendlyFire !== undefined) {
      this.sendCommand(`mp_friendlyfire "${norm.friendlyFire ? 1 : 0}"`);
    }
    if (rules.botChatter !== undefined) {
      this.sendCommand(`bot_chatter "${norm.botChatter}"`);
    }
  }

  /**
   * Restarts the current round like original CS 1.6 (`sv_restart 1`).
   */
  restartRound() {
    if (!this.running) return;
    this.sendCommand("sv_restart 1");
  }

  /**
   * Toggles the FPS counter (cl_showfps) live mid-game.
   * @param {boolean} enabled
   */
  setShowFps(enabled) {
    this._showFps = Boolean(enabled);
    if (this.running) {
      this.sendCommand(`cl_showfps ${this._showFps ? 1 : 0}`);
    }
  }

  /**
   * Switches weapon hand side (cl_righthand) live mid-game.
   * @param {boolean} enabled
   */
  setRightHand(enabled) {
    this._rightHand = Boolean(enabled);
    if (this.running) {
      this.sendCommand(`cl_righthand ${this._rightHand ? 1 : 0}`);
    }
  }

  quit() {
    this._clearClientConnectLoop();
    if (!this.running) return;
    this.endLookTouch();
    this.touchLookEnabled = false;
    this.inGame = false;
    // Guard against SDL2 audio bug in xash-cs.js where scriptProcessorNode is an AudioBuffer lacking disconnect()
    try {
      const spn = this.em?.SDL2?.audio?.scriptProcessorNode;
      if (spn && typeof spn.disconnect !== "function") {
        spn.disconnect = () => {};
      }
    } catch {
      // Ignore
    }
    this.sendCommand("quit");
    this.multiplayerNet?.destroy?.();
    this.multiplayerNet = null;
    this.running = false;
    this.onStatus("To‘xtatilgan");
  }
}
