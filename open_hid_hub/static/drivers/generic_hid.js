(function (root) {
  "use strict";

  const { BaseKeyboardDriver } =
    typeof require !== "undefined" ? require("../core/hid_driver_base.js") : root.KbdPlatform.HidDriverBase;
  const { driverPluginManager } =
    typeof require !== "undefined" ? require("../core/plugin_manager.js") : root.KbdPlatform;

  function parseHexBytes(hexStr) {
    const clean = String(hexStr || "").replace(/[^0-9a-fA-F]/g, "");
    if (clean.length % 2 !== 0) {
      throw new Error("十六进制报文长度必须为偶数");
    }
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  function toHex(bytes) {
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(" ");
  }

  class GenericHidDriver extends BaseKeyboardDriver {
    static id = "generic_hid";
    static priority = 10;
    static label = "通用 HID 探测器";
    static filters = [];

    static matches() {
      return true;
    }

    static score(device) {
      const hasVendorPage = (device.collections || []).some(
        (c) => c.usagePage === 0xff13 || c.usagePage === 0xff60
      );
      return hasVendorPage ? 40 : 10;
    }

    static async probe(device) {
      return {
        ok: true,
        confidence: this.score(device),
        detail: "未匹配已知厂商写入协议，已降级为通用探测模式",
      };
    }

    onReport({ reportId, bytes }) {
      this.events.emit("input", {
        reportId,
        hex: toHex(bytes),
        length: bytes.length,
        ts: new Date().toLocaleTimeString(),
      });
    }

    onInput(cb) {
      return this.onEvent("input", cb);
    }

    getCapabilities() {
      return {
        ...super.getCapabilities(),
        connectionMode: (this.device?.productName || "").toLowerCase().includes("2.4g") ? "2.4g" : "usb",
        connectionLabel: `${this.device?.productName || "通用 HID"} (只读探测)`,
      };
    }

    async sendRawReport({ reportType = "output", reportId = 0, hexData = "" }) {
      const id = Number(reportId) || 0;
      if (reportType === "get_feature") {
        const bytes = await this.transport.receiveFeature(id);
        return { ok: true, reportType, reportId: id, hex: toHex(bytes), length: bytes.length };
      }
      const bytes = parseHexBytes(hexData);
      if (reportType === "feature") {
        await this.transport.sendFeature(id, bytes);
      } else {
        await this.transport.sendOutput(id, bytes);
      }
      return { ok: true, reportType, reportId: id, hex: toHex(bytes), length: bytes.length };
    }
  }

  driverPluginManager.register(GenericHidDriver);

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { GenericHidDriver, parseHexBytes, toHex };
  } else {
    root.KbdPlatform = root.KbdPlatform || {};
    root.KbdPlatform.Drivers = root.KbdPlatform.Drivers || {};
    root.KbdPlatform.Drivers.GenericHidDriver = GenericHidDriver;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
