import { GameDeviceStorage, formatBytes } from "./games/device-storage.js?v=bots5";
import { XashLauncher } from "./games/xash-launcher.js?v=orig12";
import { MobileControlsManager } from "./games/mobile-controls.js?v=scope11";
import { GameCloudMultiplayer } from "./games/webrtc-net.js?v=cf9";

const BASE_PACK = {
  id: "cs16:base-v1",
  gameId: "cs16-base",
  name: "cs16-base.zip",
  manifestUrl: "./assets/chunks/cs16-base/manifest.json?v=base-v1",
  approxBytes: 153.4 * 1024 * 1024
};

const PC_EXTRA_PACK = {
  id: "cs16:pc-extra-v1",
  gameId: "cs16-pc-extra",
  name: "cs16-pc-extra.zip",
  manifestUrl: "./assets/chunks/cs16-pc-extra/manifest.json?v=extra-v1",
  approxBytes: 31.5 * 1024 * 1024
};

const VALID_AUTO_PACK_IDS = new Set([BASE_PACK.id, PC_EXTRA_PACK.id]);
const EXTRA_ONLY_MAPS = new Set(["cs_office", "de_aztec", "de_cbble", "de_dust"]);

const PACK_CONFIG = {
  pc: {
    gameId: "cs16",
    requiredPacks: [BASE_PACK],
    optionalPacks: [PC_EXTRA_PACK],
    approxLabel: "~153 MB, yengil"
  },
  mobile: {
    gameId: "cs16-mobile",
    requiredPacks: [BASE_PACK],
    optionalPacks: [],
    approxLabel: "~153 MB, yengil"
  }
};

const QUALITY_RESOLUTIONS = {
  potato: { w: 426, h: 240 },
  ultra: { w: 480, h: 270 },
  fast: { w: 640, h: 360 },
  balanced: { w: 800, h: 450 },
  high: { w: 1024, h: 576 },
  pc: { w: 1280, h: 720 },
  original: { w: 1920, h: 1080 }
};

const PREFS_KEY = "gamecloud_cs16_prefs_v2";
const LEGACY_PREFS_KEY = "gamecloud_cs16_prefs_v1";
const CS16_PREFS_KEY = "gamecloud_cs16_prefs_v1";
const DEFAULT_CS16_PREFS = {
  mouseSens: 3.0,
  zoomSens: 1.2,
  touchSens: 1.0,
  volume: 0.85,
  showFps: false,
  rightHand: true,
  fastSwitch: true,
  centerId: false,
  radarType: 0,
  netGraph: 0,
  crosshairColor: "50 250 50",
  crosshairSize: "auto",
  dynamicCrosshair: true,
  crosshairTranslucent: true,
  startMoney: 800,
  roundTime: 2.5,
  freezeTime: 3,
  friendlyFire: false,
  botChatter: "normal"
};

function loadCs16Prefs() {
  try {
    const raw = localStorage.getItem(CS16_PREFS_KEY);
    if (!raw) return { ...DEFAULT_CS16_PREFS };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_CS16_PREFS };
    const mouseSens = Number(parsed.mouseSens);
    const zoomSens = Number(parsed.zoomSens);
    const touchSens = Number(parsed.touchSens);
    const volume = Number(parsed.volume);
    const startMoney = Number(parsed.startMoney);
    const roundTime = Number(parsed.roundTime);
    const freezeTime = Number(parsed.freezeTime);
    const netGraph = Number(parsed.netGraph);
    return {
      mouseSens: Number.isFinite(mouseSens) && mouseSens > 0 ? mouseSens : DEFAULT_CS16_PREFS.mouseSens,
      zoomSens: Number.isFinite(zoomSens) && zoomSens >= 0.4 ? zoomSens : DEFAULT_CS16_PREFS.zoomSens,
      touchSens: Number.isFinite(touchSens) && touchSens > 0 ? touchSens : DEFAULT_CS16_PREFS.touchSens,
      volume: Number.isFinite(volume) && volume >= 0 && volume <= 1 ? volume : DEFAULT_CS16_PREFS.volume,
      showFps: typeof parsed.showFps === "boolean" ? parsed.showFps : DEFAULT_CS16_PREFS.showFps,
      rightHand: typeof parsed.rightHand === "boolean" ? parsed.rightHand : DEFAULT_CS16_PREFS.rightHand,
      fastSwitch: typeof parsed.fastSwitch === "boolean" ? parsed.fastSwitch : DEFAULT_CS16_PREFS.fastSwitch,
      centerId: typeof parsed.centerId === "boolean" ? parsed.centerId : DEFAULT_CS16_PREFS.centerId,
      radarType: parsed.radarType ? 1 : 0,
      netGraph: netGraph === 1 || netGraph === 3 ? netGraph : 0,
      crosshairColor:
        typeof parsed.crosshairColor === "string" && parsed.crosshairColor.trim()
          ? parsed.crosshairColor.trim()
          : DEFAULT_CS16_PREFS.crosshairColor,
      crosshairSize:
        typeof parsed.crosshairSize === "string" && parsed.crosshairSize.trim()
          ? parsed.crosshairSize.trim()
          : DEFAULT_CS16_PREFS.crosshairSize,
      dynamicCrosshair:
        typeof parsed.dynamicCrosshair === "boolean"
          ? parsed.dynamicCrosshair
          : DEFAULT_CS16_PREFS.dynamicCrosshair,
      crosshairTranslucent:
        typeof parsed.crosshairTranslucent === "boolean"
          ? parsed.crosshairTranslucent
          : DEFAULT_CS16_PREFS.crosshairTranslucent,
      startMoney: Number.isFinite(startMoney) && startMoney >= 800 ? startMoney : DEFAULT_CS16_PREFS.startMoney,
      roundTime: Number.isFinite(roundTime) && roundTime >= 1 ? roundTime : DEFAULT_CS16_PREFS.roundTime,
      freezeTime: Number.isFinite(freezeTime) && freezeTime >= 0 ? freezeTime : DEFAULT_CS16_PREFS.freezeTime,
      friendlyFire:
        typeof parsed.friendlyFire === "boolean" ? parsed.friendlyFire : DEFAULT_CS16_PREFS.friendlyFire,
      botChatter:
        typeof parsed.botChatter === "string" && parsed.botChatter.trim()
          ? parsed.botChatter.trim()
          : DEFAULT_CS16_PREFS.botChatter
    };
  } catch {
    return { ...DEFAULT_CS16_PREFS };
  }
}

let cs16Prefs = loadCs16Prefs();

function saveCs16Prefs() {
  try {
    localStorage.setItem(CS16_PREFS_KEY, JSON.stringify(cs16Prefs));
  } catch {
    // Ignore
  }
}

function detectHardwareProfile() {
  const cores = navigator.hardwareConcurrency || 4;
  const ram = navigator.deviceMemory || null;
  let gpuRenderer = "";
  try {
    const c = document.createElement("canvas");
    c.width = 1;
    c.height = 1;
    const gl = c.getContext("webgl2") || c.getContext("webgl");
    if (gl) {
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      if (dbg) {
        gpuRenderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "");
      }
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    gpuRenderer = "";
  }
  const weakGpu =
    /Intel.*(UHD|HD)\s*[456]\d\d|Mali-[GT][1-5]|Adreno.*(3\d\d|4\d\d|5\d\d|61\d)|PowerVR|SwiftShader|Apple A[0-9]\b/i.test(
      gpuRenderer
    );
  const isLowRam = Boolean((ram !== null && ram <= 4) || (cores <= 4 && ram === null));
  const isWeakHw = Boolean(weakGpu || isLowRam || cores <= 4);
  return { cores, ram, gpuRenderer, weakGpu, isLowRam, isWeakHw };
}

const HW_PROFILE = detectHardwareProfile();
let loadedMaps = new Set();

const GAMES = [
  {
    id: "cs16",
    title: "Counter-Strike 1.6",
    category: "shooter",
    ready: true,
    bannerClass: "cs16-art",
    tagText: "TAYYOR • PC VA TELEFON",
    description:
      "Haqiqiy CS 1.6: birinchi kirishda qurilmangiz keshiga saqlanadi, PC’da sichqoncha va telefonda sensor + giroskop bilan ishlaydi.",
    chips: ["Shooter", "Xash3D WASM", "PC + Mobile", "Giroskop"]
  },
  {
    id: "blur",
    title: "Blur",
    category: "racing",
    ready: false,
    bannerClass: "blur-art",
    tagText: "TEZ KUNDA",
    description: "Power-up effektli poyga o‘yini. Keyingi bosqichda katalogga qo‘shiladi.",
    chips: ["Poyga", "Arcade Racing", "Navbatda"]
  },
  {
    id: "halflife",
    title: "Half-Life",
    category: "shooter",
    ready: false,
    bannerClass: "hl-art",
    tagText: "TEZ KUNDA",
    description: "Xash3D dvigateli bilan mos klassik o‘yin. Keyingi bosqichda qo‘shiladi.",
    chips: ["Shooter", "GoldSrc", "Navbatda"]
  }
];

const storage = new GameDeviceStorage();
let xashLauncher = null;
let mobileControls = null;
let wakeLock = null;
let activeFilter = "all";
let searchTerm = "";
let isLaunching = false;
let activeLaunchAbort = null;
let hasBootedEngine = false;
let cacheUiSeq = 0;
let lanInfo = null;
let mpMode = "solo";
let hostRoomCode = GameCloudMultiplayer.generateRoomCode();
let activeMp = null;
let activeRoomCode = "";
let manualHostReady = false;
let manualJoinInfo = null;
let publicRoomsReqSeq = 0;

const isMobileDevice =
  /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
  Boolean(window.matchMedia?.("(hover: none) and (pointer: coarse)")?.matches);

const urlParams = new URLSearchParams(window.location.search);
let currentMode =
  urlParams.get("mode") === "mobile"
    ? "mobile"
    : urlParams.get("mode") === "pc"
      ? "pc"
      : isMobileDevice
        ? "mobile"
        : "pc";

// DOM elements
const catalogGrid = document.getElementById("catalogGrid");
const searchInput = document.getElementById("searchInput");
const filterPills = document.querySelectorAll(".filter-pill");
const cacheStatusText = document.getElementById("cacheStatusText");
const deviceModeBadge = document.getElementById("deviceModeBadge");
const lanBanner = document.getElementById("lanBanner");
const lanHttpsLink = document.getElementById("lanHttpsLink");

const cs16Modal = document.getElementById("cs16Modal");
const closeModalBtn = document.getElementById("closeModalBtn");
const overlayCloseBtn = document.getElementById("overlayCloseBtn");
const fullscreenBtn = document.getElementById("fullscreenBtn");
const toggleToolsBtn = document.getElementById("toggleToolsBtn");
const toolsSidebar = document.getElementById("toolsSidebar");
const xashStatusBadge = document.getElementById("xashStatusBadge");

const xashCanvasWrap = document.getElementById("xashCanvasWrap");
const xashCanvas = document.getElementById("canvas");
const mobileHudLayer = document.getElementById("mobileHudLayer");
const hudQuickBar = document.getElementById("hudQuickBar");
const numpadBar = document.getElementById("numpadBar");
const hudEditorBar = document.getElementById("hudEditorBar");
const mobileSettingsDrawer = document.getElementById("mobileSettingsDrawer");
const rotateHint = document.getElementById("rotateHint");

