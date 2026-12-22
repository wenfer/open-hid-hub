(function (root) {
  "use strict";

  const Keycodes =
    typeof require !== "undefined" ? require("../core/keycodes.js") : root.KbdPlatform.Keycodes;
  const ViaLayout =
    typeof require !== "undefined" ? require("../core/via_layout.js") : root.KbdPlatform.ViaLayout;
  const { BaseKeyboardDriver, HidTransport } =
    typeof require !== "undefined" ? require("../core/hid_driver_base.js") : root.KbdPlatform.HidDriverBase;
  const { driverPluginManager } =
    typeof require !== "undefined" ? require("../core/plugin_manager.js") : root.KbdPlatform;

  const VIA_RAW_SIZE = 32;
  const VIA_GET_PROTOCOL_VERSION = 0x01;
  const VIA_GET_KEYBOARD_VALUE = 0x02;
  const VIA_GET_KEYCODE = 0x04;
  const VIA_SET_KEYCODE = 0x05;
  const VIA_KEYMAP_RESET = 0x06;
  const VIA_LIGHTING_SET_VALUE = 0x07;
  const VIA_GET_LAYER_COUNT = 0x11;

  // QMK RGB Matrix channel IDs in VIA v3
  const VIA_QMK_RGB_MATRIX_CHANNEL = 0x03;
  const RGB_MATRIX_BRIGHTNESS = 0x01;
  const RGB_MATRIX_EFFECT = 0x02;
  const RGB_MATRIX_EFFECT_SPEED = 0x03;
  const RGB_MATRIX_COLOR = 0x04;

  function rgbToHsByte([r, g, b]) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === rn) h = ((gn - bn) / d) % 6;
      else if (max === gn) h = (bn - rn) / d + 2;
      else h = (rn - gn) / d + 4;
      h = Math.round(h * 60);
      if (h < 0) h += 360;
    }
    const s = max === 0 ? 0 : d / max;
    return [Math.round((h / 360) * 255) & 0xff, Math.round(s * 255) & 0xff];
  }

  class ViaQmkDriver extends BaseKeyboardDriver {
    static id = "via_qmk";
    static priority = 80;
    static label = "VIA / QMK";
    static filters = [{ usagePage: 0xff60, usage: 0x61 }];

    constructor(device, customProfileOrCtx = null) {
      const customProfile =
        customProfileOrCtx?.customViaProfile ||
        (customProfileOrCtx?.keys ? customProfileOrCtx : null);
      super(device, { customProfile });
      this.protocolVersion = 0;
      this.layerCount = 4;
      this.profile =
        customProfile || ViaLayout.buildMatrixFallbackLayout(device.productName || "VIA / QMK 键盘", 6, 15);
    }

    static matches(device, matchedProfile) {
      if (matchedProfile && matchedProfile.driver === "sonix_hfd") return false;
      return (device.collections || []).some((c) => c.usagePage === 0xff60 && c.usage === 0x61);
    }

    static score(device, matchedProfile) {
      return this.matches(device, matchedProfile) ? 80 : 0;
    }

    static async probe(device, matchedProfile) {
      if (!this.matches(device, matchedProfile)) {
        return { ok: false, confidence: 0, detail: "接口不匹配 VIA / QMK" };
      }
      const wasOpen = Boolean(device.opened);
      const transport = new HidTransport(device);
      try {
        await transport.open();
        const pkt = new Uint8Array(VIA_RAW_SIZE);
        pkt[0] = VIA_GET_PROTOCOL_VERSION;
        const waitResp = transport.waitForReport(
          (r) => r.length >= 3 && r[0] === VIA_GET_PROTOCOL_VERSION,
          280,
          "VIA 握手无响应"
        );
        await transport.sendOutput(0, pkt);
        const resp = await waitResp;
        const ver = (resp[1] << 8) | resp[2];
        if (ver > 0) {
          return { ok: true, confidence: 110, detail: `VIA / QMK v${ver}（主动握手确认）` };
        }
        return { ok: false, confidence: 0, detail: "VIA 协议版本号无效" };
      } catch {
        return { ok: false, confidence: 0, detail: "VIA 握手无响应" };
      } finally {
        if (wasOpen) {
          if (transport._attached && typeof device.removeEventListener === "function") {
            device.removeEventListener("inputreport", transport._onInputReport);
          }
        } else {
          await transport.close();
        }
      }
    }

    async onOpen() {
      await this.probe();
    }

    setLayoutProfile(profile) {
      this.profile = profile;
    }

    async sendViaCommand(bytes) {
      return this.transport.enqueue(async () => {
        const pkt = new Uint8Array(VIA_RAW_SIZE);
        for (let i = 0; i < Math.min(bytes.length, VIA_RAW_SIZE); i++) pkt[i] = bytes[i] & 0xff;
        const waitResp = this.transport.waitForReport(
          () => true,
          500,
          `VIA 命令 0x${pkt[0].toString(16)} 响应超时`
        );
        await this.transport.sendOutput(0, pkt);
        return waitResp;
      });
    }

    async probe() {
      try {
        const verResp = await this.sendViaCommand([VIA_GET_PROTOCOL_VERSION]);
        this.protocolVersion = (verResp[1] << 8) | verResp[2];
        const layerResp = await this.sendViaCommand([VIA_GET_LAYER_COUNT]);
        if (layerResp[1] >= 1 && layerResp[1] <= 16) {
          this.layerCount = layerResp[1];
        }
      } catch {
        // Keep safe defaults if probe partially fails
      }
      return { protocolVersion: this.protocolVersion, layerCount: this.layerCount };
    }

    getCapabilities() {
      const layers = [];
      for (let i = 0; i < this.layerCount; i++) {
        layers.push({ id: String(i), label: `Layer ${i}` });
      }
      return {
        driver: this.id,
        driverLabel: `${this.label} v${this.protocolVersion || 3}`,
        connectionMode: (this.device.productName || "").toLowerCase().includes("2.4g") ? "2.4g" : "usb",
        connectionLabel: `${this.device.productName || "VIA 键盘"} (WebHID)`,
        lighting: true,
        perKeyRgb: false,
        keymap: true,
        layers,
        macros: false,
        settings: false,
        battery: false,
        viaJsonImport: true,
        inspector: true,
      };
    }

    async getBattery() {
      return { supported: false, available: false, level: null, charging: null, reason: "VIA 协议暂不提供电池查询" };
    }

    async readLayerKeymap(layer = 0) {
      const layerIdx = Number(layer) || 0;
      const out = {};
      for (const k of this.profile.keys || []) {
        const resp = await this.sendViaCommand([VIA_GET_KEYCODE, layerIdx, k.row & 0xff, k.col & 0xff]);
        const code = (resp[4] << 8) | resp[5];
        out[k.key_index] = Keycodes.qmkCodeToLabel(code);
      }
      return out;
    }

    async setKeymap(mappings, layer = "0") {
      const layerIdx = layer === "base" ? 0 : layer === "fn" ? 1 : Number(layer) || 0;
      const byIdx = new Map((this.profile.keys || []).map((k) => [String(k.key_index), k]));
      let count = 0;
      for (const [keyIdent, spec] of Object.entries(mappings || {})) {
        const info = byIdx.get(String(keyIdent));
        if (!info) continue;
        const qmkCode = Keycodes.targetToQmkCode(spec);
        await this.sendViaCommand([
          VIA_SET_KEYCODE,
          layerIdx,
          info.row & 0xff,
          info.col & 0xff,
          (qmkCode >> 8) & 0xff,
          qmkCode & 0xff,
        ]);
        count += 1;
      }
      return { ok: true, mode: "hardware", protocol: "via-qmk", packet_count: count };
    }

    async setLighting({ enabled = true, mode = 1, brightness = 5, speed = 3, color = [255, 128, 0] }) {
      const effectId = !enabled ? 0 : Number(mode) || 1;
      const bri255 = Math.round((Math.max(0, Math.min(5, Number(brightness))) / 5) * 255);
      const spd255 = Math.round((Math.max(1, Math.min(5, Number(speed))) / 5) * 255);
      const [h, s] = rgbToHsByte(color);

      await this.sendViaCommand([VIA_LIGHTING_SET_VALUE, VIA_QMK_RGB_MATRIX_CHANNEL, RGB_MATRIX_EFFECT, effectId]);
      if (enabled) {
        await this.sendViaCommand([VIA_LIGHTING_SET_VALUE, VIA_QMK_RGB_MATRIX_CHANNEL, RGB_MATRIX_BRIGHTNESS, bri255]);
        await this.sendViaCommand([VIA_LIGHTING_SET_VALUE, VIA_QMK_RGB_MATRIX_CHANNEL, RGB_MATRIX_EFFECT_SPEED, spd255]);
        await this.sendViaCommand([VIA_LIGHTING_SET_VALUE, VIA_QMK_RGB_MATRIX_CHANNEL, RGB_MATRIX_COLOR, h, s]);
      }
      return { ok: true, mode: "hardware", protocol: "via-qmk", packet_count: enabled ? 4 : 1 };
    }

    async resetKeymap() {
      await this.sendViaCommand([VIA_KEYMAP_RESET]);
      return { ok: true, mode: "hardware", protocol: "via-qmk", packet_count: 1 };
    }

    async getKeyboardUptime() {
      const resp = await this.sendViaCommand([VIA_GET_KEYBOARD_VALUE, 0x01]);
      return ((resp[2] << 24) | (resp[3] << 16) | (resp[4] << 8) | resp[5]) >>> 0;
    }
  }

  driverPluginManager.register(ViaQmkDriver);

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { ViaQmkDriver, rgbToHsByte };
  } else {
    root.KbdPlatform = root.KbdPlatform || {};
    root.KbdPlatform.Drivers = root.KbdPlatform.Drivers || {};
    root.KbdPlatform.Drivers.ViaQmkDriver = ViaQmkDriver;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
