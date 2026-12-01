const LAYOUT_STORAGE_KEY = "gamecloud_hud_layout_v3";
const GYRO_STORAGE_KEY = "gamecloud_gyro_prefs_v1";
const TOUCH_PREFS_STORAGE_KEY = "gamecloud_touch_prefs_v1";

/**
 * Default button definitions (positions in % of stage width/height).
 */
export const DEFAULT_CONTROLS = [
  { id: "joystick", label: "Harakat", type: "joystick", x: 14, y: 74, size: 124, opacity: 0.78, visible: true },
  { id: "fire", label: "OTISH", type: "hold", cmdDown: "+attack", cmdUp: "-attack", aimDrag: true, style: "fire", x: 89, y: 72, size: 74, opacity: 0.88, visible: true },
  { id: "fireLeft", label: "OTISH", type: "hold", cmdDown: "+attack", cmdUp: "-attack", style: "fire", x: 11, y: 34, size: 64, opacity: 0.82, visible: false },
  { id: "scope", label: "ZOOM", type: "pulse", cmdDown: "+attack2", cmdUp: "-attack2", pulseMs: 105, aimDrag: true, x: 89, y: 48, size: 58, opacity: 0.8, visible: true },
  { id: "jump", label: "SAKRASH", type: "hold", cmdDown: "+jump", cmdUp: "-jump", x: 78, y: 80, size: 56, opacity: 0.8, visible: true },
  { id: "crouch", label: "O‘TIR", type: "toggle", cmdDown: "+duck", cmdUp: "-duck", x: 69, y: 82, size: 52, opacity: 0.78, visible: true },
  { id: "walk", label: "SEKIN", type: "toggle", cmdDown: "+speed", cmdUp: "-speed", x: 9, y: 52, size: 46, opacity: 0.76, visible: true },
  { id: "reload", label: "R", type: "tap", cmdDown: "+reload", cmdUp: "-reload", x: 78, y: 58, size: 52, opacity: 0.8, visible: true },
  { id: "buy", label: "DO‘KON", type: "cmd", cmd: "buy", x: 92, y: 18, size: 56, opacity: 0.82, visible: true },
  { id: "autobuy", label: "F1", type: "cmd", cmd: "autobuy", x: 84, y: 18, size: 46, opacity: 0.78, visible: true },
  { id: "lastinv", label: "Q", type: "cmd", cmd: "lastinv", x: 69, y: 62, size: 48, opacity: 0.76, visible: true },
  { id: "slot1", label: "1", type: "cmd", cmd: "slot1", x: 38, y: 89, size: 42, opacity: 0.78, visible: true },
  { id: "slot2", label: "2", type: "cmd", cmd: "slot2", x: 44, y: 89, size: 42, opacity: 0.78, visible: true },
  { id: "slot3", label: "3", type: "cmd", cmd: "slot3", x: 50, y: 89, size: 42, opacity: 0.78, visible: true },
  { id: "slot4", label: "4", type: "cmd", cmd: "slot4", x: 56, y: 89, size: 42, opacity: 0.78, visible: true },
  { id: "slot5", label: "C4", type: "cmd", cmd: "slot5", x: 62, y: 89, size: 42, opacity: 0.78, visible: true },
  { id: "use", label: "E", type: "hold", cmdDown: "+use", cmdUp: "-use", x: 81, y: 36, size: 50, opacity: 0.78, visible: true },
  { id: "drop", label: "G", type: "cmd", cmd: "drop", x: 73, y: 36, size: 46, opacity: 0.74, visible: true },
  { id: "team", label: "JAMOA", type: "cmd", cmd: "chooseteam", x: 9, y: 40, size: 50, opacity: 0.78, visible: true },
  { id: "score", label: "TAB", type: "hold", cmdDown: "+showscores", cmdUp: "-showscores", x: 21, y: 18, size: 44, opacity: 0.72, visible: true },
  { id: "radio", label: "RADIO", type: "cmd", cmd: "radio1", x: 9, y: 26, size: 46, opacity: 0.72, visible: false },
  { id: "flashlight", label: "F", type: "cmd", cmd: "impulse 100", x: 76, y: 18, size: 44, opacity: 0.72, visible: false },
  { id: "spray", label: "T", type: "cmd", cmd: "impulse 201", x: 68, y: 18, size: 44, opacity: 0.72, visible: false }
];

const CLAW_PRESET_OVERRIDES = {
  fireLeft: { x: 11, y: 26, size: 68, visible: true },
  scope: { x: 89, y: 26, size: 64, visible: true },
  jump: { x: 89, y: 50, size: 60, visible: true },
  crouch: { x: 89, y: 74, size: 58, visible: true },
  fire: { x: 78, y: 74, size: 70, visible: true },
  reload: { x: 77, y: 50, size: 52, visible: true }
};

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function cloneDefaults() {
  return DEFAULT_CONTROLS.map((c) => ({ ...c }));
}

function safeSetPointerCapture(el, pointerId) {
  try {
    el.setPointerCapture?.(pointerId);
  } catch {
    // Synthetic or inactive pointerId
  }
}