const pcSettingsBtn = document.getElementById("pcSettingsBtn");
const toggleMobileHudBtn = document.getElementById("toggleMobileHudBtn");
const editHudBtn = document.getElementById("editHudBtn");
const toggleGyroPanelBtn = document.getElementById("toggleGyroPanelBtn");
const gyroPanel = document.getElementById("gyroPanel");
const gyroPowerBtn = document.getElementById("gyroPowerBtn");
const gyroStatusBadge = document.getElementById("gyroStatusBadge");
const gyroSensRange = document.getElementById("gyroSensRange");
const gyroSensVal = document.getElementById("gyroSensVal");
const gyroInvertY = document.getElementById("gyroInvertY");
const gyroOnlyAds = document.getElementById("gyroOnlyAds");
const gyroHttpsHint = document.getElementById("gyroHttpsHint");

const quickSettingsBtn = document.getElementById("quickSettingsBtn");
const quickGyroBtn = document.getElementById("quickGyroBtn");
const quickEditHudBtn = document.getElementById("quickEditHudBtn");
const quickNumPadBtn = document.getElementById("quickNumPadBtn");
const closeNumpadBtn = document.getElementById("closeNumpadBtn");
const numAutobuyBtn = document.getElementById("numAutobuyBtn");
const quickFsBtn = document.getElementById("quickFsBtn");

const closeMobileSettingsBtn = document.getElementById("closeMobileSettingsBtn");
const volumeRange = document.getElementById("volumeRange");
const volumeVal = document.getElementById("volumeVal");
const touchSensRange = document.getElementById("touchSensRange");
const touchSensVal = document.getElementById("touchSensVal");
const mouseSensRange = document.getElementById("mouseSensRange");
const mouseSensVal = document.getElementById("mouseSensVal");
const zoomSensRange = document.getElementById("zoomSensRange");
const zoomSensVal = document.getElementById("zoomSensVal");
const radarTypeSelect = document.getElementById("radarTypeSelect");
const netGraphSelect = document.getElementById("netGraphSelect");
const showFpsToggle = document.getElementById("showFpsToggle");
const rightHandToggle = document.getElementById("rightHandToggle");
const fastSwitchToggle = document.getElementById("fastSwitchToggle");
const centerIdToggle = document.getElementById("centerIdToggle");
const crosshairColorSelect = document.getElementById("crosshairColorSelect");
const crosshairSizeSelect = document.getElementById("crosshairSizeSelect");
const dynamicCrosshairToggle = document.getElementById("dynamicCrosshairToggle");
const translucentCrosshairToggle = document.getElementById("translucentCrosshairToggle");
const drawerRestartRoundBtn = document.getElementById("drawerRestartRoundBtn");
const startMoneySelect = document.getElementById("startMoneySelect");
const roundTimeSelect = document.getElementById("roundTimeSelect");
const freezeTimeSelect = document.getElementById("freezeTimeSelect");
const botChatterSelect = document.getElementById("botChatterSelect");
const friendlyFireToggle = document.getElementById("friendlyFireToggle");
const drawerMpInfo = document.getElementById("drawerMpInfo");
const drawerRoomCode = document.getElementById("drawerRoomCode");
const drawerPeerCount = document.getElementById("drawerPeerCount");
const drawerCopyInviteBtn = document.getElementById("drawerCopyInviteBtn");
const drawerGyroStatus = document.getElementById("drawerGyroStatus");
const drawerGyroPowerBtn = document.getElementById("drawerGyroPowerBtn");
const drawerGyroInvertY = document.getElementById("drawerGyroInvertY");
const drawerGyroOnlyAds = document.getElementById("drawerGyroOnlyAds");
const drawerGyroSensRange = document.getElementById("drawerGyroSensRange");
const drawerGyroSensVal = document.getElementById("drawerGyroSensVal");
const drawerGyroHttpsHint = document.getElementById("drawerGyroHttpsHint");
const drawerCacheTotal = document.getElementById("drawerCacheTotal");
const drawerBotDiffSelect = document.getElementById("drawerBotDiffSelect");
const drawerMapSelect = document.getElementById("drawerMapSelect");
const drawerClearCacheBtn = document.getElementById("drawerClearCacheBtn");
const drawerToggleHudBtn = document.getElementById("drawerToggleHudBtn");
const drawerEditHudBtn = document.getElementById("drawerEditHudBtn");
const drawerExitGameBtn = document.getElementById("drawerExitGameBtn");

const cs16Overlay = document.getElementById("cs16Overlay");
const overlayCacheBadge = document.getElementById("overlayCacheBadge");
const overlayDesc = document.getElementById("overlayDesc");
const modePcBtn = document.getElementById("modePcBtn");
const modeMobileBtn = document.getElementById("modeMobileBtn");
const mpModeTabs = document.querySelectorAll(".mp-tab");
const mpPanel = document.getElementById("mpPanel");
const mpHostBox = document.getElementById("mpHostBox");
const mpJoinBox = document.getElementById("mpJoinBox");
const mpRoomCodeBadge = document.getElementById("mpRoomCodeBadge");
const mpCopyLinkBtn = document.getElementById("mpCopyLinkBtn");
const mpPublicToggle = document.getElementById("mpPublicToggle");
const mpJoinCodeInput = document.getElementById("mpJoinCodeInput");
const mpRefreshRoomsBtn = document.getElementById("mpRefreshRoomsBtn");
const mpPublicRoomsList = document.getElementById("mpPublicRoomsList");
const mpStatusText = document.getElementById("mpStatusText");
const mpCreateOfferBtn = document.getElementById("mpCreateOfferBtn");
const mpManualOfferOut = document.getElementById("mpManualOfferOut");
const mpManualAnswerInput = document.getElementById("mpManualAnswerInput");
const mpApplyAnswerBtn = document.getElementById("mpApplyAnswerBtn");
const mpManualOfferInput = document.getElementById("mpManualOfferInput");
const mpAcceptOfferBtn = document.getElementById("mpAcceptOfferBtn");
const mpManualAnswerOut = document.getElementById("mpManualAnswerOut");
const playerNameInput = document.getElementById("playerNameInput");
const startMapSelect = document.getElementById("startMapSelect");
const qualitySelect = document.getElementById("qualitySelect");
const botCountSelect = document.getElementById("botCountSelect");
const botDifficultySelect = document.getElementById("botDifficultySelect");
const downloadProgressWrap = document.getElementById("downloadProgressWrap");
const downloadProgressBar = document.getElementById("downloadProgressBar");
const downloadProgressText = document.getElementById("downloadProgressText");
const launchStatusText = document.getElementById("launchStatusText");
const playCsBtn = document.getElementById("playCsBtn");

const storageQuotaText = document.getElementById("storageQuotaText");
const cachedTotalText = document.getElementById("cachedTotalText");
const cacheList = document.getElementById("cacheList");
const localZipInput = document.getElementById("localZipInput");
const uploadZipBtn = document.getElementById("uploadZipBtn");
const clearCacheBtn = document.getElementById("clearCacheBtn");
const quitXashBtn = document.getElementById("quitXashBtn");
const xashConsoleLog = document.getElementById("xashConsoleLog");
const xashCmdInput = document.getElementById("xashCmdInput");
const xashSendCmdBtn = document.getElementById("xashSendCmdBtn");

// Isolate UI overlay clicks & touches from Emscripten SDL2's handlers without blocking fast touch scrolling
for (const overlayEl of [hudQuickBar, numpadBar, hudEditorBar, mobileSettingsDrawer, cs16Overlay]) {
  if (!overlayEl) continue;
  for (const evt of ["mousedown", "mouseup"]) {
    overlayEl.addEventListener(evt, (e) => e.stopPropagation());
  }
  for (const evt of ["touchstart", "touchmove", "touchend"]) {
    overlayEl.addEventListener(evt, (e) => e.stopPropagation(), { passive: true });
  }
}

// Isolate keyboard events in any form control or overlay from Xash3D's global window key listeners
for (const evt of ["keydown", "keyup", "keypress"]) {
  document.addEventListener(evt, (e) => {
    const tag = e.target?.tagName;
    const isFormEl =
      tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || Boolean(e.target?.isContentEditable);
    const modalClosed = cs16Modal.classList.contains("hidden");
    const overlayVisible = !cs16Overlay.classList.contains("hidden");
    const drawerVisible = !mobileSettingsDrawer.classList.contains("hidden");
    if (isFormEl || modalClosed || overlayVisible || drawerVisible) {
      e.stopPropagation();
    }
  });
}

const MAX_CONSOLE_LINES = 140;
const consoleRing = [];
let consoleFlushScheduled = false;

function flushConsoleDom() {
  consoleFlushScheduled = false;
  if (currentMode === "mobile" || toolsSidebar.classList.contains("hidden")) return;
  xashConsoleLog.textContent = consoleRing.join("\n") + (consoleRing.length ? "\n" : "");
  xashConsoleLog.scrollTop = xashConsoleLog.scrollHeight;
}

function appendConsoleLog(text) {
  consoleRing.push(String(text));
  if (consoleRing.length > MAX_CONSOLE_LINES) {
    consoleRing.splice(0, consoleRing.length - MAX_CONSOLE_LINES);
  }
  if (currentMode === "mobile" || toolsSidebar.classList.contains("hidden")) return;
  if (!consoleFlushScheduled) {
    consoleFlushScheduled = true;
    requestAnimationFrame(flushConsoleDom);
  }
}

window.addEventListener("error", (event) => {
  const msg = `[JS Xato] ${event.message || event.error?.message || "Noma'lum xato"}`;
  console.error(msg, event.error || event);
  appendConsoleLog(msg);
});

window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason?.message || String(event.reason || "Promise rad etildi");
  const msg = `[JS Xato] ${reason}`;
  console.error(msg, event.reason);
  appendConsoleLog(msg);
});

function getActivePackConfig(mode = currentMode) {
  return mode === "mobile" ? PACK_CONFIG.mobile : PACK_CONFIG.pc;
}

function getPrefsStorageKey(mode = currentMode) {
  return `${PREFS_KEY}_${mode}`;
}

function savePrefs(mode = currentMode) {
  try {
    localStorage.setItem(
      getPrefsStorageKey(mode),
      JSON.stringify({
        name: playerNameInput.value.trim() || "GameCloud",
        map: startMapSelect.value,
        quality: qualitySelect.value,
        bots: botCountSelect.value,
        botDifficulty: botDifficultySelect.value
      })
    );
  } catch {
    // Ignore
  }
}

function setLaunchOverlayVisible(visible) {
  cs16Overlay.classList.toggle("hidden", !visible);
  xashCanvasWrap.classList.toggle("overlay-open", Boolean(visible));
}

