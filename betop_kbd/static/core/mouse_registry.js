(function (root) {
  "use strict";

  const { MOUSE_BUTTON_ACTIONS, MEDIA_USAGES, normalizeButtonBinding } =
    typeof require !== "undefined" ? require("../drivers/mouse_compx.js") : root.KbdPlatform.MouseDrivers.CompxHelpers;
  const { EventBus, ProfileStore } =
    typeof require !== "undefined" ? require("./runtime_utils.js") : root.KbdPlatform.RuntimeUtils;
  const { driverPluginManager } =
    typeof require !== "undefined" ? require("./plugin_manager.js") : root.KbdPlatform;
  const { sensorCodecs } =
    typeof require !== "undefined" ? require("./sensor_codecs.js") : root.KbdPlatform;
  if (typeof require !== "undefined") {
    require("../drivers/mouse_generic.js");
  }

  const DEFAULT_DPI_COLORS = [
    "#ff0000",
    "#00ff00",
    "#0000ff",
    "#ff00ff",
    "#00ffff",
    "#ffff00",
    "#ff8800",
    "#ffffff",
  ];

  const DEFAULT_DPI_VALUES = [400, 800, 1600, 3200, 6400, 12800, 16000, 26000];

  const DEFAULT_MOUSE_CONFIG = {
    pollingRate: 1000,
    dpiCount: 4,
    activeDpiIndex: 1,
    sensorCodec: "auto",
    detectedCodec: "paw3311",
    enableXY: false,
    dpiStages: DEFAULT_DPI_VALUES.map((val, i) => ({
      x: val,
      y: val,
      color: DEFAULT_DPI_COLORS[i],
    })),
    dpiLed: { mode: 1, brightness: 128, speed: 3, offFlag: 0 },
    lodMm: 1,
    debounceMs: 8,
    sleepSeconds: 60,
    deepSleepVal: 6,
    sensorMode: "hp",
    motionSync: true,
    angleSnap: false,
    rippleControl: false,
    ledOffMoving: false,
    buttons: {
      0: { type: "preset", key: "LEFT" },
      1: { type: "preset", key: "RIGHT" },
      2: { type: "preset", key: "MIDDLE" },
      3: { type: "preset", key: "BACK" },
      4: { type: "preset", key: "FORWARD" },
      5: { type: "preset", key: "DPI_LOOP" },
    },
    macros: {
      0: {
        name: "Macro 1",
        steps: [
          { kind: "mouse", action: "down", code: 1, delayMs: 20 },
          { kind: "mouse", action: "up", code: 1, delayMs: 20 },
        ],
      },
    },
  };

  function normalizeMouseConfig(raw) {
    const base = JSON.parse(JSON.stringify(DEFAULT_MOUSE_CONFIG));
    if (!raw || typeof raw !== "object") return base;

    const merged = { ...base, ...raw };

    const rawStages = Array.isArray(raw.dpiStages) ? raw.dpiStages : [];
    merged.dpiStages = DEFAULT_DPI_VALUES.map((defVal, i) => {
      const item = rawStages[i];
      if (typeof item === "number") {
        return { x: item, y: item, color: DEFAULT_DPI_COLORS[i] };
      }
      if (item && typeof item === "object") {
        return {
          x: Number(item.x) || defVal,
          y: Number(item.y) || Number(item.x) || defVal,
          color: typeof item.color === "string" ? item.color : DEFAULT_DPI_COLORS[i],
        };
      }
      return { x: defVal, y: defVal, color: DEFAULT_DPI_COLORS[i] };
    });

    if (raw.sleepSeconds == null && raw.sleepMinutes != null) {
      merged.sleepSeconds = Math.max(10, Number(raw.sleepMinutes) * 60);
    }

    const nextButtons = {};
    for (let slot = 0; slot < 6; slot++) {
      nextButtons[slot] = normalizeButtonBinding(raw.buttons?.[slot] ?? base.buttons[slot]);
    }
    merged.buttons = nextButtons;
    merged.dpiLed = { ...base.dpiLed, ...(raw.dpiLed || {}) };
    merged.macros = { ...base.macros, ...(raw.macros || {}) };
    return merged;
  }

  function selectBestMouseDevice(devices, deviceIndex = []) {
    const match = driverPluginManager.selectBestMatch("mouse", devices, deviceIndex);
    return match ? match.device : null;
  }

  class MouseRegistry {
    constructor() {
      this.activeDriver = null;
      this.activeProfileMeta = null;
      this.deviceIndex = [];
      this.profileSlot = 0;
      this.events = new EventBus();
      this.store = new ProfileStore({
        namespace: "mouse_profile",
        defaultFactory: () => DEFAULT_MOUSE_CONFIG,
        normalize: normalizeMouseConfig,
      });
      this.config = normalizeMouseConfig(null);
      this._statusUnsub = null;
    }

    isSupported() {
      return typeof navigator !== "undefined" && Boolean(navigator.hid);
    }

    async initCatalog() {
      if (this.deviceIndex.length || typeof fetch !== "function") return;
      try {
        const res = await fetch("./devices/index.json");
        if (res.ok) {
          const json = await res.json();
          this.deviceIndex = (json.devices || []).filter((d) => d.category === "mouse");
        }
      } catch {
        // Offline/test fallback
      }
    }

    getAvailableCodecs() {
      return sensorCodecs.list();
    }

    onDeviceStatusChanged(cb) {
      return this.events.on("statusChanged", cb);
    }

    async _bindDevice(device, profileMeta = null, MatchedDriverClass = null) {
      if (this._statusUnsub) {
        this._statusUnsub();
        this._statusUnsub = null;
      }
      if (this.activeDriver) await this.activeDriver.close();

      const match =
        MatchedDriverClass ||
        driverPluginManager.selectBestMatch("mouse", [device], this.deviceIndex)?.DriverClass;
      if (!match) return null;

      this.activeProfileMeta = profileMeta;
      this.activeDriver = driverPluginManager.createDriver(match, device, { profile: profileMeta });
      await this.activeDriver.open();

      if (typeof this.activeDriver.onStatusChanged === "function") {
        this._statusUnsub = this.activeDriver.onStatusChanged((evt) => {
          this.events.emit("statusChanged", evt);
        });
      }
      this.config = this.store.load(device, this.profileSlot);
      return this.activeDriver;
    }

    async autoReconnect() {
      await this.initCatalog();
      if (!this.isSupported()) return null;
      const devices = await navigator.hid.getDevices();
      // Only auto-bind vendor mouse interfaces so we don't hijack keyboard interfaces
      const mouseCandidates = devices.filter(
        (d) =>
          (d.collections || []).some((c) => c.usagePage === 0xff02) &&
          Boolean(driverPluginManager.selectBestMatch("mouse", [d], this.deviceIndex))
      );
      const best = await driverPluginManager.probeBestMatch("mouse", mouseCandidates, this.deviceIndex);
      if (!best) return null;
      const drv = await this._bindDevice(best.device, best.profile, best.DriverClass);
      if (drv) drv.probeDetail = best.probeDetail || null;
      this.lastProbeInfo = { driverId: drv?.id, detail: best.probeDetail || null };
      return drv;
    }

    async requestAndConnect({ allowAny = true } = {}) {
      await this.initCatalog();
      if (!this.isSupported()) {
        throw new Error("当前浏览器不支持 WebHID，请使用桌面版 Chrome 或 Edge（HTTPS / localhost）。");
      }
      const filters = allowAny
        ? []
        : driverPluginManager.getWebHidFilters("mouse", this.deviceIndex);
      const selected = await navigator.hid.requestDevice({ filters });
      if (!selected || !selected.length) return null;

      const allAuth = await navigator.hid.getDevices();
      const sameVidPid = allAuth.filter(
        (d) => d.vendorId === selected[0].vendorId && d.productId === selected[0].productId
      );
      const best = await driverPluginManager.probeBestMatch(
        "mouse",
        sameVidPid.length ? sameVidPid : selected,
        this.deviceIndex
      );
      if (!best) return null;
      const drv = await this._bindDevice(best.device, best.profile, best.DriverClass);
      if (drv) drv.probeDetail = best.probeDetail || null;
      this.lastProbeInfo = { driverId: drv?.id, detail: best.probeDetail || null };
      return drv;
    }

    async getStatus() {
      const dev = this.activeDriver?.device || null;
      const capabilities = this.activeDriver
        ? this.activeDriver.getCapabilities()
        : { readConfig: false, writeConfig: false, battery: false, sensorCodecs: this.getAvailableCodecs() };
      const battery = this.activeDriver
        ? await this.activeDriver.getBattery()
        : { supported: false, available: false };
      const deviceInfo =
        this.activeDriver && typeof this.activeDriver.getDeviceInfo === "function"
          ? await this.activeDriver.getDeviceInfo()
          : { online: Boolean(this.activeDriver), fwMain: null, fwSub: null };
      return {
        connected: Boolean(this.activeDriver),
        driver: this.activeDriver ? this.activeDriver.id : "preview",
        driverLabel: this.activeDriver ? this.activeDriver.label : "未连接鼠标",
        productName: dev?.productName || "鼠标控制台预览",
        vidPid: dev
          ? `0x${dev.vendorId.toString(16).toUpperCase().padStart(4, "0")}:0x${dev.productId.toString(16).toUpperCase().padStart(4, "0")}`
          : null,
        capabilities,
        battery,
        deviceInfo,
        buttonActions: MOUSE_BUTTON_ACTIONS,
        mediaUsages: MEDIA_USAGES,
      };
    }

    async readConfig() {
      if (!this.activeDriver || !this.activeDriver.readConfig) return null;
      const cfg = await this.activeDriver.readConfig(this.config.sensorCodec || "auto");
      if (cfg) {
        this.config = normalizeMouseConfig({ ...this.config, ...cfg });
        this.store.save(this.activeDriver.device, this.config, this.profileSlot);
      }
      return this.config;
    }

    async applyConfig(nextCfg, opts = {}) {
      this.config = normalizeMouseConfig({ ...this.config, ...nextCfg });
      this.store.save(this.activeDriver?.device || null, this.config, this.profileSlot);
      if (!this.activeDriver) {
        return { ok: true, mode: "mock", note: "尚未连接鼠标，参数已暂存至本地" };
      }
      return this.activeDriver.applyConfig(this.config, opts);
    }

    async switchProfileSlot(slot) {
      this.profileSlot = Math.max(0, Math.min(3, Number(slot) || 0));
      this.config = this.store.load(this.activeDriver?.device || null, this.profileSlot);
      if (this.activeDriver) {
        return this.activeDriver.applyConfig(this.config, { diffOnly: false });
      }
      return { ok: true, mode: "mock", slot: this.profileSlot };
    }

    exportProfile() {
      return this.store.exportJson(this.config, {
        format: "mouse-profile-v2",
        profileSlot: this.profileSlot,
      });
    }

    async importProfile(data) {
      this.config = this.store.parseImport(data);
      return this.applyConfig(this.config, { diffOnly: false });
    }

    async readMacro(macroIndex) {
      if (!this.activeDriver || typeof this.activeDriver.readMacro !== "function") {
        return this.config.macros?.[macroIndex] || { name: `Macro ${macroIndex + 1}`, steps: [] };
      }
      const macro = await this.activeDriver.readMacro(macroIndex);
      if (!macro) return this.config.macros?.[macroIndex] || { name: `Macro ${macroIndex + 1}`, steps: [] };
      this.config.macros = this.config.macros || {};
      this.config.macros[macroIndex] = macro;
      this.store.save(this.activeDriver.device, this.config, this.profileSlot);
      return macro;
    }

    async writeMacro(macroIndex, macro) {
      this.config.macros = this.config.macros || {};
      this.config.macros[macroIndex] = macro;
      this.store.save(this.activeDriver?.device || null, this.config, this.profileSlot);
      if (!this.activeDriver || typeof this.activeDriver.writeMacro !== "function") {
        return { ok: true, mode: "mock", macroIndex };
      }
      return this.activeDriver.writeMacro(macroIndex, macro);
    }

    async resetConfig() {
      this.config = normalizeMouseConfig(null);
      return this.applyConfig(this.config, { diffOnly: false });
    }

    async factoryReset() {
      this.config = normalizeMouseConfig(null);
      this.store.save(this.activeDriver?.device || null, this.config, this.profileSlot);
      if (this.activeDriver && typeof this.activeDriver.factoryReset === "function") {
        await this.activeDriver.factoryReset();
        return this.readConfig().catch(() => this.config);
      }
      return this.config;
    }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { MouseRegistry, selectBestMouseDevice, DEFAULT_MOUSE_CONFIG, normalizeMouseConfig };
  } else {
    root.KbdPlatform = root.KbdPlatform || {};
    root.KbdPlatform.MouseRegistry = MouseRegistry;
    root.KbdPlatform.selectBestMouseDevice = selectBestMouseDevice;
    root.KbdPlatform.DEFAULT_MOUSE_CONFIG = DEFAULT_MOUSE_CONFIG;
    root.KbdPlatform.normalizeMouseConfig = normalizeMouseConfig;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
