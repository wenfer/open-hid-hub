(function (root) {
  "use strict";

  const Keycodes =
    typeof require !== "undefined" ? require("./keycodes.js") : root.KbdPlatform.Keycodes;
  const ViaLayout =
    typeof require !== "undefined" ? require("./via_layout.js") : root.KbdPlatform.ViaLayout;
  const { EventBus, ProfileStore } =
    typeof require !== "undefined" ? require("./runtime_utils.js") : root.KbdPlatform.RuntimeUtils;
  const { driverPluginManager } =
    typeof require !== "undefined" ? require("./plugin_manager.js") : root.KbdPlatform;
  if (typeof require !== "undefined") {
    require("../drivers/sonix_hfd.js");
    require("../drivers/via_qmk.js");
    require("../drivers/generic_hid.js");
  }

  function detectHostOs() {
    if (typeof navigator === "undefined") return "Linux";
    const ua = `${navigator.userAgent || ""} ${navigator.platform || ""}`.toLowerCase();
    if (ua.includes("mac")) return "Darwin";
    if (ua.includes("win")) return "Windows";
    return "Linux";
  }

  function defaultSystemMode(override = "auto") {
    const hostOs = detectHostOs();
    let mode = hostOs === "Darwin" ? "mac" : "win";
    let label = mode === "mac" ? "Mac 模式" : "Win 模式";
    let sublabel = hostOs === "Darwin" ? "macOS 布局" : hostOs === "Windows" ? "Windows 适用" : "Linux 适用";
    if (override === "win" || override === "mac") {
      mode = override;
      label = override === "win" ? "Win 模式" : "Mac 模式";
      sublabel = `手动指定 (${hostOs})`;
    }
    return {
      mode,
      label,
      sublabel,
      host_os: hostOs,
      override,
      effective_mode: mode,
      display_label: label,
      display_sublabel: sublabel,
      hardware_shortcuts: { win: "Fn + W", mac: "Fn + E" },
    };
  }

  function selectBestDevice(devices, deviceIndex) {
    return driverPluginManager.selectBestMatch("keyboard", devices, deviceIndex);
  }

  const DEFAULT_KBD_PROFILE = {
    lighting: { enabled: true, mode: 11, brightness: 5, speed: 3, direction: 0, color: [255, 128, 0], rainbow: false },
    per_key: {},
    keymap: { base: {}, fn: {} },
    macros: [],
    settings: { debounce: 2, sleep_minutes: 5, win_lock: false, profile_id: 0, os_mode: "auto" },
  };

  class DriverRegistry {
    constructor() {
      this.deviceIndex = [];
      this.defaultLayout = null;
      this.activeDriver = null;
      this.activeInspector = null;
      this.activeProfileMeta = null;
      this.events = new EventBus();
      this.store = new ProfileStore({
        namespace: "kbd_profile",
        defaultFactory: () => JSON.parse(JSON.stringify(DEFAULT_KBD_PROFILE)),
        normalize: (raw) => ({ ...JSON.parse(JSON.stringify(DEFAULT_KBD_PROFILE)), ...(raw || {}) }),
      });
      this.stateProfile = JSON.parse(JSON.stringify(DEFAULT_KBD_PROFILE));
    }

    isSupported() {
      return typeof navigator !== "undefined" && Boolean(navigator.hid);
    }

    async initCatalog() {
      if (this.deviceIndex.length && this.defaultLayout) return;
      try {
        const [idxRes, defRes] = await Promise.all([
          fetch("./devices/index.json"),
          fetch("./devices/sonix-hfd-84.json"),
        ]);
        if (idxRes.ok) {
          const idxJson = await idxRes.json();
          this.deviceIndex = idxJson.devices || [];
        }
        if (defRes.ok) {
          this.defaultLayout = await defRes.json();
        }
      } catch {
        // Fallback handled if offline/test
      }
    }

    _viaLayoutStorageKey(dev) {
      if (!dev) return null;
      return `kbd_via_layout_${dev.vendorId.toString(16)}_${dev.productId.toString(16)}`;
    }

    _loadSavedProfile(dev) {
      this.stateProfile = this.store.load(dev);
    }

    _saveProfile(dev) {
      this.store.save(dev, this.stateProfile);
    }

    onInspectorInput(cb) {
      return this.events.on("inspectorInput", cb);
    }

    async _bindDevice(device, profileMeta, MatchedDriverClass = null) {
      if (this.activeDriver) await this.activeDriver.close();
      if (this.activeInspector && this.activeInspector !== this.activeDriver) {
        await this.activeInspector.close();
      }
      this.activeDriver = null;
      this.activeInspector = null;
      this.activeProfileMeta = profileMeta || null;

      let loadedProfile = this.defaultLayout;
      if (profileMeta && profileMeta.profilePath && typeof fetch === "function") {
        try {
          const r = await fetch(profileMeta.profilePath);
          if (r.ok) loadedProfile = await r.json();
        } catch {
          // Keep fallback
        }
      }

      let customViaProfile = null;
      if (typeof localStorage !== "undefined") {
        const rawVia = localStorage.getItem(this._viaLayoutStorageKey(device));
        if (rawVia) {
          try {
            customViaProfile = JSON.parse(rawVia);
          } catch {
            // Ignore corrupt stored VIA layout
          }
        }
      }

      const match =
        MatchedDriverClass ||
        driverPluginManager.selectBestMatch("keyboard", [device], this.deviceIndex)?.DriverClass;

      if (match) {
        const drv = driverPluginManager.createDriver(match, device, {
          profile: loadedProfile || this.defaultLayout,
          customViaProfile,
          profileMeta,
        });
        await drv.open();
        this.activeDriver = drv;
      }

      const GenericDriver = driverPluginManager.list("keyboard").find((D) => D.id === "generic_hid");
      const insp =
        this.activeDriver && this.activeDriver.id === "generic_hid"
          ? this.activeDriver
          : GenericDriver
          ? driverPluginManager.createDriver(GenericDriver, device)
          : null;

      if (insp) {
        if (insp !== this.activeDriver && this.activeDriver?.transport) {
          this.activeDriver.transport.onReport(({ reportId, bytes }) => {
            const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join(" ");
            this.events.emit("inspectorInput", {
              reportId,
              hex,
              length: bytes.length,
              ts: new Date().toLocaleTimeString(),
            });
          });
        } else if (typeof insp.onInput === "function") {
          insp.onInput((evt) => this.events.emit("inspectorInput", evt));
        }
        this.activeInspector = insp;
      }

      this._loadSavedProfile(device);
      return this.activeDriver;
    }

    async autoReconnect() {
      await this.initCatalog();
      if (!this.isSupported()) return null;
      const devices = await navigator.hid.getDevices();
      const best = await driverPluginManager.probeBestMatch("keyboard", devices, this.deviceIndex);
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
        : driverPluginManager.getWebHidFilters("keyboard", this.deviceIndex);
      const selected = await navigator.hid.requestDevice({ filters });
      if (!selected || !selected.length) return null;

      const allAuthorized = await navigator.hid.getDevices();
      const pool = allAuthorized.length ? allAuthorized : selected;
      const samePid = pool.filter(
        (d) => d.vendorId === selected[0].vendorId && d.productId === selected[0].productId
      );
      const best = await driverPluginManager.probeBestMatch(
        "keyboard",
        samePid.length ? samePid : selected,
        this.deviceIndex
      );
      if (!best) return null;
      const drv = await this._bindDevice(best.device, best.profile, best.DriverClass);
      if (drv) drv.probeDetail = best.probeDetail || null;
      this.lastProbeInfo = { driverId: drv?.id, detail: best.probeDetail || null };
      return drv;
    }

    importViaJson(viaJson) {
      const parsed = ViaLayout.parseViaJson(viaJson);
      if (this.activeDriver && this.activeDriver.id === "via_qmk") {
        this.activeDriver.setLayoutProfile(parsed);
        if (typeof localStorage !== "undefined") {
          const key = this._viaLayoutStorageKey(this.activeDriver.device);
          if (key) localStorage.setItem(key, JSON.stringify(parsed));
        }
      }
      return parsed;
    }

    getCurrentLayout() {
      const base =
        (this.activeDriver && this.activeDriver.profile) ||
        this.defaultLayout ||
        ViaLayout.buildMatrixFallbackLayout("通用键盘", 6, 15);
      return {
        ...base,
        keycodes: Object.keys(Keycodes.HID_KEYCODES).sort(),
        consumer_codes: Object.keys(Keycodes.CONSUMER_CODES).sort(),
        mouse_actions: Object.keys(Keycodes.MOUSE_ACTIONS).sort(),
      };
    }

    getCapabilities() {
      if (this.activeDriver) return this.activeDriver.getCapabilities();
      return {
        driver: "preview",
        driverLabel: "离线预览",
        connectionMode: "none",
        connectionLabel: "未连接（点击右上角连接键盘）",
        lighting: true,
        perKeyRgb: true,
        keymap: true,
        layers: [
          { id: "base", label: "基础层 (Base)" },
          { id: "fn", label: "Fn 组合层" },
        ],
        macros: true,
        settings: true,
        battery: false,
        viaJsonImport: true,
        inspector: true,
      };
    }

    async handleApi(path, method = "GET", body = null) {
      await this.initCatalog();
      const caps = this.getCapabilities();
      const dev = this.activeDriver?.device || null;

      if (path === "/api/status") {
        const battery =
          this.activeDriver && caps.battery ? await this.activeDriver.getBattery() : { supported: false, available: false };
        const inspDesc = this.activeInspector ? this.activeInspector.describeDevice() : null;
        return {
          device_name: this.getCurrentLayout().device?.name || "通用机械键盘",
          firmware_version: this.getCurrentLayout().device?.firmware_version || 1,
          connected: Boolean(this.activeDriver),
          accessible: Boolean(this.activeDriver),
          mock_mode: !this.activeDriver,
          webhid_supported: this.isSupported(),
          connection_mode: caps.connectionMode,
          connection_label: caps.connectionLabel,
          vendor_hidraw: inspDesc ? `${inspDesc.vid}:${inspDesc.pid}` : null,
          hid_apple_fnmode: null,
          system_mode: defaultSystemMode(this.stateProfile.settings?.os_mode || "auto"),
          battery,
          capabilities: caps,
          hid_descriptor: inspDesc,
        };
      }

      if (path.startsWith("/api/battery")) {
        if (this.activeDriver && caps.battery) return this.activeDriver.getBattery();
        return { supported: false, available: false, reason: "当前连接模式不支持电池读取" };
      }

      if (path === "/api/layout") return this.getCurrentLayout();
      if (path === "/api/profile") return this.stateProfile;

      if (path === "/api/light") {
        const reqMode = Number(body?.mode ?? this.stateProfile.lighting.mode);
        const enabled = Boolean(body?.enabled ?? true) && reqMode !== 0 && reqMode !== 20;
        const activeMode = reqMode !== 0 && reqMode !== 20 ? reqMode : this.stateProfile.lighting.mode;
        this.stateProfile.lighting = {
          enabled,
          mode: activeMode,
          brightness: Number(body?.brightness ?? this.stateProfile.lighting.brightness),
          speed: Number(body?.speed ?? this.stateProfile.lighting.speed),
          direction: Number(body?.direction ?? this.stateProfile.lighting.direction),
          color: body?.color || this.stateProfile.lighting.color,
          rainbow: Boolean(body?.rainbow ?? this.stateProfile.lighting.rainbow),
        };
        this._saveProfile(dev);
        if (!this.activeDriver || !this.activeDriver.setLighting) {
          return { ok: true, mode: "mock", packet_count: 1, lighting: this.stateProfile.lighting };
        }
        const res = await this.activeDriver.setLighting(this.stateProfile.lighting);
        return { ...res, lighting: this.stateProfile.lighting };
      }

      if (path === "/api/per-key") {
        this.stateProfile.per_key = body?.colors || {};
        this._saveProfile(dev);
        if (!this.activeDriver || !this.activeDriver.setPerKeyRgb) {
          return { ok: true, mode: "mock", packet_count: 9 };
        }
        return this.activeDriver.setPerKeyRgb(this.stateProfile.per_key);
      }

      if (path === "/api/keymap") {
        const layer = body?.layer || "base";
        const mappings = body?.mappings || {};
        this.stateProfile.keymap[layer] = mappings;
        this._saveProfile(dev);
        if (!this.activeDriver || !this.activeDriver.setKeymap) {
          return { ok: true, mode: "mock", packet_count: 9 };
        }
        return this.activeDriver.setKeymap(mappings, layer);
      }

      if (path === "/api/macro") {
        if (!this.activeDriver || !this.activeDriver.setMacro) {
          return { ok: true, mode: "mock", packet_count: 1 };
        }
        return this.activeDriver.setMacro(body?.steps || [], Number(body?.macro_id || 0));
      }

      if (path === "/api/settings") {
        this.stateProfile.settings = { ...this.stateProfile.settings, ...(body || {}) };
        this._saveProfile(dev);
        const sysMode = defaultSystemMode(this.stateProfile.settings.os_mode || "auto");
        if (!this.activeDriver || !this.activeDriver.setSettings) {
          return { ok: true, mode: "mock", packet_count: 1, system_mode: sysMode };
        }
        const res = await this.activeDriver.setSettings(this.stateProfile.settings);
        return { ...res, system_mode: sysMode };
      }

      if (path === "/api/reset") {
        const defaults = this.getCurrentLayout().device?.light_defaults || { mode: 11, brightness: 5, speed: 3 };
        this.stateProfile.lighting = {
          enabled: true,
          mode: defaults.mode,
          brightness: defaults.brightness,
          speed: defaults.speed,
          direction: 0,
          color: [255, 128, 0],
          rainbow: false,
        };
        this._saveProfile(dev);
        if (this.activeDriver && this.activeDriver.id === "via_qmk") {
          const r = await this.activeDriver.resetKeymap();
          return { ...r, lighting: this.stateProfile.lighting };
        }
        if (this.activeDriver && this.activeDriver.setLighting) {
          const r = await this.activeDriver.setLighting(this.stateProfile.lighting);
          return { ...r, lighting: this.stateProfile.lighting };
        }
        return { ok: true, mode: "mock", packet_count: 1, lighting: this.stateProfile.lighting };
      }

      if (path === "/api/profile/import") {
        this.stateProfile = { ...this.stateProfile, ...(body || {}) };
        this._saveProfile(dev);
        if (this.activeDriver && this.activeDriver.setLighting && this.stateProfile.lighting) {
          await this.activeDriver.setLighting(this.stateProfile.lighting);
        }
        return { ok: true, mode: this.activeDriver ? "hardware" : "mock" };
      }

      throw new Error(`Unsupported route: ${method} ${path}`);
    }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { DriverRegistry, selectBestDevice };
  } else {
    root.KbdPlatform = root.KbdPlatform || {};
    root.KbdPlatform.DriverRegistry = DriverRegistry;
    root.KbdPlatform.selectBestDevice = selectBestDevice;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