function setLaunchControlsDisabled(disabled) {
  playCsBtn.disabled = disabled;
  modePcBtn.disabled = disabled;
  modeMobileBtn.disabled = disabled;
  mpModeTabs.forEach((t) => {
    t.disabled = disabled;
  });
  mpJoinCodeInput.disabled = disabled;
  if (mpPublicToggle) mpPublicToggle.disabled = disabled;
  if (mpRefreshRoomsBtn) mpRefreshRoomsBtn.disabled = disabled;
  mpPublicRoomsList?.querySelectorAll(".mp-room-join-btn").forEach((btn) => {
    btn.disabled = disabled;
  });
  mpCreateOfferBtn.disabled = disabled;
  mpApplyAnswerBtn.disabled = disabled;
  mpAcceptOfferBtn.disabled = disabled;
  playerNameInput.disabled = disabled;
  startMapSelect.disabled = disabled;
  qualitySelect.disabled = disabled;
  botCountSelect.disabled = disabled;
  botDifficultySelect.disabled = disabled;
}

function getInviteUrl(code = hostRoomCode) {
  const u = new URL(window.location.href);
  u.searchParams.delete("mode");
  u.searchParams.delete("map");
  u.searchParams.set("play", "cs16");
  u.searchParams.set("join", String(code || "").trim().toUpperCase());
  return u.toString();
}

async function copyInviteLink(btnEl, code) {
  const url = getInviteUrl(code);
  let copied = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      copied = true;
    }
  } catch {
    copied = false;
  }
  if (!copied) {
    try {
      const ta = document.createElement("textarea");
      ta.value = url;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      copied = document.execCommand("copy");
      ta.remove();
    } catch {
      copied = false;
    }
  }
  if (btnEl) {
    const orig = btnEl.dataset.origLabel || btnEl.textContent;
    btnEl.dataset.origLabel = orig;
    btnEl.textContent = copied ? "Nusxalandi ✓" : "Nusxalanmadi";
    setTimeout(() => {
      btnEl.textContent = orig;
    }, 2000);
  }
  if (copied) {
    mpStatusText.textContent = "Taklif havolasi nusxalandi!";
  }
}

function updateMpDrawerInfo(roomCode = activeRoomCode, peerCount = activeMp?.getPeerCount?.() ?? 0) {
  const isMp = mpMode !== "solo" && Boolean(activeMp);
  drawerMpInfo.classList.toggle("hidden", !isMp);
  if (!isMp) return;
  const codeLabel = roomCode || "Qo‘lda";
  drawerRoomCode.textContent = codeLabel;
  drawerPeerCount.textContent = `Do‘stlar: ${peerCount}`;
  drawerCopyInviteBtn.classList.toggle("hidden", !roomCode || roomCode === "Qo‘lda");
  if (xashLauncher?.running) {
    xashStatusBadge.textContent =
      mpMode === "host"
        ? `Xona: ${codeLabel} • ${peerCount} do‘st`
        : `Ulangan: ${codeLabel}`;
  }
}

function destroyActiveMp() {
  if (activeMp) {
    try {
      activeMp.destroy();
    } catch {
      // Ignore cleanup errors
    }
    activeMp = null;
  }
  activeRoomCode = "";
  manualHostReady = false;
  manualJoinInfo = null;
  updateMpDrawerInfo("", 0);
}

function createMpInstance() {
  return new GameCloudMultiplayer({
    onStatus: (msg) => {
      if (!msg) return;
      mpStatusText.textContent = msg;
      if (isLaunching) {
        launchStatusText.textContent = msg;
      }
      appendConsoleLog(`[MP] ${msg}`);
    },
    onPeerCountChange: (count) => {
      updateMpDrawerInfo(activeRoomCode, count);
      appendConsoleLog(`[MP] Ulangan do‘stlar: ${count}`);
    },
    onRoomMeta: (meta) => {
      if (meta?.map) {
        appendConsoleLog(`[MP] Xona xaritasi: ${meta.map}`);
      }
    },
    onConnected: (info) => {
      mpStatusText.textContent =
        info?.transport === "relay"
          ? "Relay orqali ulandi (NAT aylanib o‘tildi)"
          : "P2P aloqa ulandi!";
      updateMpDrawerInfo(activeRoomCode, activeMp?.getPeerCount?.() ?? 1);
    },
    onError: (err) => {
      const msg = err?.message || String(err || "Multiplayer xatosi");
      mpStatusText.textContent = `Xato: ${msg}`;
      appendConsoleLog(`[MP Xato] ${msg}`);
    }
  });
}

function setRoomsListMessage(text) {
  if (!mpPublicRoomsList) return;
  const msg = document.createElement("span");
  msg.className = "small-muted";
  msg.textContent = text;
  mpPublicRoomsList.replaceChildren(msg);
}

/**
 * Fetch and safely render the list of public multiplayer rooms.
 */
async function refreshPublicRooms() {
  if (!mpPublicRoomsList) return;
  const reqSeq = ++publicRoomsReqSeq;
  if (mpRefreshRoomsBtn) mpRefreshRoomsBtn.disabled = true;
  setRoomsListMessage("Xonalar qidirilmoqda...");

  try {
    const rooms = await GameCloudMultiplayer.fetchPublicRooms({ timeoutMs: 3000 });
    if (reqSeq !== publicRoomsReqSeq) return;

    if (!Array.isArray(rooms) || rooms.length === 0) {
      setRoomsListMessage("Hozircha ochiq xonalar yo‘q.");
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const room of rooms) {
      const code = String(room?.roomCode || "").trim().toUpperCase();
      if (!code) continue;

      const item = document.createElement("div");
      item.className = "mp-room-item";

      const info = document.createElement("div");
      info.className = "mp-room-info";

      const codeEl = document.createElement("span");
      codeEl.className = "mp-room-code";
      codeEl.textContent = code;

      const metaEl = document.createElement("span");
      metaEl.className = "mp-room-meta";
      const hostName = String(room?.hostName || "Host").trim() || "Host";
      const mapName = String(room?.map || "de_dust2").trim() || "de_dust2";
      const players = Number.isFinite(Number(room?.players)) ? Number(room.players) : 1;
      const maxPlayers = Number.isFinite(Number(room?.maxPlayers)) ? Number(room.maxPlayers) : 16;
      metaEl.textContent = `${hostName} • ${mapName} (${players}/${maxPlayers})`;

      info.append(codeEl, metaEl);

      const joinBtn = document.createElement("button");
      joinBtn.type = "button";
      joinBtn.className = "btn btn-primary btn-xs mp-room-join-btn";
      joinBtn.textContent = "Kirish";
      joinBtn.disabled = isLaunching;
      joinBtn.addEventListener("click", () => {
        if (isLaunching) return;
        mpJoinCodeInput.value = code;
        mpStatusText.textContent = `Xona kodi: ${code}. Ulanilmoqda...`;
        startRealCs16();
      });

      item.append(info, joinBtn);
      fragment.appendChild(item);
    }

    if (!fragment.childNodes.length) {
      setRoomsListMessage("Hozircha ochiq xonalar yo‘q.");
      return;
    }
    mpPublicRoomsList.replaceChildren(fragment);
  } catch {
    if (reqSeq !== publicRoomsReqSeq) return;
    setRoomsListMessage("Xonalarni yuklab bo‘lmadi.");
  } finally {
    if (reqSeq === publicRoomsReqSeq && mpRefreshRoomsBtn) {
      mpRefreshRoomsBtn.disabled = isLaunching;
    }
  }
}

function setMpMode(mode) {
  const next = mode === "host" || mode === "join" ? mode : "solo";
  if (mpMode !== next && !hasBootedEngine && !isLaunching) {
    destroyActiveMp();
  }
  mpMode = next;
  mpModeTabs.forEach((tab) => {
    const isAct = tab.dataset.mpMode === next;
    tab.classList.toggle("active", isAct);
    tab.setAttribute("aria-selected", String(isAct));
  });
  mpPanel.classList.toggle("hidden", next === "solo");
  mpHostBox.classList.toggle("hidden", next !== "host");
  mpJoinBox.classList.toggle("hidden", next !== "join");
  if (next === "host") {
    if (!hostRoomCode) hostRoomCode = GameCloudMultiplayer.generateRoomCode();
    mpRoomCodeBadge.textContent = hostRoomCode;
    mpStatusText.textContent = "Do‘stingizga xona kodi yoki havolani yuboring.";
  } else if (next === "join") {
    const code = mpJoinCodeInput.value.trim().toUpperCase();
    mpStatusText.textContent = code
      ? `Xona kodi: ${code}. Boshlash tugmasini bosing.`
      : "Do‘stingiz bergan xona kodini kiriting.";
    refreshPublicRooms();
  } else {
    mpStatusText.textContent = "";
  }
}

function applyModeDefaults(mode, loadSavedForMode = true) {
  currentMode = mode === "mobile" ? "mobile" : "pc";
  const isMob = currentMode === "mobile";

  cs16Modal.classList.toggle("mobile-mode", isMob);
  overlayCloseBtn.classList.toggle("hidden", !isMob);
  modePcBtn.classList.toggle("active", !isMob);
  modeMobileBtn.classList.toggle("active", isMob);

  const { cores, ram, isLowRam, isWeakHw } = HW_PROFILE;
  deviceModeBadge.textContent = isMob
    ? `📱 Telefon rejimi (${cores} yadro${ram ? ` • ${ram} GB RAM` : ""}) • Yengil WASM`
    : `💻 PC rejimi (${cores} yadro${ram ? ` • ${ram} GB RAM` : ""}) • Yengil WASM`;

  let restored = false;
  if (loadSavedForMode) {
    try {
      const p = JSON.parse(localStorage.getItem(getPrefsStorageKey(currentMode)) || "null");
      if (p) {
        if (p.name) playerNameInput.value = p.name;
        if (p.map) startMapSelect.value = p.map;
        if (p.quality && QUALITY_RESOLUTIONS[p.quality]) qualitySelect.value = p.quality;
        if (p.bots !== undefined && p.bots !== "") {
          const bStr = String(p.bots);
          if (Array.from(botCountSelect.options).some((o) => o.value === bStr)) {
            botCountSelect.value = bStr;
          }
        }
        if (p.botDifficulty !== undefined && p.botDifficulty !== "") {
          const dStr = String(p.botDifficulty);
          if (Array.from(botDifficultySelect.options).some((o) => o.value === dStr)) {
            botDifficultySelect.value = dStr;
          }
        }
        restored = true;
      } else {
        // Carry over player nickname only from legacy v1 prefs so heavy old quality/bot defaults upgrade smoothly
        const legacy = JSON.parse(localStorage.getItem(`${LEGACY_PREFS_KEY}_${currentMode}`) || "null");
        if (legacy?.name) playerNameInput.value = legacy.name;
      }
    } catch {
      // Ignore
    }
  }

  if (!restored) {
    if (isMob) {
      qualitySelect.value = isLowRam || isWeakHw ? "ultra" : "fast";
      botCountSelect.value = isLowRam ? "2" : "4";
    } else {
      qualitySelect.value = isLowRam ? "potato" : isWeakHw ? "fast" : "pc";
      botCountSelect.value = isLowRam ? "2" : isWeakHw ? "4" : "10";
    }
  }

  syncCs16PrefsUI();
  refreshCacheUI().catch(() => {});
  updateRotateHint();
}

function syncDrawerSelects() {
  if (drawerBotDiffSelect && botDifficultySelect) {
    drawerBotDiffSelect.value = botDifficultySelect.value;
  }
  if (drawerMapSelect && startMapSelect) {
    drawerMapSelect.value = startMapSelect.value;
  }
}

