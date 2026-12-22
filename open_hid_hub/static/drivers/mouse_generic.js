(function (root) {
  "use strict";

  const { BaseMouseDriver } =
    typeof require !== "undefined" ? require("../core/hid_driver_base.js") : root.KbdPlatform.HidDriverBase;
  const { driverPluginManager } =
    typeof require !== "undefined" ? require("../core/plugin_manager.js") : root.KbdPlatform;

  class GenericMouseDriver extends BaseMouseDriver {
    static id = "generic_mouse";
    static priority = 10;
    static label = "通用 HID 鼠标";
    static filters = [];

    static matches() {
      return true;
    }

    static score(device) {
      const cols = device?.collections || [];
      if (cols.some((c) => c.usagePage >= 0xff00)) return 60;
      if (cols.some((c) => c.usagePage === 0x01 && c.usage === 0x02)) return 20;
      return 10;
    }

    static async probe(device) {
      return {
        ok: true,
        confidence: this.score(device),
        detail: "未匹配已知鼠标写入协议，已降级为通用模式",
      };
    }

    async getBattery() {
      return {
        supported: false,
        available: false,
        level: null,
        charging: null,
        reason: "通用 HID 鼠标未公开电池通道",
      };
    }

    async applyConfig() {
      return {
        ok: true,
        mode: "mock",
        driver: this.id,
        note: "当前鼠标未匹配厂商写入协议，参数已保存至本地浏览器，可使用实时回报率测试功能。",
      };
    }
  }

  driverPluginManager.register(GenericMouseDriver);

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { GenericMouseDriver };
  } else {
    root.KbdPlatform = root.KbdPlatform || {};
    root.KbdPlatform.MouseDrivers = root.KbdPlatform.MouseDrivers || {};
    root.KbdPlatform.MouseDrivers.GenericMouseDriver = GenericMouseDriver;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