/**
 * Provides customizable drag-and-drop mobile HUD controls, multi-touch aim,
 * and DeviceMotion/DeviceOrientation gyroscope aiming for Xash3D CS 1.6.
 */
export class MobileControlsManager {
  constructor(opts) {
    this.stageEl = opts.stageEl;
    this.canvasEl = opts.canvasEl;
    this.hudLayerEl = opts.hudLayerEl;
    this.editorBarEl = opts.editorBarEl;
    this.sendCommand = opts.sendCommand;
    this.sendLookDelta = opts.sendLookDelta;
    this.onLookEnd = opts.onLookEnd || (() => {});
    this.onGyroStatus = opts.onGyroStatus || (() => {});
    this.onEditModeChange = opts.onEditModeChange || (() => {});
    this.onCommand = typeof opts.onCommand === "function" ? opts.onCommand : null;

    this.enabled = false;
    this.editMode = false;
    this.selectedId = "fire";
    this.controls = this.loadLayout();
    this.gyroPrefs = this.loadGyroPrefs();
    this.touchSensitivity = this.loadTouchSensitivity();

    this.gyroActive = false;
    this._gyroEnabling = false;
    this.lastOrientation = { alpha: 0, beta: 0, gamma: 0 };
    this._hasLastOrientation = false;
    this.lastMotionTime = 0;
    this.gyroAccX = 0;
    this.gyroAccY = 0;

    // Multi-touch refcounted held states (prevents stuck fire/scope/jump and 4-finger claw conflicts)
    this.activeAdsControls = new Set();
    this.heldCmdSources = new Map(); // cmdUp -> Set<ctrlId>
    this._pulseTimers = new Map(); // cmdUp -> timeoutId
    this._pulsePending = new Map(); // cmdUp -> timeoutId
    this._scopeAdsUntil = 0;

    this.toggleStates = new Map(); // ctrlId -> boolean
    this.moveState = { forward: false, back: false, left: false, right: false };
    this.activeLookPointerId = null;
    this._activeLookSources = new Set(); // "surface" | "fire" | "gyro"
    this.lastLookPos = { x: 0, y: 0 };
    this.touchAccX = 0;
    this.touchAccY = 0;

    // rAF-coalesced look & gyro delta buffer (flushes at most once per animation frame)
    this._pendingLookX = 0;
    this._pendingLookY = 0;
    this._lookRafId = 0;
    this._flushLookRaf = () => {
      this._lookRafId = 0;
      const dx = this._pendingLookX;
      const dy = this._pendingLookY;
      if (dx !== 0 || dy !== 0) {
        this._pendingLookX = 0;
        this._pendingLookY = 0;
        this.sendLookDelta(dx, dy);
      }
    };

    // Cached screen orientation angle (avoids reading screen.orientation inside 100-200 Hz devicemotion)
    this._screenAngle = this._readScreenAngle();
    this._updateScreenAngle = () => {
      this._screenAngle = this._readScreenAngle();
    };
    window.addEventListener("orientationchange", this._updateScreenAngle, { passive: true });
    window.addEventListener("resize", this._updateScreenAngle, { passive: true });
    document.addEventListener("fullscreenchange", this._updateScreenAngle);
    document.addEventListener("webkitfullscreenchange", this._updateScreenAngle);
    screen?.orientation?.addEventListener?.("change", this._updateScreenAngle);

    this.elementMap = new Map();
    this.bindEditorToolbar();
    this.bindLookSurface();
    this.renderButtons();
  }

  loadLayout() {
    try {
      const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
      if (!raw) return cloneDefaults();
      const saved = JSON.parse(raw);
      if (!Array.isArray(saved)) return cloneDefaults();
      const byId = new Map(saved.map((item) => [item.id, item]));
      return DEFAULT_CONTROLS.map((def) => {
        const s = byId.get(def.id);
        if (!s) return { ...def };
        return {
          ...def,
          x: typeof s.x === "number" ? clamp(s.x, 3, 97) : def.x,
          y: typeof s.y === "number" ? clamp(s.y, 5, 95) : def.y,
          size: typeof s.size === "number" ? clamp(s.size, 40, 170) : def.size,
          opacity: typeof s.opacity === "number" ? clamp(s.opacity, 0.2, 1) : def.opacity,
          visible: typeof s.visible === "boolean" ? s.visible : def.visible
        };
      });
    } catch {
      return cloneDefaults();
    }
  }