function syncCs16PrefsUI() {
  if (volumeRange) volumeRange.value = String(cs16Prefs.volume);
  if (volumeVal) volumeVal.textContent = `${Math.round(cs16Prefs.volume * 100)}%`;
  if (touchSensRange) touchSensRange.value = String(cs16Prefs.touchSens);
  if (touchSensVal) touchSensVal.textContent = `${cs16Prefs.touchSens.toFixed(1)}x`;
  if (mouseSensRange) mouseSensRange.value = String(cs16Prefs.mouseSens);
  if (mouseSensVal) mouseSensVal.textContent = cs16Prefs.mouseSens.toFixed(1);
  if (zoomSensRange) zoomSensRange.value = String(cs16Prefs.zoomSens);
  if (zoomSensVal) zoomSensVal.textContent = cs16Prefs.zoomSens.toFixed(2);
  if (radarTypeSelect) radarTypeSelect.value = String(cs16Prefs.radarType ? 1 : 0);
  if (netGraphSelect) netGraphSelect.value = String(cs16Prefs.netGraph || 0);
  if (showFpsToggle) showFpsToggle.checked = Boolean(cs16Prefs.showFps);
  if (rightHandToggle) rightHandToggle.checked = Boolean(cs16Prefs.rightHand);
  if (fastSwitchToggle) fastSwitchToggle.checked = Boolean(cs16Prefs.fastSwitch);
  if (centerIdToggle) centerIdToggle.checked = Boolean(cs16Prefs.centerId);
  if (crosshairColorSelect) crosshairColorSelect.value = cs16Prefs.crosshairColor;
  if (crosshairSizeSelect) crosshairSizeSelect.value = cs16Prefs.crosshairSize;
  if (dynamicCrosshairToggle) dynamicCrosshairToggle.checked = Boolean(cs16Prefs.dynamicCrosshair);
  if (translucentCrosshairToggle) translucentCrosshairToggle.checked = Boolean(cs16Prefs.crosshairTranslucent);
  if (startMoneySelect) startMoneySelect.value = String(cs16Prefs.startMoney);
  if (roundTimeSelect) roundTimeSelect.value = String(cs16Prefs.roundTime);
  if (freezeTimeSelect) freezeTimeSelect.value = String(cs16Prefs.freezeTime);
  if (botChatterSelect) botChatterSelect.value = cs16Prefs.botChatter;
  if (friendlyFireToggle) friendlyFireToggle.checked = Boolean(cs16Prefs.friendlyFire);
  syncDrawerSelects();
}

function loadSavedPrefs() {
  applyModeDefaults(currentMode, true);
}

function setNumpadVisible(visible) {
  numpadBar?.classList.toggle("hidden", !visible);
  quickNumPadBtn?.classList.toggle("active", Boolean(visible));
}

function updateRotateHint() {
  if (currentMode !== "mobile" || !xashLauncher?.running) {
    rotateHint.classList.add("hidden");
    return;
  }
  const portrait = window.innerHeight > window.innerWidth;
  rotateHint.classList.toggle("hidden", !portrait);
}

async function requestScreenWakeLock() {
  if (currentMode !== "mobile" || !navigator.wakeLock?.request) return;
  if (wakeLock && !wakeLock.released) return;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => {
      wakeLock = null;
    });
  } catch {
    // Wake lock optional
  }
}

function releaseScreenWakeLock() {
  if (wakeLock && !wakeLock.released) {
    wakeLock.release().catch(() => {});
  }
  wakeLock = null;
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && currentMode === "mobile" && xashLauncher?.running) {
    requestScreenWakeLock();
  }
});

function syncFullscreenKeyboardLock() {
  if (document.fullscreenElement) {
    try {
      navigator.keyboard
        ?.lock?.([
          "KeyW",
          "KeyA",
          "KeyS",
          "KeyD",
          "KeyR",
          "KeyQ",
          "KeyE",
          "KeyG",
          "KeyB",
          "KeyF",
          "KeyT",
          "KeyM",
          "KeyN",
          "Tab",
          "Digit1",
          "Digit2",
          "Digit3",
          "Digit4",
          "Digit5",
          "F1",
          "F2",
          "F5"
        ])
        ?.catch?.(() => {});
    } catch {
      // Optional Keyboard Lock API
    }
  } else {
    try {
      navigator.keyboard?.unlock?.();
    } catch {
      // Optional
    }
  }
}

document.addEventListener("fullscreenchange", syncFullscreenKeyboardLock);

async function enterLandscapeFullscreen() {
  try {
    if (!document.fullscreenElement && xashCanvasWrap.requestFullscreen) {
      await xashCanvasWrap.requestFullscreen();
    }
  } catch {
    // Optional on iOS Safari
  }
  syncFullscreenKeyboardLock();
  if (currentMode === "mobile") {
    try {
      if (screen.orientation?.lock) {
        await screen.orientation.lock("landscape");
      }
    } catch {
      // Optional
    }
    requestScreenWakeLock();
  }
}

function renderCatalog() {
  const filtered = GAMES.filter((game) => {
    const matchesCategory =
      activeFilter === "all" ||
      (activeFilter === "ready" ? game.ready : game.category === activeFilter);
    const q = searchTerm.trim().toLowerCase();
    const matchesSearch =
      !q ||
      game.title.toLowerCase().includes(q) ||
      game.description.toLowerCase().includes(q);
    return matchesCategory && matchesSearch;
  });

  if (filtered.length === 0) {
    catalogGrid.innerHTML =
      '<div class="card"><p>Mos keladigan o‘yin topilmadi.</p></div>';
    return;
  }

  catalogGrid.innerHTML = filtered
    .map(
      (game) => `
      <article class="game-card">
        <div class="game-card-banner ${game.bannerClass}">
          <span class="game-tag ${game.ready ? "" : "soon"}">${game.tagText}</span>
          <h3>${game.title}</h3>
        </div>
        <div class="game-card-body">
          <p>${game.description}</p>
          <div class="game-chips">
            ${game.chips.map((c) => `<span class="chip">${c}</span>`).join("")}
          </div>
          <div class="game-card-actions">
            ${
              game.ready
                ? `<button class="btn btn-primary btn-sm" data-open-game="${game.id}" type="button">O‘ynash</button>`
                : `<button class="btn btn-ghost btn-sm" disabled type="button">Tez kunda</button>`
            }
          </div>
        </div>
      </article>
    `
    )
    .join("");
}

async function refreshCacheUI() {
  const seq = ++cacheUiSeq;
  const modeAtStart = currentMode;
  const cfg = getActivePackConfig(modeAtStart);

  // Read lightweight metadata only (0 bytes of binary ZIP blobs loaded into RAM!)
  const [allMeta, quota] = await Promise.all([
    storage.listPackMeta(null),
    storage.getStorageQuota()
  ]);

  if (seq !== cacheUiSeq) return; // Discard stale response after rapid mode toggle

  const metaById = new Map(allMeta.map((m) => [m.id, m]));
  const activeReady = cfg.requiredPacks.every((req) => metaById.has(req.id));
  const activeBytes = cfg.requiredPacks.reduce((sum, req) => sum + (metaById.get(req.id)?.size || 0), 0);
  const totalBytes = allMeta.reduce((sum, p) => sum + (p.size || 0), 0);
  const totalFormatted = formatBytes(totalBytes);
  const activeFormatted = formatBytes(activeBytes);

  cacheStatusText.textContent = `Kesh: ${totalFormatted}`;
  cachedTotalText.textContent = totalFormatted;
  drawerCacheTotal.textContent = activeFormatted;
  storageQuotaText.textContent = quota.label;

  const cores = navigator.hardwareConcurrency || 4;
  const ram = navigator.deviceMemory || null;

  if (activeReady) {
    overlayCacheBadge.textContent = `${modeAtStart === "mobile" ? "📱 Mobil" : "💻 PC"} kesh tayyor • ${activeFormatted}`;
    overlayDesc.textContent =
      modeAtStart === "mobile"
        ? `Qurilma (${cores} yadro${ram ? ` • ${ram} GB RAM` : ""}): o‘yin fayllari saqlangan, darhol ochiladi.`
        : "O‘yin fayllari qurilmangizda tayyor. Qayta yuklamasdan darhol ishga tushadi.";
    playCsBtn.textContent = "CS 1.6 ni boshlash";
  } else {
    overlayCacheBadge.textContent = `${modeAtStart === "mobile" ? "📱 Mobil paket" : "💻 PC paket"} • ${cfg.approxLabel}`;
    overlayDesc.textContent =
      modeAtStart === "mobile"
        ? `Birinchi kirishda yengil mobil paket (${cfg.approxLabel}) telefoningiz keshiga saqlanadi — keyin tez ochiladi.`
        : `Birinchi kirishda o‘yin ma’lumotlari (${cfg.approxLabel}) brauzer keshiga saqlanadi. Keyin darhol ochiladi.`;
    playCsBtn.textContent = "Yuklab olish va O‘ynash";
  }

  cacheList.replaceChildren();
  if (allMeta.length === 0) {
    const emptyMsg = document.createElement("p");
    emptyMsg.className = "small-muted";
    emptyMsg.textContent = "Hali fayl keshlanmagan.";
    cacheList.appendChild(emptyMsg);
    return;
  }

  for (const p of allMeta) {
    const row = document.createElement("div");
    row.className = "cache-item";

    const info = document.createElement("div");
    const nameEl = document.createElement("strong");
    nameEl.textContent = p.name;
    const sizeEl = document.createElement("div");
    sizeEl.className = "small-muted";
    sizeEl.textContent = `${formatBytes(p.size)} • ${p.gameId}`;
    info.append(nameEl, sizeEl);

    const delBtn = document.createElement("button");
    delBtn.className = "btn btn-danger btn-sm";
    delBtn.type = "button";
    delBtn.dataset.deletePack = p.id;
    delBtn.textContent = "O‘chirish";

    row.append(info, delBtn);
    cacheList.appendChild(row);
  }
}

let launchStartMs = 0;

function logStage(label) {
  const elapsed = Math.round(performance.now() - launchStartMs);
  const msg = `[GC +${elapsed}ms] ${label}`;
  console.log(msg);
  appendConsoleLog(msg);
}

function syncGyroUI({ active, text }) {
  gyroStatusBadge.textContent = text;
  drawerGyroStatus.textContent = text;
  const btnText = active ? "Giroskopni o‘chirish" : "Giroskopni yoqish";
  gyroPowerBtn.textContent = btnText;
  drawerGyroPowerBtn.textContent = btnText;
  quickGyroBtn.classList.toggle("active", active);
}

function syncGyroPrefsInputs(prefs) {
  const sensStr = String(prefs.sensitivity);
  gyroSensRange.value = sensStr;
  gyroSensVal.textContent = Number(prefs.sensitivity).toFixed(1);
  drawerGyroSensRange.value = sensStr;
  drawerGyroSensVal.textContent = Number(prefs.sensitivity).toFixed(1);
  gyroInvertY.checked = prefs.invertY;
  drawerGyroInvertY.checked = prefs.invertY;
  gyroOnlyAds.checked = prefs.onlyAds;
  drawerGyroOnlyAds.checked = prefs.onlyAds;
}

