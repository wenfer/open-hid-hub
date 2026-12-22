(function (root) {
  "use strict";

  function parseHexId(v) {
    if (typeof v === "number") return v;
    return parseInt(String(v), 16);
  }

  class DriverPluginManager {
    constructor() {
      this._drivers = new Map();
    }

    register(DriverClass) {
      if (!DriverClass || !DriverClass.id || !DriverClass.category) {
        throw new Error("DriverPluginManager.register: DriverClass must define static id and category");
      }
      this._drivers.set(DriverClass.id, DriverClass);
      return DriverClass;
    }

    unregister(id) {
      return this._drivers.delete(id);
    }

    list(category = null) {
      const all = Array.from(this._drivers.values());
      const filtered = category ? all.filter((D) => D.category === category) : all;
      return filtered.sort((a, b) => (b.priority || 0) - (a.priority || 0));
    }

    findCatalogProfile(device, deviceIndex = [], category = null) {
      if (!device || !Array.isArray(deviceIndex)) return null;
      return (
        deviceIndex.find((entry) => {
          const entryCat = entry.category || "keyboard";
          if (category && entryCat !== category) return false;
          return parseHexId(entry.vid) === device.vendorId && parseHexId(entry.pid) === device.productId;
        }) || null
      );
    }

    getWebHidFilters(category, deviceIndex = []) {
      const filters = [];
      const seen = new Set();
      const pushUnique = (f) => {
        if (!f || typeof f !== "object") return;
        const key = `${f.vendorId ?? ""}:${f.productId ?? ""}:${f.usagePage ?? ""}:${f.usage ?? ""}`;
        if (seen.has(key)) return;
        seen.add(key);
        filters.push(f);
      };

      for (const entry of deviceIndex || []) {
        const entryCat = entry.category || "keyboard";
        if (entryCat !== category) continue;
        const f = { vendorId: parseHexId(entry.vid), productId: parseHexId(entry.pid) };
        if (entry.usagePage != null) f.usagePage = parseHexId(entry.usagePage);
        pushUnique(f);
      }

      for (const DriverClass of this.list(category)) {
        for (const f of DriverClass.filters || []) {
          pushUnique(f);
        }
      }

      return filters;
    }

    selectBestMatch(category, devices, deviceIndex = []) {
      const list = devices || [];
      if (!list.length) return null;
      const drivers = this.list(category);
      const candidates = [];

      for (const device of list) {
        const profile = this.findCatalogProfile(device, deviceIndex, category);
        for (const DriverClass of drivers) {
          if (!DriverClass.matches(device, profile)) continue;
          const score =
            typeof DriverClass.score === "function"
              ? DriverClass.score(device, profile)
              : DriverClass.priority || 0;
          candidates.push({
            device,
            DriverClass,
            profile,
            score,
            priority: DriverClass.priority || 0,
          });
        }
      }

      if (!candidates.length) return null;
      candidates.sort((a, b) => b.score - a.score || b.priority - a.priority);
      return candidates[0];
    }

    async probeBestMatch(category, devices, deviceIndex = []) {
      const list = devices || [];
      if (!list.length) return null;
      const drivers = this.list(category);
      const candidates = [];

      for (const device of list) {
        const profile = this.findCatalogProfile(device, deviceIndex, category);
        for (const DriverClass of drivers) {
          if (!DriverClass.matches(device, profile)) continue;
          const score =
            typeof DriverClass.score === "function"
              ? DriverClass.score(device, profile)
              : DriverClass.priority || 0;
          candidates.push({
            device,
            DriverClass,
            profile,
            score,
            priority: DriverClass.priority || 0,
          });
        }
      }

      if (!candidates.length) return null;
      candidates.sort((a, b) => b.score - a.score || b.priority - a.priority);

      const probedList = [];
      const confirmed = [];
      for (const cand of candidates) {
        if (cand.priority <= 20 || typeof cand.DriverClass.probe !== "function") continue;
        try {
          const res = await cand.DriverClass.probe(cand.device, cand.profile);
          probedList.push({
            driverId: cand.DriverClass.id,
            ok: Boolean(res?.ok),
            confidence: Number(res?.confidence) || 0,
            detail: res?.detail || cand.DriverClass.label,
          });
          if (res && res.ok) {
            confirmed.push({
              ...cand,
              confidence: Number(res.confidence) || cand.score,
              probeDetail: res.detail || cand.DriverClass.label,
            });
          }
        } catch (err) {
          probedList.push({
            driverId: cand.DriverClass.id,
            ok: false,
            confidence: 0,
            detail: err?.message || "probe failed",
          });
        }
      }

      if (confirmed.length) {
        confirmed.sort(
          (a, b) => b.confidence - a.confidence || b.score - a.score || b.priority - a.priority
        );
        return { ...confirmed[0], probedList };
      }

      const fallback = candidates.find((c) => c.priority <= 20) || candidates[0];
      let probeDetail = "未匹配已知厂商写入协议，已降级为通用模式";
      if (typeof fallback.DriverClass.probe === "function") {
        try {
          const fRes = await fallback.DriverClass.probe(fallback.device, fallback.profile);
          if (fRes?.detail) probeDetail = fRes.detail;
        } catch {
          // Keep default fallback detail
        }
      }
      return {
        ...fallback,
        confidence: fallback.score,
        probeDetail,
        probedList,
      };
    }

    createDriver(DriverClass, device, options = {}) {
      return new DriverClass(device, options);
    }
  }

  const driverPluginManager = new DriverPluginManager();

  const exported = { DriverPluginManager, driverPluginManager, parseHexId };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  } else {
    root.KbdPlatform = root.KbdPlatform || {};
    root.KbdPlatform.DriverPluginManager = DriverPluginManager;
    root.KbdPlatform.driverPluginManager = driverPluginManager;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