  saveLayout() {
    const compact = this.controls.map(({ id, x, y, size, opacity, visible }) => ({
      id,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      size: Math.round(size),
      opacity: Math.round(opacity * 100) / 100,
      visible
    }));
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore storage quota errors
    }
  }

  loadGyroPrefs() {
    try {
      const raw = localStorage.getItem(GYRO_STORAGE_KEY);
      if (!raw) return { sensitivity: 2.2, invertY: false, onlyAds: false };
      const parsed = JSON.parse(raw);
      return {
        sensitivity: typeof parsed.sensitivity === "number" ? clamp(parsed.sensitivity, 0.5, 6) : 2.2,
        invertY: Boolean(parsed.invertY),
        onlyAds: Boolean(parsed.onlyAds)
      };
    } catch {
      return { sensitivity: 2.2, invertY: false, onlyAds: false };
    }
  }

  saveGyroPrefs() {
    try {
      localStorage.setItem(GYRO_STORAGE_KEY, JSON.stringify(this.gyroPrefs));
    } catch {
      // Ignore
    }
  }

  loadTouchSensitivity() {
    try {
      const raw = localStorage.getItem(TOUCH_PREFS_STORAGE_KEY);
      if (!raw) return 1.0;
      const parsed = JSON.parse(raw);
      return typeof parsed.touchSensitivity === "number" && Number.isFinite(parsed.touchSensitivity)
        ? clamp(parsed.touchSensitivity, 0.3, 3.0)
        : 1.0;
    } catch {
      return 1.0;
    }
  }

  saveTouchSensitivity() {
    try {
      localStorage.setItem(
        TOUCH_PREFS_STORAGE_KEY,
        JSON.stringify({ touchSensitivity: this.touchSensitivity })
      );
    } catch {
      // Ignore
    }
  }

  getTouchSensitivity() {
    return this.touchSensitivity;
  }

  setTouchSensitivity(val) {
    const num = Number(val);
    this.touchSensitivity = Number.isFinite(num) ? clamp(num, 0.3, 3.0) : 1.0;
    this.saveTouchSensitivity();
    return this.touchSensitivity;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.hudLayerEl.classList.toggle("hidden", !this.enabled);
    if (!this.enabled) {
      if (this.editMode) this.setEditMode(false);
      this.releaseAllInputs();
    }
  }

  setEditMode(active) {
    this.editMode = Boolean(active);
    if (this.editMode && !this.enabled) {
      this.setEnabled(true);
    }
    this.hudLayerEl.classList.toggle("edit-mode", this.editMode);
    this.editorBarEl.classList.toggle("hidden", !this.editMode);
    if (this.editMode) {
      this.releaseAllInputs();
    } else if (this.gyroActive) {
      this._beginLookSource("gyro");
    }
    this.renderButtons();
    this.syncEditorFields();
    this.onEditModeChange(this.editMode);
  }

  applyPreset(presetName) {
    this.controls = cloneDefaults();
    if (presetName === "claw") {
      for (const ctrl of this.controls) {
        const over = CLAW_PRESET_OVERRIDES[ctrl.id];
        if (over) Object.assign(ctrl, over);
      }
    }
    this.saveLayout();
    this.renderButtons();
    this.syncEditorFields();
  }

  _pressHoldControl(ctrl) {
    if (ctrl.id === "fire" || ctrl.id === "fireLeft" || ctrl.id === "scope") {
      this.activeAdsControls.add(ctrl.id);
    }
    if (ctrl.id === "fire" || ctrl.id === "fireLeft") {
      this.onCommand?.(ctrl.cmdDown);
    }
    let set = this.heldCmdSources.get(ctrl.cmdUp);
    if (!set) {
      set = new Set();
      this.heldCmdSources.set(ctrl.cmdUp, set);
    }
    const wasEmpty = set.size === 0;
    set.add(ctrl.id);
    if (wasEmpty) {
      this.sendCommand(ctrl.cmdDown);
    }
  }

  _releaseHoldControl(ctrl) {
    this.activeAdsControls.delete(ctrl.id);
    if (ctrl.id === "fire" || ctrl.id === "fireLeft") {
      this._scopeAdsUntil = 0;
    }
    const set = this.heldCmdSources.get(ctrl.cmdUp);
    if (!set) return;
    set.delete(ctrl.id);
    if (set.size === 0) {
      this.heldCmdSources.delete(ctrl.cmdUp);
      this.sendCommand(ctrl.cmdUp);
    }
  }

  _triggerPulseControl(ctrl) {
    const cmdDown = ctrl.cmdDown;
    const cmdUp = ctrl.cmdUp;
    const pulseMs = ctrl.pulseMs || 105;
    this.onCommand?.(cmdDown);

    const schedulePulse = () => {
      this.sendCommand(cmdDown);
      const upId = setTimeout(() => {
        this._pulseTimers.delete(cmdUp);
        this.sendCommand(cmdUp);
      }, pulseMs);
      this._pulseTimers.set(cmdUp, upId);
    };

    const pendingTimer = this._pulsePending.get(cmdUp);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      this._pulsePending.delete(cmdUp);
    }

    const existingTimer = this._pulseTimers.get(cmdUp);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this._pulseTimers.delete(cmdUp);
      this.sendCommand(cmdUp);
    }

    if (existingTimer || pendingTimer) {
      const delayId = setTimeout(() => {
        this._pulsePending.delete(cmdUp);
        schedulePulse();
      }, 25);
      this._pulsePending.set(cmdUp, delayId);
    } else {
      schedulePulse();
    }
  }

  releaseAllInputs() {
    this.updateMoveAxes(0, 0);
    for (const [id, active] of this.toggleStates.entries()) {
      if (!active) continue;
      const ctrl = this.controls.find((c) => c.id === id);
      if (ctrl?.cmdUp) {
        this.sendCommand(ctrl.cmdUp);
      }
      const el = this.elementMap.get(id);
      if (el) {
        el.classList.remove("hud-toggled", "active");
      }
    }
    this.toggleStates.clear();
    for (const cmdUp of this.heldCmdSources.keys()) {
      this.sendCommand(cmdUp);
    }
    this.heldCmdSources.clear();
    for (const timerId of this._pulsePending.values()) {
      clearTimeout(timerId);
    }
    this._pulsePending.clear();
    for (const [cmdUp, timerId] of this._pulseTimers.entries()) {
      clearTimeout(timerId);
      this.sendCommand(cmdUp);
    }
    this._pulseTimers.clear();
    this._scopeAdsUntil = 0;
    this.activeAdsControls.clear();
    this.activeLookPointerId = null;
    this._activeLookSources.clear();
    if (this._lookRafId) {
      cancelAnimationFrame(this._lookRafId);
      this._lookRafId = 0;
    }
    this._pendingLookX = 0;
    this._pendingLookY = 0;
    this.touchAccX = 0;
    this.touchAccY = 0;
    this.onLookEnd();
  }

  getSelectedControl() {
    return this.controls.find((c) => c.id === this.selectedId) || this.controls[0];
  }

  renderButtons() {
    this.hudLayerEl.innerHTML = "";
    this.elementMap.clear();

    // Background transparent touch-look capture zone
    const lookZone = document.createElement("div");
    lookZone.className = "hud-look-zone";
    lookZone.dataset.role = "look-zone";
    this.hudLayerEl.appendChild(lookZone);

    for (const ctrl of this.controls) {
      if (!ctrl.visible && !this.editMode) continue;

      const el = document.createElement("div");
      el.className = `hud-ctrl ${ctrl.type === "joystick" ? "hud-joystick" : "hud-btn"}`;
      if (ctrl.style === "fire") el.classList.add("hud-fire");
      if (!ctrl.visible) el.classList.add("hud-hidden-item");
      if (this.editMode && ctrl.id === this.selectedId) el.classList.add("hud-selected");
      if (ctrl.type === "toggle" && this.toggleStates.get(ctrl.id)) {
        el.classList.add("hud-toggled", "active");
      }

      el.dataset.ctrlId = ctrl.id;
      el.style.left = `${ctrl.x}%`;
      el.style.top = `${ctrl.y}%`;
      el.style.width = `${ctrl.size}px`;
      el.style.height = `${ctrl.size}px`;
      el.style.opacity = String(ctrl.visible ? ctrl.opacity : 0.28);

      if (ctrl.type === "joystick") {
        const knob = document.createElement("div");
        knob.className = "hud-joy-knob";
        el.appendChild(knob);
        this.bindJoystick(el, knob, ctrl);
      } else {
        el.textContent = ctrl.label;
        this.bindActionButton(el, ctrl);
      }

      if (this.editMode) {
        this.bindDragInEditMode(el, ctrl);
      }

      this.hudLayerEl.appendChild(el);
      this.elementMap.set(ctrl.id, el);
    }
  }

  bindDragInEditMode(el, ctrl) {
    let dragging = false;
    let dragPointerId = null;
    let hudLayerRect = null;

    el.addEventListener("pointerdown", (e) => {
      if (!this.editMode || dragging) return;
      e.preventDefault();
      e.stopPropagation();
      this.selectedId = ctrl.id;
      this.elementMap.forEach((node, id) => {
        node.classList.toggle("hud-selected", id === ctrl.id);
      });
      this.syncEditorFields();

      dragging = true;
      dragPointerId = e.pointerId;
      hudLayerRect = this.hudLayerEl.getBoundingClientRect();
      safeSetPointerCapture(el, e.pointerId);
    });

    el.addEventListener("pointermove", (e) => {
      if (!dragging || e.pointerId !== dragPointerId || !this.editMode) return;
      e.preventDefault();
      const rect = hudLayerRect;
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      ctrl.x = clamp(((e.clientX - rect.left) / rect.width) * 100, 3, 97);
      ctrl.y = clamp(((e.clientY - rect.top) / rect.height) * 100, 5, 95);
      el.style.left = `${ctrl.x}%`;
      el.style.top = `${ctrl.y}%`;
    });

    const stopDrag = (e) => {
      if (!dragging || e.pointerId !== dragPointerId) return;
      dragging = false;
      dragPointerId = null;
      hudLayerRect = null;
      this.saveLayout();
    };

    el.addEventListener("pointerup", stopDrag);
    el.addEventListener("pointercancel", stopDrag);
  }

  bindJoystick(el, knob) {
    let activePid = null;
    let cx = 0;
    let cy = 0;
    let maxR = 1;
    let knobDx = 0;
    let knobDy = 0;
    let knobRafId = 0;

    const flushKnob = () => {
      knobRafId = 0;
      knob.style.transform = `translate3d(${knobDx}px, ${knobDy}px, 0)`;
    };

    const scheduleKnob = (dx, dy) => {
      knobDx = dx;
      knobDy = dy;
      if (!knobRafId) {
        knobRafId = requestAnimationFrame(flushKnob);
      }
    };

    const updateStick = (clientX, clientY) => {
      let dx = clientX - cx;
      let dy = clientY - cy;
      const distSq = dx * dx + dy * dy;
      if (distSq > maxR * maxR) {
        const inv = maxR / Math.sqrt(distSq);
        dx *= inv;
        dy *= inv;
      }
      scheduleKnob(dx, dy);
      this.updateMoveAxes(dx / maxR, dy / maxR);
    };

    el.addEventListener("pointerdown", (e) => {
      if (this.editMode || activePid !== null) return;
      e.preventDefault();
      e.stopPropagation();
      activePid = e.pointerId;
      safeSetPointerCapture(el, e.pointerId);
      el.classList.add("hud-active");
      const rect = el.getBoundingClientRect();
      cx = rect.left + rect.width / 2;
      cy = rect.top + rect.height / 2;
      maxR = Math.max(1, rect.width * 0.36);
      updateStick(e.clientX, e.clientY);
    });

    el.addEventListener("pointermove", (e) => {
      if (this.editMode || e.pointerId !== activePid) return;
      e.preventDefault();
      updateStick(e.clientX, e.clientY);
    });

    const resetStick = (e) => {
      if (e.pointerId !== activePid) return;
      activePid = null;
      el.classList.remove("hud-active");
      if (knobRafId) {
        cancelAnimationFrame(knobRafId);
        knobRafId = 0;
      }
      knobDx = 0;
      knobDy = 0;
      knob.style.transform = "translate3d(0px, 0px, 0)";
      this.updateMoveAxes(0, 0);
    };

    el.addEventListener("pointerup", resetStick);
    el.addEventListener("pointercancel", resetStick);
  }

  updateMoveAxes(nx, ny) {
    const dead = 0.24;
    const forward = ny < -dead;
    const back = ny > dead;
    const left = nx < -dead;
    const right = nx > dead;
    const ms = this.moveState;

    if (forward !== ms.forward) {
      ms.forward = forward;
      this.sendCommand(forward ? "+forward" : "-forward");
    }
    if (back !== ms.back) {
      ms.back = back;
      this.sendCommand(back ? "+back" : "-back");
    }
    if (left !== ms.left) {
      ms.left = left;
      this.sendCommand(left ? "+moveleft" : "-moveleft");
    }
    if (right !== ms.right) {
      ms.right = right;
      this.sendCommand(right ? "+moveright" : "-moveright");
    }
  }

  bindActionButton(el, ctrl) {
    let activePid = null;
    let lastX = 0;
    let lastY = 0;

    el.addEventListener("pointerdown", (e) => {
      if (this.editMode || activePid !== null) return;
      e.preventDefault();
      e.stopPropagation();
      activePid = e.pointerId;
      lastX = e.clientX;
      lastY = e.clientY;
      safeSetPointerCapture(el, e.pointerId);
      el.classList.add("hud-active");

      if (ctrl.type === "cmd") {
        this.sendCommand(ctrl.cmd);
        this.onCommand?.(ctrl.cmd);
        if (ctrl.id === "lastinv" || ctrl.id === "buy" || ctrl.id.startsWith("slot")) {
          this._scopeAdsUntil = 0;
        }
      } else if (ctrl.type === "tap") {
        if (ctrl.id === "reload") {
          this._scopeAdsUntil = 0;
        }
        this.sendCommand(ctrl.cmdDown);
        setTimeout(() => this.sendCommand(ctrl.cmdUp), 110);
      } else if (ctrl.type === "toggle") {
        const next = !this.toggleStates.get(ctrl.id);
        this.toggleStates.set(ctrl.id, next);
        el.classList.toggle("hud-toggled", next);
        el.classList.toggle("active", next);
        this.sendCommand(next ? ctrl.cmdDown : ctrl.cmdUp);
      } else if (ctrl.type === "hold") {
        this._pressHoldControl(ctrl);
      } else if (ctrl.type === "pulse") {
        this._triggerPulseControl(ctrl);
        if (ctrl.aimDrag) {
          this.activeAdsControls.add(ctrl.id);
        }
        if (ctrl.id === "scope") {
          this._scopeAdsUntil = performance.now() + 8000;
        }
      }

      if (ctrl.aimDrag) {
        this._beginLookSource(ctrl.id);
      }
    });

    el.addEventListener("pointermove", (e) => {
      if (this.editMode || e.pointerId !== activePid || !ctrl.aimDrag) return;
      e.preventDefault();
      const dx = (e.clientX - lastX) * 1.45;
      const dy = (e.clientY - lastY) * 1.45;
      lastX = e.clientX;
      lastY = e.clientY;
      this.pushTouchAimDelta(dx, dy);
    });

    const release = (e) => {
      if (e.pointerId !== activePid) return;
      activePid = null;
      el.classList.remove("hud-active");
      if (ctrl.type === "hold") {
        this._releaseHoldControl(ctrl);
      } else if (ctrl.type === "pulse" && ctrl.aimDrag) {
        this.activeAdsControls.delete(ctrl.id);
      }
      if (ctrl.aimDrag) {
        this._endLookSource(ctrl.id);
      }
    };

    el.addEventListener("pointerup", release);
    el.addEventListener("pointercancel", release);
  }

  bindLookSurface() {
    this.hudLayerEl.addEventListener("pointerdown", (e) => {
      if (this.editMode || this.activeLookPointerId !== null) return;
      if (e.target.dataset.role !== "look-zone") return;
      e.preventDefault();
      this.activeLookPointerId = e.pointerId;
      this.lastLookPos.x = e.clientX;
      this.lastLookPos.y = e.clientY;
      safeSetPointerCapture(e.target, e.pointerId);
      this._beginLookSource("surface");
    });

    this.hudLayerEl.addEventListener("pointermove", (e) => {
      if (this.editMode || e.pointerId !== this.activeLookPointerId) return;
      e.preventDefault();
      const dx = (e.clientX - this.lastLookPos.x) * 1.65;
      const dy = (e.clientY - this.lastLookPos.y) * 1.65;
      this.lastLookPos.x = e.clientX;
      this.lastLookPos.y = e.clientY;
      this.pushTouchAimDelta(dx, dy);
    });

    const endLook = (e) => {
      if (e.pointerId === this.activeLookPointerId) {
        this.activeLookPointerId = null;
        this._endLookSource("surface");
      }
    };
    this.hudLayerEl.addEventListener("pointerup", endLook);
    this.hudLayerEl.addEventListener("pointercancel", endLook);
  }

  _beginLookSource(src) {
    this._activeLookSources.add(src);
  }

  _endLookSource(src) {
    this._activeLookSources.delete(src);
    if (this._activeLookSources.size === 0) {
      this._flushLookDelta();
      this.onLookEnd();
    }
  }

  _queueLookDelta(dx, dy) {
    this._pendingLookX += dx;
    this._pendingLookY += dy;
    if (!this._lookRafId) {
      this._lookRafId = requestAnimationFrame(this._flushLookRaf);
    }
  }

  _flushLookDelta() {
    if (this._lookRafId) {
      cancelAnimationFrame(this._lookRafId);
      this._lookRafId = 0;
    }
    const dx = this._pendingLookX;
    const dy = this._pendingLookY;
    if (dx !== 0 || dy !== 0) {
      this._pendingLookX = 0;
      this._pendingLookY = 0;
      this.sendLookDelta(dx, dy);
    }
  }

  pushTouchAimDelta(dx, dy) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    this.touchAccX += dx * this.touchSensitivity;
    this.touchAccY += dy * this.touchSensitivity;
    const ix = Math.trunc(this.touchAccX);
    const iy = Math.trunc(this.touchAccY);
    if (ix !== 0 || iy !== 0) {
      this.touchAccX -= ix;
      this.touchAccY -= iy;
      this._queueLookDelta(ix, iy);
    }
  }

  bindEditorToolbar() {
    const sizeRange = this.editorBarEl.querySelector("#hudSizeRange");
    const opacityRange = this.editorBarEl.querySelector("#hudOpacityRange");
    const toggleVisBtn = this.editorBarEl.querySelector("#hudToggleVisBtn");
    const preset2Btn = this.editorBarEl.querySelector("#hudPreset2Btn");
    const preset4Btn = this.editorBarEl.querySelector("#hudPreset4Btn");
    const resetBtn = this.editorBarEl.querySelector("#hudResetBtn");
    const doneBtn = this.editorBarEl.querySelector("#hudDoneBtn");

    sizeRange?.addEventListener("input", () => {
      const ctrl = this.getSelectedControl();
      if (!ctrl) return;
      ctrl.size = Number(sizeRange.value);
      const node = this.elementMap.get(ctrl.id);
      if (node) {
        node.style.width = `${ctrl.size}px`;
        node.style.height = `${ctrl.size}px`;
      }
      this.saveLayout();
    });

    opacityRange?.addEventListener("input", () => {
      const ctrl = this.getSelectedControl();
      if (!ctrl) return;
      ctrl.opacity = Number(opacityRange.value) / 100;
      const node = this.elementMap.get(ctrl.id);
      if (node && ctrl.visible) {
        node.style.opacity = String(ctrl.opacity);
      }
      this.saveLayout();
    });

    toggleVisBtn?.addEventListener("click", () => {
      const ctrl = this.getSelectedControl();
      if (!ctrl) return;
      ctrl.visible = !ctrl.visible;
      this.saveLayout();
      this.renderButtons();
      this.syncEditorFields();
    });

    preset2Btn?.addEventListener("click", () => this.applyPreset("default"));
    preset4Btn?.addEventListener("click", () => this.applyPreset("claw"));
    resetBtn?.addEventListener("click", () => this.applyPreset("default"));
    doneBtn?.addEventListener("click", () => {
      this.saveLayout();
      this.setEditMode(false);
    });
  }

  syncEditorFields() {
    const ctrl = this.getSelectedControl();
    if (!ctrl) return;
    const labelEl = this.editorBarEl.querySelector("#hudSelectedLabel");
    const sizeRange = this.editorBarEl.querySelector("#hudSizeRange");
    const opacityRange = this.editorBarEl.querySelector("#hudOpacityRange");
    const toggleVisBtn = this.editorBarEl.querySelector("#hudToggleVisBtn");

    if (labelEl) labelEl.textContent = `${ctrl.label} (${ctrl.id})`;
    if (sizeRange) sizeRange.value = String(Math.round(ctrl.size));
    if (opacityRange) opacityRange.value = String(Math.round(ctrl.opacity * 100));
    if (toggleVisBtn) toggleVisBtn.textContent = ctrl.visible ? "Yashirish" : "Ko‘rsatish";
  }

  // --- Gyroscope aiming ---

  setGyroPrefs(partial) {
    Object.assign(this.gyroPrefs, partial);
    this.saveGyroPrefs();
  }

  _readScreenAngle() {
    let raw = null;
    if (typeof screen?.orientation?.angle === "number") {
      raw = screen.orientation.angle;
    }
    if ((raw === null || raw === 0) && typeof window.orientation === "number" && window.orientation !== 0) {
      raw = window.orientation;
    }
    const norm = (((raw ?? 0) % 360) + 360) % 360;
    // Fallback if browser entered landscape viewport before screen.orientation updated
    if (norm === 0 && window.innerWidth > window.innerHeight) {
      return 90;
    }
    return norm;
  }

  getScreenAngle() {
    return this._screenAngle;
  }

  async enableGyro() {
    if (this.gyroActive) return true;
    if (this._gyroEnabling) return false;

    if (!window.isSecureContext) {
      this.onGyroStatus({
        active: false,
        text: "Giroskop uchun HTTPS manzildan (8443-port) kiring"
      });
      return false;
    }

    if (typeof DeviceMotionEvent === "undefined" && typeof DeviceOrientationEvent === "undefined") {
      this.onGyroStatus({ active: false, text: "Bu qurilmada giroskop qo‘llab-quvvatlanmaydi" });
      return false;
    }

    this._gyroEnabling = true;
    try {
      // Kick off both iOS permission requests synchronously inside the same tap gesture
      const permPromises = [];
      if (typeof DeviceMotionEvent?.requestPermission === "function") {
        permPromises.push(DeviceMotionEvent.requestPermission());
      }
      if (typeof DeviceOrientationEvent?.requestPermission === "function") {
        permPromises.push(DeviceOrientationEvent.requestPermission().catch(() => "granted"));
      }
      if (permPromises.length > 0) {
        const [motionRes] = await Promise.all(permPromises);
        if (motionRes !== "granted") {
          this.onGyroStatus({ active: false, text: "Giroskop ruxsati berilmadi" });
          return false;
        }
      }
    } catch (err) {
      this.onGyroStatus({ active: false, text: `Ruxsat xatosi: ${err?.message || err}` });
      return false;
    } finally {
      this._gyroEnabling = false;
    }

    // Defensive cleanup before attaching listeners
    if (this._onDeviceMotion) window.removeEventListener("devicemotion", this._onDeviceMotion);
    if (this._onDeviceOrientation) window.removeEventListener("deviceorientation", this._onDeviceOrientation);

    this.gyroActive = true;
    if (!this.editMode) {
      this._beginLookSource("gyro");
    }
    this._hasLastOrientation = false;
    this.lastMotionTime = 0;
    this.gyroAccX = 0;
    this.gyroAccY = 0;
    this._gotMotionRate = false;
    this._screenAngle = this._readScreenAngle();

    this._onDeviceMotion = (e) => {
      if (!this.gyroActive || this.editMode) return;
      if (this.gyroPrefs.onlyAds && this.activeAdsControls.size === 0 && performance.now() >= this._scopeAdsUntil) {
        this.lastMotionTime = 0;
        return;
      }

      const rr = e.rotationRate;
      if (!rr || (rr.alpha == null && rr.beta == null && rr.gamma == null)) return;
      if (!this._gotMotionRate) {
        this._gotMotionRate = true;
        if (this._onDeviceOrientation) {
          window.removeEventListener("deviceorientation", this._onDeviceOrientation);
        }
      }

      // Use real elapsed frame time (fixes iOS Safari reporting e.interval in seconds instead of ms)
      const now = performance.now();
      const dt = this.lastMotionTime > 0 ? clamp((now - this.lastMotionTime) / 1000, 0.004, 0.05) : 0.016;
      this.lastMotionTime = now;

      const angle =
        this._screenAngle === 0 && window.innerWidth > window.innerHeight ? 90 : this._screenAngle;
      // W3C DeviceMotionEventRotationRate (deg/s in device hardware frame):
      // beta  = rotation around device +X (portrait right edge)
      // gamma = rotation around device +Y (portrait top edge)
      // alpha = rotation around device +Z (out of screen toward viewer)
      const a = rr.alpha || 0;
      const b = rr.beta || 0;
      const g = rr.gamma || 0;

      // Transform device angular velocity (b, g, a) into current Screen Frame (omegaR=right, omegaU=up, omegaN=out)
      let omegaR;
      let omegaU;
      if (angle === 90) {
        // Landscape-primary (top/camera on LEFT, USB on RIGHT): Screen-Right = -Y, Screen-Up = +X
        omegaR = -g;
        omegaU = b;
      } else if (angle === 270) {
        // Landscape-secondary (top/camera on RIGHT, USB on LEFT): Screen-Right = +Y, Screen-Up = -X
        omegaR = g;
        omegaU = -b;
      } else if (angle === 180) {
        // Portrait upside-down: Screen-Right = -X, Screen-Up = -Y
        omegaR = -b;
        omegaU = -g;
      } else {
        // Portrait upright (0°): Screen-Right = +X, Screen-Up = +Y
        omegaR = b;
        omegaU = g;
      }

      // Pure gyro screen-space FPS mapping (0 accelerometer shock jitter, 0 iOS/Android gravity sign flip!):
      // Tilting top of screen toward viewer (omegaR > 0) looks UP (dy < 0); turning left (omegaU > 0, a > 0) turns LEFT (dx < 0)
      const pitchRate = -omegaR;
      const yawRate = -(omegaU + a * 0.55);

      const sens = this.gyroPrefs.sensitivity * 2.8;
      const ySign = this.gyroPrefs.invertY ? -1 : 1;
      this.applyGyroDelta(yawRate * dt * sens, pitchRate * dt * sens * ySign);
    };

    this._onDeviceOrientation = (e) => {
      if (!this.gyroActive || this.editMode || this._gotMotionRate) return;
      if (this.gyroPrefs.onlyAds && this.activeAdsControls.size === 0 && performance.now() >= this._scopeAdsUntil) {
        this._hasLastOrientation = false;
        return;
      }
      if (e.alpha == null || e.beta == null || e.gamma == null) return;

      if (!this._hasLastOrientation) {
        this.lastOrientation.alpha = e.alpha;
        this.lastOrientation.beta = e.beta;
        this.lastOrientation.gamma = e.gamma;
        this._hasLastOrientation = true;
        return;
      }

      let dAlpha = e.alpha - this.lastOrientation.alpha;
      if (dAlpha > 180) dAlpha -= 360;
      if (dAlpha < -180) dAlpha += 360;

      let dBeta = e.beta - this.lastOrientation.beta;
      if (dBeta > 180) dBeta -= 360;
      if (dBeta < -180) dBeta += 360;

      const dGamma = e.gamma - this.lastOrientation.gamma;
      this.lastOrientation.alpha = e.alpha;
      this.lastOrientation.beta = e.beta;
      this.lastOrientation.gamma = e.gamma;

      // Ignore Euler gimbal-lock jump frames (e.g. gamma flipping +89° -> -89°)
      if (Math.abs(dGamma) > 60 || Math.abs(dBeta) > 60) return;

      const angle =
        this._screenAngle === 0 && window.innerWidth > window.innerHeight ? 90 : this._screenAngle;
      let dx;
      let dy;
      if (angle === 90) {
        dx = -(dBeta + dAlpha * 0.5);
        dy = dGamma;
      } else if (angle === 270) {
        dx = dBeta - dAlpha * 0.5;
        dy = -dGamma;
      } else if (angle === 180) {
        dx = dGamma - dAlpha * 0.5;
        dy = dBeta;
      } else {
        dx = -(dGamma + dAlpha * 0.5);
        dy = -dBeta;
      }

      const sens = this.gyroPrefs.sensitivity * 3.5;
      const ySign = this.gyroPrefs.invertY ? -1 : 1;
      this.applyGyroDelta(dx * sens, dy * sens * ySign);
    };

    window.addEventListener("devicemotion", this._onDeviceMotion, { passive: true });
    window.addEventListener("deviceorientation", this._onDeviceOrientation, { passive: true });

    this.onGyroStatus({ active: true, text: "Giroskop faol" });
    return true;
  }

  disableGyro() {
    if (!this.gyroActive) return;
    this.gyroActive = false;
    if (this._onDeviceMotion) window.removeEventListener("devicemotion", this._onDeviceMotion);
    if (this._onDeviceOrientation) window.removeEventListener("deviceorientation", this._onDeviceOrientation);
    this._hasLastOrientation = false;
    this.lastMotionTime = 0;
    this._endLookSource("gyro");
    this.onGyroStatus({ active: false, text: "Giroskop o‘chirilgan" });
  }

  applyGyroDelta(dx, dy) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    this.gyroAccX += clamp(dx, -60, 60);
    this.gyroAccY += clamp(dy, -60, 60);
    const ix = Math.trunc(this.gyroAccX);
    const iy = Math.trunc(this.gyroAccY);
    if (ix !== 0 || iy !== 0) {
      this.gyroAccX -= ix;
      this.gyroAccY -= iy;
      this._queueLookDelta(ix, iy);
    }
  }
}