function updateQuickBarVisibility() {
  const editing = Boolean(mobileControls?.editMode);
  const show = Boolean(xashLauncher?.running) && !editing && (currentMode === "mobile" || Boolean(mobileControls?.enabled));
  hudQuickBar.classList.toggle("hidden", !show);
}

function ensureMobileControls() {
  if (!mobileControls) {
    mobileControls = new MobileControlsManager({
      stageEl: xashCanvasWrap,
      canvasEl: xashCanvas,
      hudLayerEl: mobileHudLayer,
      editorBarEl: hudEditorBar,
      sendCommand: (cmd) => {
        xashLauncher?.sendCommand(cmd);
        if (cmd === "buy" || cmd === "chooseteam" || cmd === "radio1") {
          setNumpadVisible(true);
        }
      },
      onCommand: (cmd) => {
        if (cmd === "buy" || cmd === "chooseteam" || cmd === "radio1") {
          numpadBar?.classList.remove("hidden");
          quickNumPadBtn?.classList.add("active");
        } else if (cmd === "+attack" || cmd === "+attack2") {
          numpadBar?.classList.add("hidden");
          quickNumPadBtn?.classList.remove("active");
        }
      },
      sendLookDelta: (dx, dy) => xashLauncher?.sendLookDelta(dx, dy),
      onLookEnd: () => xashLauncher?.endLookTouch(),
      onGyroStatus: syncGyroUI,
      onEditModeChange: () => updateQuickBarVisibility()
    });
    mobileControls.setTouchSensitivity?.(cs16Prefs.touchSens);
    syncGyroPrefsInputs(mobileControls.gyroPrefs);
  }
  return mobileControls;
}

function setMobileHudEnabled(enabled) {
  const hud = ensureMobileControls();
  hud.setEnabled(enabled);
  if (enabled) {
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    xashLauncher?.enableTouchLookMode();
  } else {
    xashLauncher?.disableTouchLookMode();
    if (currentMode !== "mobile") {
      setNumpadVisible(false);
    }
  }
  const label = enabled ? "Tugmalar: Yoqiq" : "Tugmalar: O‘chiq";
  toggleMobileHudBtn.textContent = label;
  drawerToggleHudBtn.textContent = label;
  updateQuickBarVisibility();
}

function ensureXashLauncher() {
  if (!xashLauncher) {
    xashLauncher = new XashLauncher({
      canvas: xashCanvas,
      onLog: appendConsoleLog,
      // Only suppress Pointer Lock when mobile touch HUD is actually active (or during mobile mode)
      isMobileHudActive: () => currentMode === "mobile" || Boolean(mobileControls?.enabled),
      onStatus: (status) => {
        xashStatusBadge.textContent = status;
        launchStatusText.textContent = status;
      },
      onReady: () => {
        logStage("onReady");
        setLaunchOverlayVisible(false);
        document.body.classList.add("game-active");
        xashCanvasWrap.classList.add("game-running");
        if (activeMp) {
          updateMpDrawerInfo(activeRoomCode, activeMp.getPeerCount());
          if (mpMode === "host" && startMapSelect.value !== "menu") {
            setTimeout(() => {
              if (activeMp && mpMode === "host" && xashLauncher?.running) {
                activeMp.markServerReady?.();
              }
            }, 1500);
          }
        }
        if (currentMode === "mobile") {
          const startedInMenu = startMapSelect.value === "menu";
          // In Main Menu (Asosiy menyu), keep touch HUD hidden so taps hit Multiplayer / Create game / Ok directly!
          setMobileHudEnabled(!startedInMenu);
          if (!startedInMenu) {
            setNumpadVisible(true);
          }
          updateQuickBarVisibility();
          updateRotateHint();
        }
      },
      onMapLoaded: () => {
        if (activeMp && mpMode === "host") {
          activeMp.markServerReady?.();
        }
        if (currentMode === "mobile") {
          setMobileHudEnabled(true);
          setNumpadVisible(true);
          updateRotateHint();
        }
      },
      onDisconnect: () => {
        if (currentMode === "mobile") {
          setMobileHudEnabled(false);
          setNumpadVisible(false);
        }
      },
      onExit: () => {
        destroyActiveMp();
        document.body.classList.remove("game-active");
        xashCanvasWrap.classList.remove("game-running");
        releaseScreenWakeLock();
        setMobileHudEnabled(false);
        setNumpadVisible(false);
        mobileControls?.disableGyro();
        updateQuickBarVisibility();
        setLaunchOverlayVisible(true);
        updateRotateHint();
      }
    });
  }
  return xashLauncher;
}

async function toggleGyro() {
  const hud = ensureMobileControls();
  if (hud.gyroActive) {
    hud.disableGyro();
    if (!hud.enabled && currentMode !== "mobile") {
      xashLauncher?.disableTouchLookMode();
    }
  } else {
    const ok = await hud.enableGyro();
    if (ok) {
      xashLauncher?.enableTouchLookMode();
    } else if (!window.isSecureContext) {
      const host = lanInfo?.ips?.[0] || window.location.hostname;
      const port = lanInfo?.httpsPort || 8443;
      const httpsUrl = `https://${host}:${port}/?play=cs16&mode=mobile`;
      const html = `Giroskop uchun HTTPS manzildan kiring: <a href="${httpsUrl}">${httpsUrl}</a>`;
      gyroHttpsHint.innerHTML = html;
      gyroHttpsHint.classList.remove("hidden");
      drawerGyroHttpsHint.innerHTML = html;
      drawerGyroHttpsHint.classList.remove("hidden");
    }
  }
}

async function loadNetworkInfo() {
  const host = window.location.hostname;
  const isLocalHost =
    host === "localhost" ||
    host === "127.0.0.1" ||
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  if (!isLocalHost) return;
  try {
    const res = await fetch("./api/network");
    if (!res.ok) return;
    lanInfo = await res.json();
    if (lanInfo.ips?.length) {
      const url = lanInfo.httpsPort
        ? `https://${lanInfo.ips[0]}:${lanInfo.httpsPort}/`
        : `http://${lanInfo.ips[0]}:${lanInfo.httpPort}/`;
      lanHttpsLink.href = url;
      lanHttpsLink.textContent = `${url}${lanInfo.httpsPort ? " (PC + Telefon + Giroskop)" : ""}`;
      lanBanner.classList.remove("hidden");
    }
  } catch {
    // Ignore when static hosted without /api/network
  }
}

const nextFrame = () => new Promise((r) => setTimeout(r, 25));

function exitCleanlyToCatalog() {
  releaseScreenWakeLock();
  const u = new URL(window.location.href);
  u.searchParams.delete("play");
  u.searchParams.delete("join");
  window.location.replace(u.toString());
}

