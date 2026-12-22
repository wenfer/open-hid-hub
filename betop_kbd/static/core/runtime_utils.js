(function (root) {
  "use strict";

  class EventBus {
    constructor() {
      this._listeners = new Map();
    }

    on(event, fn) {
      if (typeof fn !== "function") return () => {};
      if (!this._listeners.has(event)) {
        this._listeners.set(event, new Set());
      }
      this._listeners.get(event).add(fn);
      return () => this.off(event, fn);
    }

    off(event, fn) {
      const set = this._listeners.get(event);
      if (set) {
        set.delete(fn);
        if (set.size === 0) this._listeners.delete(event);
      }
    }

    emit(event, payload) {
      const set = this._listeners.get(event);
      if (!set) return;
      for (const fn of Array.from(set)) {
        try {
          fn(payload);
        } catch {
          // Isolate listener failures so other subscribers keep receiving events
        }
      }
    }

    clear() {
      this._listeners.clear();
    }
  }

  class ProfileStore {
    constructor({ namespace = "peripheral_profile", defaultFactory = () => ({}), normalize = (x) => x } = {}) {
      this.namespace = namespace;
      this.defaultFactory = defaultFactory;
      this.normalize = normalize;
    }

    deviceKey(device, slot = null) {
      const base = !device
        ? `${this.namespace}_preview`
        : `${this.namespace}_${Number(device.vendorId || 0).toString(16)}_${Number(device.productId || 0).toString(16)}`;
      return slot === null || slot === undefined ? base : `${base}_slot_${slot}`;
    }

    load(device, slot = null) {
      const fallback = this.normalize(this.defaultFactory());
      if (typeof localStorage === "undefined") return fallback;
      try {
        const raw = localStorage.getItem(this.deviceKey(device, slot));
        if (!raw) return fallback;
        return this.normalize(JSON.parse(raw));
      } catch {
        return fallback;
      }
    }

    save(device, data, slot = null) {
      if (typeof localStorage === "undefined") return false;
      try {
        localStorage.setItem(this.deviceKey(device, slot), JSON.stringify(data));
        return true;
      } catch {
        return false;
      }
    }

    exportJson(data, meta = {}) {
      return {
        ...meta,
        exportedAt: new Date().toISOString(),
        config: data,
      };
    }

    parseImport(raw) {
      const obj = typeof raw === "string" ? JSON.parse(raw) : raw;
      const payload = obj && typeof obj === "object" && obj.config && typeof obj.config === "object" ? obj.config : obj;
      return this.normalize(payload);
    }
  }

  class SingleFlightDebouncer {
    constructor(asyncFn, { delayMs = 180, onError = null } = {}) {
      this.asyncFn = asyncFn;
      this.delayMs = delayMs;
      this.onError = onError;
      this._timer = null;
      this._inFlight = false;
      this._pending = false;
      this._lastArg = undefined;
    }

    schedule(arg, customDelayMs = null) {
      this._lastArg = arg;
      if (this._timer) clearTimeout(this._timer);
      const wait = customDelayMs != null ? customDelayMs : this.delayMs;
      this._timer = setTimeout(() => {
        this._timer = null;
        this._run();
      }, wait);
    }

    flush(arg) {
      if (arg !== undefined) this._lastArg = arg;
      if (this._timer) {
        clearTimeout(this._timer);
        this._timer = null;
      }
      return this._run();
    }

    cancel() {
      if (this._timer) {
        clearTimeout(this._timer);
        this._timer = null;
      }
      this._pending = false;
    }

    async _run() {
      if (this._inFlight) {
        this._pending = true;
        return;
      }
      this._inFlight = true;
      try {
        await this.asyncFn(this._lastArg);
      } catch (err) {
        if (typeof this.onError === "function") this.onError(err);
      } finally {
        this._inFlight = false;
        if (this._pending) {
          this._pending = false;
          this.schedule(this._lastArg, 60);
        }
      }
    }
  }

  const exported = { EventBus, ProfileStore, SingleFlightDebouncer };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  } else {
    root.KbdPlatform = root.KbdPlatform || {};
    root.KbdPlatform.RuntimeUtils = exported;
    root.KbdPlatform.EventBus = EventBus;
    root.KbdPlatform.ProfileStore = ProfileStore;
    root.KbdPlatform.SingleFlightDebouncer = SingleFlightDebouncer;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
