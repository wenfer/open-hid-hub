(function (root) {
  "use strict";

  const { EventBus } =
    typeof require !== "undefined" ? require("./runtime_utils.js") : root.KbdPlatform.RuntimeUtils;

  class HidTransport {
    constructor(device) {
      this.device = device;
      this._queue = Promise.resolve();
      this._waiters = [];
      this._reportListeners = new Set();
      this._attached = false;
      this._onInputReport = (e) => {
        const bytes = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
        const evt = { reportId: e.reportId, bytes, event: e };
        for (const cb of Array.from(this._reportListeners)) {
          try {
            cb(evt);
          } catch {
            // Isolate report listener errors
          }
        }
        const remaining = [];
        for (const w of this._waiters) {
          if (w.match(bytes, e.reportId)) {
            clearTimeout(w.timer);
            w.resolve(bytes);
          } else {
            remaining.push(w);
          }
        }
        this._waiters = remaining;
      };
    }

    get isOpen() {
      return Boolean(this.device && this.device.opened);
    }

    async open() {
      if (this.device && !this.device.opened) {
        await this.device.open();
      }
      if (this.device && !this._attached && typeof this.device.addEventListener === "function") {
        this.device.addEventListener("inputreport", this._onInputReport);
        this._attached = true;
      }
    }

    async close() {
      for (const w of this._waiters) {
        clearTimeout(w.timer);
        w.reject(new Error("设备已断开连接"));
      }
      this._waiters = [];
      try {
        if (this.device && this._attached && typeof this.device.removeEventListener === "function") {
          this.device.removeEventListener("inputreport", this._onInputReport);
        }
        this._attached = false;
        if (this.device && this.device.opened) {
          await this.device.close();
        }
      } catch {
        // Ignore close errors on already-disconnected devices
      }
    }

    onReport(cb) {
      if (typeof cb !== "function") return () => {};
      this._reportListeners.add(cb);
      return () => this._reportListeners.delete(cb);
    }

    enqueue(fn) {
      const next = this._queue.then(fn, fn);
      this._queue = next.catch(() => {});
      return next;
    }

    waitForReport(matchFn, timeoutMs = 450, timeoutMsg = "设备响应超时") {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this._waiters = this._waiters.filter((w) => w !== waiter);
          reject(new Error(timeoutMsg));
        }, timeoutMs);
        const waiter = { match: matchFn, resolve, reject, timer };
        this._waiters.push(waiter);
      });
    }

    async sendOutput(reportId, bytes) {
      return this.device.sendReport(reportId, bytes);
    }

    async sendFeature(reportId, bytes) {
      return this.device.sendFeatureReport(reportId, bytes);
    }

    async receiveFeature(reportId) {
      const view = await this.device.receiveFeatureReport(reportId);
      return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    }

    describeDevice() {
      if (!this.device) return null;
      const cols = (this.device.collections || []).map((c) => ({
        usagePage: `0x${(c.usagePage || 0).toString(16).toUpperCase().padStart(4, "0")}`,
        usage: `0x${(c.usage || 0).toString(16).toUpperCase().padStart(2, "0")}`,
        inputCount: (c.inputReports || []).length,
        outputCount: (c.outputReports || []).length,
        featureCount: (c.featureReports || []).length,
      }));
      return {
        productName: this.device.productName || "未知 HID 设备",
        vid: `0x${(this.device.vendorId || 0).toString(16).toUpperCase().padStart(4, "0")}`,
        pid: `0x${(this.device.productId || 0).toString(16).toUpperCase().padStart(4, "0")}`,
        collections: cols,
      };
    }
  }

  class BaseHidDriver {
    static id = "base_hid";
    static category = "generic";
    static priority = 0;
    static label = "通用 HID 设备";
    static filters = [];

    static matches(_device, _profile) {
      return false;
    }

    static score(device, profile) {
      return this.matches(device, profile) ? this.priority : 0;
    }

    static async probe(device, profile) {
      return {
        ok: this.matches(device, profile),
        confidence: this.score(device, profile),
        detail: this.label,
      };
    }

    constructor(device, options = {}) {
      this.device = device;
      this.options = options;
      this.id = this.constructor.id;
      this.category = this.constructor.category;
      this.label = this.constructor.label;
      this.transport = new HidTransport(device);
      this.events = new EventBus();
      this._reportUnsub = null;
    }

    async open() {
      await this.transport.open();
      this._reportUnsub = this.transport.onReport((evt) => this.onReport(evt));
      await this.onOpen();
    }

    async close() {
      try {
        await this.onClose();
      } finally {
        if (this._reportUnsub) {
          this._reportUnsub();
          this._reportUnsub = null;
        }
        this.events.clear();
        await this.transport.close();
      }
    }

    async onOpen() {}

    async onClose() {}

    onReport(_evt) {}

    onEvent(type, cb) {
      return this.events.on(type, cb);
    }

    describeDevice() {
      return this.transport.describeDevice();
    }

    getCapabilities() {
      return { driver: this.id, driverLabel: this.label, inspector: true };
    }

    async getBattery() {
      return { supported: false, available: false, level: null, charging: null };
    }

    async getDeviceInfo() {
      return { online: this.transport.isOpen, fwMain: null, fwSub: null };
    }
  }

  class BaseKeyboardDriver extends BaseHidDriver {
    static category = "keyboard";

    getCapabilities() {
      return {
        driver: this.id,
        driverLabel: this.label,
        connectionMode: "usb",
        connectionLabel: `${this.device?.productName || this.label} (WebHID)`,
        lighting: false,
        perKeyRgb: false,
        keymap: false,
        layers: [],
        macros: false,
        settings: false,
        battery: false,
        viaJsonImport: false,
        inspector: true,
      };
    }
  }

  class BaseMouseDriver extends BaseHidDriver {
    static category = "mouse";

    getCapabilities() {
      return {
        driver: this.id,
        driverLabel: this.label,
        readConfig: false,
        writeConfig: false,
        independentXY: false,
        dpiColors: false,
        lodOptions: [],
        pollingRates: [125, 250, 500, 1000],
        macros: false,
        factoryReset: false,
        battery: false,
        sensorCodecs: [],
      };
    }

    async readConfig() {
      return null;
    }

    async applyConfig() {
      return { ok: true, mode: "mock", driver: this.id };
    }

    async readMacro() {
      return null;
    }

    async writeMacro() {
      return { ok: true, mode: "mock", driver: this.id };
    }

    async factoryReset() {
      return { ok: false, driver: this.id };
    }
  }

  const exported = { HidTransport, BaseHidDriver, BaseKeyboardDriver, BaseMouseDriver };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  } else {
    root.KbdPlatform = root.KbdPlatform || {};
    root.KbdPlatform.HidDriverBase = exported;
    root.KbdPlatform.HidTransport = HidTransport;
    root.KbdPlatform.BaseHidDriver = BaseHidDriver;
    root.KbdPlatform.BaseKeyboardDriver = BaseKeyboardDriver;
    root.KbdPlatform.BaseMouseDriver = BaseMouseDriver;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