async function startRealCs16() {
  if (isLaunching) return;

  // Emscripten Xash3D cannot safely initialize twice on the same canvas; reload cleanly into ?play=cs16
  if (hasBootedEngine) {
    savePrefs();
    const u = new URL(window.location.href);
    u.searchParams.set("play", "cs16");
    u.searchParams.set("mode", currentMode);
    if (mpMode === "join" && mpJoinCodeInput.value.trim()) {
      u.searchParams.set("join", mpJoinCodeInput.value.trim().toUpperCase());
    } else {
      u.searchParams.delete("join");
    }
    window.location.replace(u.toString());
    return;
  }

  isLaunching = true;
  setLaunchControlsDisabled(true);
  launchStartMs = performance.now();

  // Snapshot all user choices before any async work begins
  const launchMode = currentMode;
  const launchMpMode = mpMode;
  const isMob = launchMode === "mobile";
  const cfg = getActivePackConfig(launchMode);
  let chosenMap = startMapSelect.value;
  const chosenQuality = qualitySelect.value;
  const chosenBots =
    botCountSelect.value !== "" ? Number(botCountSelect.value) : HW_PROFILE.isLowRam ? 2 : isMob ? 4 : 6;
  const chosenDifficulty =
    botDifficultySelect.value !== ""
      ? Math.max(0, Math.min(3, Number(botDifficultySelect.value) || 0))
      : 1;
  const chosenName = playerNameInput.value;
  const lowRamMode = Boolean(
    HW_PROFILE.isLowRam ||
      isMob ||
      chosenQuality === "potato" ||
      chosenQuality === "ultra" ||
      chosenQuality === "fast"
  );
  // On <=4-thread / integrated-GPU laptops (e.g. i3-10100Y + UHD 615), unpack ONLY the selected map
  // to avoid ~120 MB RAM spikes & pagefile freezes on game entry without lowering chosen graphics quality!
  const singleMapUnpack = Boolean(
    lowRamMode || (HW_PROFILE.isWeakHw && chosenMap && chosenMap !== "menu")
  );
  savePrefs(launchMode);

  const abortCtrl = new AbortController();
  activeLaunchAbort = abortCtrl;

  // Create & resume AudioContext synchronously inside user click/tap gesture with low-latency interactive hint!
  let unlockedAudioCtx = null;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      try {
        unlockedAudioCtx = new AudioCtx({ latencyHint: "interactive" });
      } catch {
        unlockedAudioCtx = new AudioCtx();
      }
      if (unlockedAudioCtx.state === "suspended") {
        unlockedAudioCtx.resume().catch(() => {});
      }
    }
  } catch {
    unlockedAudioCtx = null;
  }

  if (isMob) {
    enterLandscapeFullscreen();
  }

  let succeeded = false;
  try {
    let multiplayerNet = null;
    let multiplayerRole = "solo";
    let connectAddress;
    let joinRoomCode = "";
    let isManualJoin = false;

    if (launchMpMode === "host") {
      multiplayerRole = "host";
      if (manualHostReady && activeMp) {
        multiplayerNet = activeMp;
      } else {
        destroyActiveMp();
        const mp = createMpInstance();
        activeMp = mp;
        activeRoomCode = hostRoomCode;
        launchStatusText.textContent = "Multiplayer xona yaratilmoqda...";
        logStage("mp hostRoom start");
        const hosted = await mp.hostRoom({
          roomCode: hostRoomCode,
          map: chosenMap,
          hostName: chosenName.trim() || "GameCloud",
          isPublic: Boolean(mpPublicToggle?.checked)
        });
        hostRoomCode = hosted?.roomCode || hostRoomCode;
        activeRoomCode = hostRoomCode;
        mpRoomCodeBadge.textContent = hostRoomCode;
        multiplayerNet = mp;
        logStage(`mp hostRoom ready (${hostRoomCode})`);
      }
      updateMpDrawerInfo(hostRoomCode, multiplayerNet.getPeerCount());
    } else if (launchMpMode === "join") {
      multiplayerRole = "client";
      if (manualJoinInfo && activeMp) {
        isManualJoin = true;
        multiplayerNet = activeMp;
        const joinInfo = manualJoinInfo;
        chosenMap = joinInfo?.map || "de_dust2";
        if (Array.from(startMapSelect.options).some((o) => o.value === chosenMap)) {
          startMapSelect.value = chosenMap;
        }
        connectAddress = `${joinInfo?.hostIp || "10.10.0.1"}:${joinInfo?.hostPort || 27015}`;
        updateMpDrawerInfo(activeRoomCode, multiplayerNet.getPeerCount());
      } else {
        const code = mpJoinCodeInput.value.trim().toUpperCase();
        if (!code) {
          throw new Error("Xona kodini kiriting (masalan: GC4829)");
        }
        joinRoomCode = code;
        destroyActiveMp();
        const mp = createMpInstance();
        activeMp = mp;
        activeRoomCode = code;
        multiplayerNet = mp;
        launchStatusText.textContent = `Xona qidirilmoqda (${code})...`;
        logStage(`mp peekRoom start (${code})`);
        const peek = await mp.peekRoom({
          roomCode: code,
          playerName: chosenName.trim() || "GameCloud",
          timeoutMs: 14000
        });
        // Match client map to host BEFORE pack selection & unpackPacksByIds (essential in Low-RAM mode)
        chosenMap = peek?.map || "de_dust2";
        if (Array.from(startMapSelect.options).some((o) => o.value === chosenMap)) {
          startMapSelect.value = chosenMap;
        }
        launchStatusText.textContent = `Xona topildi (${peek?.hostName || "Host"} • ${chosenMap}), fayllar tayyorlanmoqda...`;
        logStage(`mp peekRoom ready (${code}, map=${chosenMap})`);
        updateMpDrawerInfo(activeRoomCode, multiplayerNet.getPeerCount());
      }
    } else {
      destroyActiveMp();
    }

    if (abortCtrl.signal.aborted) {
      throw new DOMException("Bekor qilindi", "AbortError");
    }

    const allMetas = await storage.listPackMeta(null);
    let evicted = false;
    for (const m of allMetas) {
      // Preserve user-uploaded custom zips; only evict outdated auto-downloaded packs
      if (!m.isCustom && !VALID_AUTO_PACK_IDS.has(m.id)) {
        await storage.deletePack(m.id);
        evicted = true;
      }
    }
    if (evicted) {
      logStage("Eski kesh tozalandi");
      await refreshCacheUI();
    }

    const existingIds = new Set(allMetas.map((m) => m.id));
    // Require PC_EXTRA_PACK whenever an extra-only map is selected (on PC or mobile join) or full menu on PC
    const needsExtraPack = EXTRA_ONLY_MAPS.has(chosenMap) || (!isMob && chosenMap === "menu");
    const requiredForLaunch = needsExtraPack
      ? [...cfg.requiredPacks, PC_EXTRA_PACK]
      : [...cfg.requiredPacks];
    const missingReqs = requiredForLaunch.filter((req) => !existingIds.has(req.id));

    if (missingReqs.length > 0) {
      downloadProgressWrap.classList.remove("hidden");
      downloadProgressBar.style.width = "0%";
      downloadProgressText.textContent = "0%";
      launchStatusText.textContent = isMob
        ? "Yengil paket telefoningizga yuklanmoqda..."
        : "O‘yin fayllari yuklanmoqda...";
      logStage(`download start (${missingReqs.map((r) => r.name).join(", ")})`);

      const estTotal = missingReqs.reduce((s, r) => s + r.approxBytes, 0);
      let completedBytes = 0;

      for (const req of missingReqs) {
        const savedMeta = await storage.downloadChunkedPack({
          id: req.id,
          gameId: req.gameId,
          name: req.name,
          manifestUrl: req.manifestUrl,
          signal: abortCtrl.signal,
          onProgress: ({ loaded, total }) => {
            const denom = Math.max(estTotal, completedBytes + (total || req.approxBytes));
            const pct = Math.min(100, Math.round(((completedBytes + loaded) / denom) * 100));
            downloadProgressBar.style.width = `${Math.max(2, pct)}%`;
            downloadProgressText.textContent = `${pct}%`;
          }
        });
        completedBytes += savedMeta.size || req.approxBytes;
        existingIds.add(req.id);
      }

      logStage("download end");
      launchStatusText.textContent = "Qurilma xotirasiga saqlandi!";
      await refreshCacheUI();
    }

    if (abortCtrl.signal.aborted) {
      throw new DOMException("Bekor qilindi", "AbortError");
    }

    // Stream pack IDs in deterministic order (0 MB of compressed ZIPs pinned in JS heap!)
    const packIds = [BASE_PACK.id];
    // Include PC_EXTRA_PACK if required OR already cached (worker filters out 56 MB of HL1 bloat automatically)
    if (needsExtraPack || (!lowRamMode && existingIds.has(PC_EXTRA_PACK.id)) || (chosenMap === "de_nuke" && existingIds.has(PC_EXTRA_PACK.id)) || (chosenMap === "cs_italy" && existingIds.has(PC_EXTRA_PACK.id))) {
      if (existingIds.has(PC_EXTRA_PACK.id)) {
        packIds.push(PC_EXTRA_PACK.id);
      }
    }
    const customMetas = allMetas.filter((m) => m.isCustom && (m.gameId === cfg.gameId || m.gameId === "cs16"));
    const customPackIds = [];
    for (const cm of customMetas) {
      packIds.push(cm.id);
      customPackIds.push(cm.id);
    }

    if (missingReqs.length === 0) {
      logStage("Keshdan topildi (oqimli ochish)");
    }

    downloadProgressWrap.classList.add("hidden");
    launchStatusText.textContent = lowRamMode
      ? "Tezkor kam-RAM rejimida ochilmoqda..."
      : "Fayllar ochilmoqda (fon rejimida)...";
    logStage(`unzip start (lowRam=${lowRamMode}, map=${chosenMap})`);
    await nextFrame();

    let unpacked;
    try {
      unpacked = await storage.unpackPacksByIds(
        packIds,
        {
          selectedMap: chosenMap,
          lowRamMode: singleMapUnpack,
          customPackIds
        },
        abortCtrl.signal
      );
    } catch (unpackErr) {
      if (unpackErr?.name !== "AbortError") {
        for (const req of requiredForLaunch) {
          await storage.deletePack(req.id).catch(() => {});
        }
        await refreshCacheUI().catch(() => {});
        throw new Error(`Kesh fayli shikastlangan, tozalandi — qayta bosing (${unpackErr?.message || unpackErr})`);
      }
      throw unpackErr;
    }
    loadedMaps = new Set((unpacked.keptMaps || []).map((m) => m.toLowerCase()));
    const mbInfo = unpacked.stats ? `, ${formatBytes(unpacked.stats.totalBytes)}` : "";
    logStage(`unzip end (${unpacked.files.size} files${mbInfo})`);

    if (abortCtrl.signal.aborted) {
      throw new DOMException("Bekor qilindi", "AbortError");
    }

    if (launchMpMode === "join" && !isManualJoin && multiplayerNet) {
      launchStatusText.textContent = `Host bilan aloqa o‘rnatilmoqda (${joinRoomCode})...`;
      logStage(`mp connectToHost start (${joinRoomCode})`);
      const joinInfo = await multiplayerNet.connectToHost({
        roomCode: joinRoomCode,
        playerName: chosenName.trim() || "GameCloud",
        timeoutMs: 18000
      });
      connectAddress = `${joinInfo?.hostIp || "10.10.0.1"}:${joinInfo?.hostPort || 27015}`;
      updateMpDrawerInfo(activeRoomCode, multiplayerNet.getPeerCount());
      logStage(`mp connectToHost ready (${joinRoomCode}, ${joinInfo?.transport || "p2p"})`);
      if (abortCtrl.signal.aborted) {
        throw new DOMException("Bekor qilindi", "AbortError");
      }
    }

    launchStatusText.textContent = isMob
      ? "CS 1.6 yengil rejimda ishga tushmoqda..."
      : "WASM dvigatel ishga tushirilmoqda...";
    logStage("engine init start");
    await nextFrame();

    const res =
      QUALITY_RESOLUTIONS[chosenQuality] ||
      (isMob ? QUALITY_RESOLUTIONS.fast : QUALITY_RESOLUTIONS.pc);

    const launcher = ensureXashLauncher();
    hasBootedEngine = true;
    await launcher.launch({
      unpacked,
      playerName: chosenName,
      startMap: chosenMap,
      botCount: launchMpMode === "join" ? 0 : chosenBots,
      botDifficulty: chosenDifficulty,
      sensitivity: cs16Prefs.mouseSens,
      zoomSensitivity: isMob ? 0.85 : cs16Prefs.zoomSens,
      volume: cs16Prefs.volume,
      showFps: cs16Prefs.showFps,
      rightHand: cs16Prefs.rightHand,
      fastSwitch: cs16Prefs.fastSwitch,
      centerId: cs16Prefs.centerId,
      radarType: cs16Prefs.radarType,
      crosshairColor: cs16Prefs.crosshairColor,
      crosshairSize: cs16Prefs.crosshairSize,
      crosshairTranslucent: cs16Prefs.crosshairTranslucent,
      dynamicCrosshair: cs16Prefs.dynamicCrosshair,
      netGraph: cs16Prefs.netGraph,
      matchRules: {
        startMoney: cs16Prefs.startMoney,
        roundTime: cs16Prefs.roundTime,
        freezeTime: cs16Prefs.freezeTime,
        friendlyFire: cs16Prefs.friendlyFire,
        botChatter: cs16Prefs.botChatter
      },
      audioContext: unlockedAudioCtx,
      renderWidth: res.w,
      renderHeight: res.h,
      quality: chosenQuality,
      mobileMode: isMob,
      lowRamMode,
      multiplayerNet,
      multiplayerRole,
      connectAddress
    });
    unpacked = null;
    succeeded = true;
    if (multiplayerNet) {
      updateMpDrawerInfo(activeRoomCode, multiplayerNet.getPeerCount());
    }
  } catch (err) {
    destroyActiveMp();
    downloadProgressWrap.classList.add("hidden");
    if (unlockedAudioCtx && unlockedAudioCtx.state !== "closed") {
      unlockedAudioCtx.close().catch(() => {});
    }
    if (err?.name === "AbortError") {
      launchStatusText.textContent = "Yuklash bekor qilindi.";
      logStage("launch aborted");
    } else {
      launchStatusText.textContent = `Xatolik: ${err?.message || err}`;
      appendConsoleLog(`[Xato] ${err?.message || err}`);
    }
  } finally {
    if (activeLaunchAbort === abortCtrl) {
      activeLaunchAbort = null;
    }
    isLaunching = false;
    if (!succeeded) {
      setLaunchControlsDisabled(false);
    } else {
      playCsBtn.disabled = false;
    }
  }
}

function openCs16Modal() {
  cs16Modal.classList.remove("hidden");
  if (!xashLauncher?.running) {
    setLaunchOverlayVisible(true);
    if (!isLaunching) {
      launchStatusText.textContent = "";
    }
  }
  refreshCacheUI().catch(() => {});
}

function closeCs16Modal() {
  // Abort any in-flight download/unzip cleanly
  if (activeLaunchAbort) {
    activeLaunchAbort.abort();
    activeLaunchAbort = null;
  }
  destroyActiveMp();
  document.body.classList.remove("game-active");
  xashCanvasWrap.classList.remove("game-running");
  mobileSettingsDrawer.classList.add("hidden");
  setNumpadVisible(false);
  cs16Modal.classList.add("hidden");
  mobileControls?.disableGyro();
  mobileControls?.setEditMode(false);
  releaseScreenWakeLock();
  if (document.fullscreenElement) {
    document.exitFullscreen?.().catch(() => {});
  }
  if (hasBootedEngine) {
    xashLauncher?.quit();
    exitCleanlyToCatalog();
  }
}

// Events
searchInput.addEventListener("input", (e) => {
  searchTerm = e.target.value;
  renderCatalog();
});

filterPills.forEach((pill) => {
  pill.addEventListener("click", () => {
    filterPills.forEach((p) => p.classList.remove("active"));
    pill.classList.add("active");
    activeFilter = pill.dataset.category || "all";
    renderCatalog();
  });
});

catalogGrid.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-open-game]");
  if (btn?.dataset.openGame === "cs16") {
    openCs16Modal();
  }
});

document.getElementById("navPlayCsBtn").addEventListener("click", openCs16Modal);
document.getElementById("heroPlayBtn").addEventListener("click", openCs16Modal);
closeModalBtn.addEventListener("click", closeCs16Modal);
overlayCloseBtn.addEventListener("click", closeCs16Modal);
drawerExitGameBtn.addEventListener("click", closeCs16Modal);
playCsBtn.addEventListener("click", startRealCs16);

modePcBtn.addEventListener("click", () => {
  if (isLaunching || currentMode === "pc") return;
  savePrefs(currentMode);
  applyModeDefaults("pc", true);
});

modeMobileBtn.addEventListener("click", () => {
  if (isLaunching || currentMode === "mobile") return;
  savePrefs(currentMode);
  applyModeDefaults("mobile", true);
});

toggleToolsBtn.addEventListener("click", () => {
  toolsSidebar.classList.toggle("hidden");
  if (!toolsSidebar.classList.contains("hidden")) {
    flushConsoleDom();
  }
});

function toggleStageFullscreen() {
  if (!document.fullscreenElement) {
    enterLandscapeFullscreen();
  } else {
    try {
      navigator.keyboard?.unlock?.();
    } catch {
      // Optional
    }
    document.exitFullscreen?.().catch(() => {});
  }
}

fullscreenBtn.addEventListener("click", toggleStageFullscreen);
quickFsBtn.addEventListener("click", toggleStageFullscreen);

function handleToggleMobileHud() {
  if (!xashLauncher?.running && !cs16Overlay.classList.contains("hidden")) return;
  const hud = ensureMobileControls();
  setMobileHudEnabled(!hud.enabled);
}

toggleMobileHudBtn.addEventListener("click", handleToggleMobileHud);
drawerToggleHudBtn.addEventListener("click", () => {
  handleToggleMobileHud();
  mobileSettingsDrawer.classList.add("hidden");
});

editHudBtn.addEventListener("click", () => {
  if (!cs16Overlay.classList.contains("hidden")) return;
  const hud = ensureMobileControls();
  if (!hud.enabled) setMobileHudEnabled(true);
  hud.setEditMode(!hud.editMode);
});

quickEditHudBtn.addEventListener("click", () => {
  const hud = ensureMobileControls();
  if (!hud.enabled) setMobileHudEnabled(true);
  hud.setEditMode(!hud.editMode);
});

drawerEditHudBtn.addEventListener("click", () => {
  mobileSettingsDrawer.classList.add("hidden");
  const hud = ensureMobileControls();
  if (!hud.enabled) setMobileHudEnabled(true);
  hud.setEditMode(true);
});

function openMobileSettingsDrawer() {
  ensureMobileControls();
  updateMpDrawerInfo();
  syncCs16PrefsUI();
  mobileSettingsDrawer.classList.remove("hidden");
}

quickSettingsBtn.addEventListener("click", openMobileSettingsDrawer);

pcSettingsBtn.addEventListener("click", openMobileSettingsDrawer);

mpModeTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    if (isLaunching) return;
    setMpMode(tab.dataset.mpMode);
  });
});

mpCopyLinkBtn.addEventListener("click", () => {
  copyInviteLink(mpCopyLinkBtn, hostRoomCode);
});

mpRefreshRoomsBtn?.addEventListener("click", () => {
  if (isLaunching) return;
  refreshPublicRooms();
});

drawerCopyInviteBtn.addEventListener("click", () => {
  copyInviteLink(drawerCopyInviteBtn, activeRoomCode || hostRoomCode);
});

mpCreateOfferBtn.addEventListener("click", async () => {
  if (isLaunching) return;
  mpCreateOfferBtn.disabled = true;
  try {
    destroyActiveMp();
    const mp = createMpInstance();
    activeMp = mp;
    activeRoomCode = hostRoomCode;
    mpStatusText.textContent = "Taklif kodi yaratilmoqda...";
    const offer = await mp.createManualOffer({
      map: startMapSelect.value,
      hostName: playerNameInput.value.trim() || "GameCloud"
    });
    mpManualOfferOut.value = offer;
    mpManualOfferOut.select?.();
    manualHostReady = true;
    mpStatusText.textContent = "Taklif kodi tayyor! Do‘stingizga yuboring va javob kodini kiriting.";
  } catch (err) {
    destroyActiveMp();
    mpStatusText.textContent = `Xato: ${err?.message || err}`;
  } finally {
    mpCreateOfferBtn.disabled = false;
  }
});

mpApplyAnswerBtn.addEventListener("click", async () => {
  const answer = mpManualAnswerInput.value.trim();
  if (!answer || !activeMp) {
    mpStatusText.textContent = "Avval taklif kodi yarating va javob kodini kiriting.";
    return;
  }
  mpApplyAnswerBtn.disabled = true;
  try {
    await activeMp.applyManualAnswer(answer);
    mpStatusText.textContent = "Javob kodi qabul qilindi! Endi o‘yinni boshlang.";
  } catch (err) {
    mpStatusText.textContent = `Xato: ${err?.message || err}`;
  } finally {
    mpApplyAnswerBtn.disabled = false;
  }
});

mpAcceptOfferBtn.addEventListener("click", async () => {
  const offer = mpManualOfferInput.value.trim();
  if (!offer || isLaunching) {
    mpStatusText.textContent = "Host taklif kodini kiriting.";
    return;
  }
  mpAcceptOfferBtn.disabled = true;
  try {
    destroyActiveMp();
    const mp = createMpInstance();
    activeMp = mp;
    activeRoomCode = "Qo‘lda";
    mpStatusText.textContent = "Javob kodi yaratilmoqda...";
    const res = await mp.acceptManualOffer(offer);
    mpManualAnswerOut.value = res.answerCode;
    mpManualAnswerOut.select?.();
    manualJoinInfo = {
      map: res.map || "de_dust2",
      hostIp: "127.0.0.1",
      hostPort: 27015
    };
    mpStatusText.textContent = "Javob kodini Hostga yuboring, so‘ng O‘ynash tugmasini bosing.";
  } catch (err) {
    destroyActiveMp();
    mpStatusText.textContent = `Xato: ${err?.message || err}`;
  } finally {
    mpAcceptOfferBtn.disabled = false;
  }
});

closeMobileSettingsBtn.addEventListener("click", () => {
  mobileSettingsDrawer.classList.add("hidden");
});

quickNumPadBtn.addEventListener("click", () => {
  setNumpadVisible(numpadBar.classList.contains("hidden"));
});

closeNumpadBtn.addEventListener("click", () => {
  setNumpadVisible(false);
});

numpadBar?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-slot]");
  if (!btn) return;
  const slot = btn.dataset.slot;
  xashLauncher?.sendCommand(`slot${slot}`);
  if (slot === "10") {
    setNumpadVisible(false);
  }
});

numAutobuyBtn?.addEventListener("click", () => {
  xashLauncher?.sendCommand("autobuy");
  setNumpadVisible(false);
});

function applyBotDifficultyChoice(rawDiff) {
  const diffNum = Math.max(0, Math.min(3, Number(rawDiff) || 0));
  const diff = String(diffNum);
  if (Array.from(botDifficultySelect.options).some((o) => o.value === diff)) {
    botDifficultySelect.value = diff;
  }
  if (drawerBotDiffSelect && Array.from(drawerBotDiffSelect.options).some((o) => o.value === diff)) {
    drawerBotDiffSelect.value = diff;
  }
  savePrefs(currentMode);
  xashLauncher?.applyBotSettings({
    difficulty: diffNum,
    count: Number(botCountSelect.value || 4)
  });
}

function switchMapChoice(rawMap) {
  const targetMap = String(rawMap || "").trim().toLowerCase();
  if (!targetMap) return;
  if (Array.from(startMapSelect.options).some((o) => o.value === targetMap)) {
    startMapSelect.value = targetMap;
  }
  if (drawerMapSelect && Array.from(drawerMapSelect.options).some((o) => o.value === targetMap)) {
    drawerMapSelect.value = targetMap;
  }
  savePrefs(currentMode);
  if (!xashLauncher?.running) {
    mobileSettingsDrawer.classList.add("hidden");
    return;
  }
  if (targetMap === "menu") {
    xashLauncher.sendCommand("disconnect");
    mobileSettingsDrawer.classList.add("hidden");
    return;
  }
  if (loadedMaps.size > 0 && !loadedMaps.has(targetMap)) {
    mobileSettingsDrawer.classList.add("hidden");
    xashLauncher.quit();
    const u = new URL(window.location.href);
    u.searchParams.set("play", "cs16");
    u.searchParams.set("mode", currentMode);
    u.searchParams.set("map", targetMap);
    window.location.replace(u.toString());
    return;
  }
  xashLauncher.sendCommand("maxplayers 32");
  xashLauncher.sendCommand(`map ${targetMap}`);
  mobileSettingsDrawer.classList.add("hidden");
  setNumpadVisible(true);
}

drawerBotDiffSelect?.addEventListener("change", () => {
  applyBotDifficultyChoice(drawerBotDiffSelect.value);
});

drawerMapSelect?.addEventListener("change", () => {
  switchMapChoice(drawerMapSelect.value);
});

mobileSettingsDrawer.addEventListener("click", (e) => {
  const perfBtn = e.target.closest("[data-perf]");
  if (perfBtn) {
    const preset = perfBtn.dataset.perf;
    qualitySelect.value = preset;
    savePrefs(currentMode);
    xashLauncher?.applyLivePerformancePreset(preset);
    mobileSettingsDrawer.classList.add("hidden");
    return;
  }
  const botDiffBtn = e.target.closest("[data-bot-diff]");
  if (botDiffBtn) {
    applyBotDifficultyChoice(botDiffBtn.dataset.botDiff);
    mobileSettingsDrawer.classList.add("hidden");
    return;
  }
  const botCountBtn = e.target.closest("[data-bot-count]");
  if (botCountBtn) {
    const cnt = botCountBtn.dataset.botCount;
    botCountSelect.value = cnt;
    savePrefs(currentMode);
    xashLauncher?.applyBotSettings({ count: Number(cnt) });
    mobileSettingsDrawer.classList.add("hidden");
    return;
  }
  const cmdBtn = e.target.closest("[data-cmd]");
  if (!cmdBtn) return;
  const cmd = cmdBtn.dataset.cmd;
  if (cmd.startsWith("map ")) {
    switchMapChoice(cmd.slice(4));
    return;
  }
  xashLauncher?.sendCommand(cmd);
  mobileSettingsDrawer.classList.add("hidden");
  if (cmd === "chooseteam" || cmd === "buy" || cmd === "radio1") {
    setNumpadVisible(true);
  }
});

toggleGyroPanelBtn.addEventListener("click", () => {
  ensureMobileControls();
  gyroPanel.classList.toggle("hidden");
});

gyroPowerBtn.addEventListener("click", toggleGyro);
drawerGyroPowerBtn.addEventListener("click", toggleGyro);
quickGyroBtn.addEventListener("click", toggleGyro);

function onSensChange(val) {
  const num = Number(val);
  ensureMobileControls().setGyroPrefs({ sensitivity: num });
  syncGyroPrefsInputs(mobileControls.gyroPrefs);
}

gyroSensRange.addEventListener("input", () => onSensChange(gyroSensRange.value));
drawerGyroSensRange.addEventListener("input", () => onSensChange(drawerGyroSensRange.value));

function onInvertYChange(checked) {
  ensureMobileControls().setGyroPrefs({ invertY: checked });
  syncGyroPrefsInputs(mobileControls.gyroPrefs);
}

gyroInvertY.addEventListener("change", () => onInvertYChange(gyroInvertY.checked));
drawerGyroInvertY.addEventListener("change", () => onInvertYChange(drawerGyroInvertY.checked));

function onOnlyAdsChange(checked) {
  ensureMobileControls().setGyroPrefs({ onlyAds: checked });
  syncGyroPrefsInputs(mobileControls.gyroPrefs);
}

gyroOnlyAds.addEventListener("change", () => onOnlyAdsChange(gyroOnlyAds.checked));
drawerGyroOnlyAds.addEventListener("change", () => onOnlyAdsChange(drawerGyroOnlyAds.checked));

volumeRange?.addEventListener("input", () => {
  const v = Number(volumeRange.value);
  if (!Number.isFinite(v)) return;
  cs16Prefs.volume = v;
  if (volumeVal) volumeVal.textContent = `${Math.round(v * 100)}%`;
  xashLauncher?.setVolume?.(v);
  saveCs16Prefs();
});

touchSensRange?.addEventListener("input", () => {
  const v = Number(touchSensRange.value);
  if (!Number.isFinite(v)) return;
  cs16Prefs.touchSens = v;
  if (touchSensVal) touchSensVal.textContent = `${v.toFixed(1)}x`;
  ensureMobileControls()?.setTouchSensitivity?.(v);
  saveCs16Prefs();
});

mouseSensRange?.addEventListener("input", () => {
  const v = Number(mouseSensRange.value);
  if (!Number.isFinite(v)) return;
  cs16Prefs.mouseSens = v;
  if (mouseSensVal) mouseSensVal.textContent = v.toFixed(1);
  xashLauncher?.setMouseSensitivity?.(v);
  saveCs16Prefs();
});

zoomSensRange?.addEventListener("input", () => {
  const v = Number(zoomSensRange.value);
  if (!Number.isFinite(v)) return;
  cs16Prefs.zoomSens = v;
  if (zoomSensVal) zoomSensVal.textContent = v.toFixed(2);
  xashLauncher?.setZoomSensitivity?.(v);
  saveCs16Prefs();
});

radarTypeSelect?.addEventListener("change", () => {
  cs16Prefs.radarType = Number(radarTypeSelect.value) ? 1 : 0;
  xashLauncher?.setHudOptions?.({ radarType: cs16Prefs.radarType });
  saveCs16Prefs();
});

netGraphSelect?.addEventListener("change", () => {
  const ng = Number(netGraphSelect.value) || 0;
  cs16Prefs.netGraph = ng === 1 || ng === 3 ? ng : 0;
  xashLauncher?.setHudOptions?.({ netGraph: cs16Prefs.netGraph });
  saveCs16Prefs();
});

showFpsToggle?.addEventListener("change", () => {
  const checked = Boolean(showFpsToggle.checked);
  cs16Prefs.showFps = checked;
  xashLauncher?.setShowFps?.(checked);
  saveCs16Prefs();
});

rightHandToggle?.addEventListener("change", () => {
  const checked = Boolean(rightHandToggle.checked);
  cs16Prefs.rightHand = checked;
  xashLauncher?.setRightHand?.(checked);
  saveCs16Prefs();
});

fastSwitchToggle?.addEventListener("change", () => {
  const checked = Boolean(fastSwitchToggle.checked);
  cs16Prefs.fastSwitch = checked;
  xashLauncher?.setHudOptions?.({ fastSwitch: checked });
  saveCs16Prefs();
});

centerIdToggle?.addEventListener("change", () => {
  const checked = Boolean(centerIdToggle.checked);
  cs16Prefs.centerId = checked;
  xashLauncher?.setHudOptions?.({ centerId: checked });
  saveCs16Prefs();
});

crosshairColorSelect?.addEventListener("change", () => {
  cs16Prefs.crosshairColor = crosshairColorSelect.value;
  xashLauncher?.setCrosshair?.({ color: cs16Prefs.crosshairColor });
  saveCs16Prefs();
});

crosshairSizeSelect?.addEventListener("change", () => {
  cs16Prefs.crosshairSize = crosshairSizeSelect.value;
  xashLauncher?.setCrosshair?.({ size: cs16Prefs.crosshairSize });
  saveCs16Prefs();
});

dynamicCrosshairToggle?.addEventListener("change", () => {
  cs16Prefs.dynamicCrosshair = Boolean(dynamicCrosshairToggle.checked);
  xashLauncher?.setCrosshair?.({ dynamic: cs16Prefs.dynamicCrosshair });
  saveCs16Prefs();
});

translucentCrosshairToggle?.addEventListener("change", () => {
  cs16Prefs.crosshairTranslucent = Boolean(translucentCrosshairToggle.checked);
  xashLauncher?.setCrosshair?.({ translucent: cs16Prefs.crosshairTranslucent });
  saveCs16Prefs();
});

startMoneySelect?.addEventListener("change", () => {
  cs16Prefs.startMoney = Number(startMoneySelect.value) || 800;
  xashLauncher?.applyMatchRules?.({ startMoney: cs16Prefs.startMoney });
  saveCs16Prefs();
});

roundTimeSelect?.addEventListener("change", () => {
  cs16Prefs.roundTime = Number(roundTimeSelect.value) || 2.5;
  xashLauncher?.applyMatchRules?.({ roundTime: cs16Prefs.roundTime });
  saveCs16Prefs();
});

freezeTimeSelect?.addEventListener("change", () => {
  cs16Prefs.freezeTime = Number(freezeTimeSelect.value);
  xashLauncher?.applyMatchRules?.({ freezeTime: cs16Prefs.freezeTime });
  saveCs16Prefs();
});

botChatterSelect?.addEventListener("change", () => {
  cs16Prefs.botChatter = botChatterSelect.value || "normal";
  xashLauncher?.applyMatchRules?.({ botChatter: cs16Prefs.botChatter });
  saveCs16Prefs();
});

friendlyFireToggle?.addEventListener("change", () => {
  cs16Prefs.friendlyFire = Boolean(friendlyFireToggle.checked);
  xashLauncher?.applyMatchRules?.({ friendlyFire: cs16Prefs.friendlyFire });
  saveCs16Prefs();
});

drawerRestartRoundBtn?.addEventListener("click", () => {
  xashLauncher?.restartRound?.();
  mobileSettingsDrawer.classList.add("hidden");
});

xashCanvas?.addEventListener("mousedown", () => {
  if (currentMode !== "mobile" && document.activeElement && document.activeElement !== xashCanvas) {
    document.activeElement.blur?.();
  }
});

const CS16_PROTECTED_KEYS = new Set(["Tab", "F1", "F2", "F3", "F5", "Space"]);
const CS16_CTRL_PROTECTED_CODES = new Set([
  "KeyW",
  "KeyR",
  "KeyD",
  "KeyS",
  "KeyF",
  "KeyA",
  "Digit1",
  "Digit2",
  "Digit3",
  "Digit4",
  "Digit5"
]);

document.addEventListener("keydown", (e) => {
  if (cs16Modal.classList.contains("hidden") || !xashLauncher?.running) return;
  const activeTag = document.activeElement?.tagName;
  if (
    activeTag === "INPUT" ||
    activeTag === "TEXTAREA" ||
    activeTag === "SELECT" ||
    document.activeElement?.isContentEditable
  ) {
    return;
  }
  if (CS16_PROTECTED_KEYS.has(e.code) || CS16_PROTECTED_KEYS.has(e.key)) {
    e.preventDefault();
    return;
  }
  if (e.ctrlKey && CS16_CTRL_PROTECTED_CODES.has(e.code)) {
    e.preventDefault();
  }
});

uploadZipBtn.addEventListener("click", async () => {
  const file = localZipInput.files?.[0];
  if (!file) return;
  uploadZipBtn.disabled = true;
  try {
    await storage.saveLocalFile(file, getActivePackConfig().gameId);
    localZipInput.value = "";
    await refreshCacheUI();
    appendConsoleLog(`[GameCloud] Qo‘shimcha arxiv saqlandi: ${file.name}`);
  } catch (err) {
    appendConsoleLog(`[Xato] ${err?.message || err}`);
    launchStatusText.textContent = `Xatolik: ${err?.message || err}`;
  } finally {
    uploadZipBtn.disabled = false;
  }
});

clearCacheBtn.addEventListener("click", async () => {
  await storage.clearPacks(null);
  await refreshCacheUI();
});

drawerClearCacheBtn.addEventListener("click", async () => {
  await storage.clearPacks(null);
  await refreshCacheUI();
});

cacheList.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-delete-pack]");
  if (!btn) return;
  await storage.deletePack(btn.dataset.deletePack);
  await refreshCacheUI();
});

quitXashBtn.addEventListener("click", () => {
  destroyActiveMp();
  xashLauncher?.quit();
  if (hasBootedEngine) {
    const u = new URL(window.location.href);
    u.searchParams.set("play", "cs16");
    u.searchParams.set("mode", currentMode);
    u.searchParams.delete("join");
    window.location.replace(u.toString());
  } else {
    setLaunchOverlayVisible(true);
  }
});

function submitConsoleCmd() {
  const raw = xashCmdInput.value.trim();
  xashCmdInput.value = "";
  if (!raw) return;
  if (/^quit\b/i.test(raw)) {
    quitXashBtn.click();
    return;
  }
  xashLauncher?.sendCommand(raw);
}

xashSendCmdBtn.addEventListener("click", submitConsoleCmd);
xashCmdInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    submitConsoleCmd();
  }
});

window.addEventListener("resize", updateRotateHint);

renderCatalog();
loadSavedPrefs();
const urlMap = urlParams.get("map");
if (urlMap && Array.from(startMapSelect.options).some((o) => o.value === urlMap)) {
  startMapSelect.value = urlMap;
}
const urlJoinCode = (urlParams.get("join") || "").trim().toUpperCase();
if (urlJoinCode) {
  mpJoinCodeInput.value = urlJoinCode;
  setMpMode("join");
}
loadNetworkInfo();
appendConsoleLog("GameCloud tayyor.");

if (urlParams.get("play") === "cs16" || urlJoinCode) {
  openCs16Modal();
}
