(function (root) {
  "use strict";

  const Keycodes =
    typeof require !== "undefined" ? require("../core/keycodes.js") : root.KbdPlatform.Keycodes;
  const { BaseKeyboardDriver, HidTransport } =
    typeof require !== "undefined" ? require("../core/hid_driver_base.js") : root.KbdPlatform.HidDriverBase;
  const { driverPluginManager } =
    typeof require !== "undefined" ? require("../core/plugin_manager.js") : root.KbdPlatform;

  const REPORT_SIZE = 64;
  const DONGLE_SIZE = 32;
  const DONGLE_MAX_CHUNK = 28;
  const TRAILER = [0xaa, 0x55];

  const CMD_END = 0x02;
  const CMD_KEYMAP_BASE = 0x11;
  const CMD_LIGHTING = 0x13;
  const CMD_MACRO = 0x15;
  const CMD_BEGIN = 0x18;
  const CMD_BEGIN_MACRO = 0x19;
  const CMD_PER_KEY_RGB = 0x23;
  const CMD_KEYMAP_FN = 0x27;
  const CMD_SETTINGS = 0x28;
  const CMD_SAVE = 0xf0;

  const CMD_24G_LIGHTING = 0x05;
  const CMD_24G_SETTINGS = 0x07;
  const CMD_24G_MACRO = 0x09;
  const CMD_24G_KEYMAP_BASE = 0x10;
  const CMD_24G_KEYMAP_FN = 0x12;
  const CMD_24G_PER_KEY_RGB = 0x14;
  const CMD_24G_BATTERY = 0x20;

  function getCollectionByteLength(device, kind) {
    let maxBytes = 0;
    for (const col of device.collections || []) {
      const list =
        kind === "feature"
          ? col.featureReports
          : kind === "output"
          ? col.outputReports
          : col.inputReports;
      for (const rep of list || []) {
        let bits = 0;
        for (const item of rep.items || []) {
          bits += (item.reportSize || 0) * (item.reportCount || 0);
        }
        maxBytes = Math.max(maxBytes, Math.ceil(bits / 8));
      }
    }
    return maxBytes;
  }

  function hasUsagePage(device, page) {
    return (device.collections || []).some((c) => c.usagePage === page);
  }

  function build24gPacket(cmd, length, sub, payload = []) {
    if (payload.length > DONGLE_MAX_CHUNK) {
      throw new Error(`2.4G payload exceeds ${DONGLE_MAX_CHUNK} bytes: ${payload.length}`);
    }
    const buf = new Uint8Array(DONGLE_SIZE);
    buf[0] = cmd & 0xff;
    buf[1] = length & 0xff;
    buf[2] = sub & 0xff;
    for (let i = 0; i < payload.length; i++) {
      buf[3 + i] = payload[i] & 0xff;
    }
    let sum = 0;
    for (let i = 0; i < 31; i++) sum += buf[i];
    buf[31] = sum & 0xff;
    return buf;
  }

  function buildLightingPayload16({ modeId, brightness, speed, direction, colorRgb, rainbow }) {
    const payload = new Uint8Array(16);
    if (modeId === 0) {
      payload[14] = TRAILER[0];
      payload[15] = TRAILER[1];
      return payload;
    }
    payload[0] = modeId & 0xff;
    payload[1] = Math.max(0, Math.min(255, Number(colorRgb[0]) || 0));
    payload[2] = Math.max(0, Math.min(255, Number(colorRgb[1]) || 0));
    payload[3] = Math.max(0, Math.min(255, Number(colorRgb[2]) || 0));
    payload[8] = rainbow ? 1 : 0;
    payload[9] = brightness & 0xff;
    payload[10] = speed & 0xff;
    payload[11] = direction & 0xff;
    payload[14] = TRAILER[0];
    payload[15] = TRAILER[1];
    return payload;
  }

  function parseBatteryResponse(bytes) {
    if (!bytes || bytes.length < 4 || bytes[0] !== 0x20 || bytes[3] === 0) return null;
    return {
      level: Math.min(100, bytes[3]),
      charging: bytes[2] === 1,
      raw_hex: Array.from(bytes.slice(0, 8))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join(""),
    };
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  class SonixHfdDriver extends BaseKeyboardDriver {
    static id = "sonix_hfd";
    static priority = 100;
    static label = "Sonix / HFD";
    static filters = [{ usagePage: 0xff13 }, { usagePage: 0xff60, usage: 0x61 }];

    constructor(device, profileOrCtx) {
      const profile = profileOrCtx?.profile || profileOrCtx;
      super(device, { profile });
      this.profile = profile;
      this.is24g = !hasUsagePage(device, 0xff13);
      this.delayMs = Number(profile?.device?.cmd_delay_ms ?? 35);
    }

    static matches(device, matchedProfile) {
      if (matchedProfile && matchedProfile.driver && matchedProfile.driver !== "sonix_hfd") return false;
      if (hasUsagePage(device, 0xff13)) {
        if (matchedProfile?.driver === "sonix_hfd") return true;
        return getCollectionByteLength(device, "feature") >= REPORT_SIZE;
      }
      if (hasUsagePage(device, 0xff60)) {
        const outLen = getCollectionByteLength(device, "output");
        const inLen = getCollectionByteLength(device, "input");
        return outLen === DONGLE_SIZE || inLen === DONGLE_SIZE;
      }
      return false;
    }

    static score(device, matchedProfile) {
      if (!this.matches(device, matchedProfile)) return 0;
      const cataloged = matchedProfile?.driver === "sonix_hfd";
      if (hasUsagePage(device, 0xff13)) return cataloged ? 100 : 75;
      return cataloged ? 95 : 70;
    }

    static async probe(device, matchedProfile) {
      if (!this.matches(device, matchedProfile)) {
        return { ok: false, confidence: 0, detail: "接口不匹配 Sonix / HFD" };
      }
      const cataloged = matchedProfile?.driver === "sonix_hfd";
      if (hasUsagePage(device, 0xff13)) {
        return {
          ok: true,
          confidence: cataloged ? 105 : 85,
          detail: cataloged ? "Sonix / HFD 有线（目录匹配）" : "Sonix / HFD 有线（0xFF13 特征接口识别）",
        };
      }
      const wasOpen = Boolean(device.opened);
      const transport = new HidTransport(device);
      try {
        await transport.open();
        const pkt = build24gPacket(CMD_24G_BATTERY, 0x01, 0x00, []);
        const waitAck = transport.waitForReport(
          (r) => r.length >= 3 && r[0] === CMD_24G_BATTERY && r[1] === 0x01,
          280,
          "Sonix 2.4G 握手超时"
        );
        await transport.sendOutput(0, pkt);
        await waitAck;
        return { ok: true, confidence: 108, detail: "Sonix / HFD 2.4G（主动握手确认）" };
      } catch {
        if (cataloged) {
          return { ok: true, confidence: 92, detail: "Sonix / HFD 2.4G（目录匹配，设备可能休眠）" };
        }
        return { ok: false, confidence: 0, detail: "非 Sonix 2.4G 协议" };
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

    _enqueue(fn) {
      return this.transport.enqueue(fn);
    }

    _waitForReport(match, timeoutMs = 400) {
      return this.transport.waitForReport(match, timeoutMs, "2.4G 键盘未响应（请确认处于 2.4G 模式且未休眠）");
    }

    getCapabilities() {
      return {
        driver: this.id,
        driverLabel: this.label,
        connectionMode: this.is24g ? "2.4g" : "usb",
        connectionLabel: this.is24g ? "2.4G 无线 (WebHID)" : "USB 有线 (WebHID)",
        lighting: true,
        perKeyRgb: true,
        keymap: true,
        layers: [
          { id: "base", label: "基础层 (Base)" },
          { id: "fn", label: "Fn 组合层" },
        ],
        macros: true,
        settings: true,
        battery: this.is24g,
        viaJsonImport: false,
        inspector: true,
      };
    }

    async _send24gPacket(cmd, length, sub, payload = []) {
      const pkt = build24gPacket(cmd, length, sub, payload);
      const waitAck = this._waitForReport(
        (r) => r.length >= 3 && r[0] === pkt[0] && r[1] === pkt[1] && r[2] === pkt[2],
        500
      );
      await this.transport.sendOutput(0, pkt);
      await waitAck;
      return pkt;
    }

    async _send24gChunks(cmd, blob) {
      const sent = [];
      let seq = 0;
      for (let off = 0; off < blob.length; off += DONGLE_MAX_CHUNK) {
        const chunk = blob.slice(off, off + DONGLE_MAX_CHUNK);
        sent.push(await this._send24gPacket(cmd, chunk.length, seq, chunk));
        seq = (seq + 1) & 0xff;
        if (off + DONGLE_MAX_CHUNK < blob.length) await sleep(2);
      }
      return sent;
    }

    async _sendUsbFeature(pkt64) {
      for (let attempt = 0; attempt < 6; attempt++) {
        await this.device.sendFeatureReport(0, pkt64);
        if (this.delayMs > 0) await sleep(this.delayMs);
        const view = await this.device.receiveFeatureReport(0);
        const ack = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
        if (ack[0] === 0xff && attempt < 5) {
          if (this.delayMs > 0) await sleep(this.delayMs);
          continue;
        }
        return;
      }
    }

    async _writeUsbTransaction(cmd, pages, beginCmd = CMD_BEGIN, save = true) {
      const beginPkt = new Uint8Array(REPORT_SIZE);
      beginPkt[0] = 0x04;
      beginPkt[1] = beginCmd;
      await this._sendUsbFeature(beginPkt);

      const hdr = new Uint8Array(REPORT_SIZE);
      hdr[0] = 0x04;
      hdr[1] = cmd;
      hdr[8] = pages.length & 0xff;
      await this._sendUsbFeature(hdr);

      for (const page of pages) {
        await this._sendUsbFeature(page);
      }

      const endPkt = new Uint8Array(REPORT_SIZE);
      endPkt[0] = 0x04;
      endPkt[1] = CMD_END;
      await this._sendUsbFeature(endPkt);

      if (save) {
        const savePkt = new Uint8Array(REPORT_SIZE);
        savePkt[0] = 0x04;
        savePkt[1] = CMD_SAVE;
        await this._sendUsbFeature(savePkt);
      }
    }

    async getBattery() {
      if (!this.is24g) {
        return { supported: false, available: false, level: null, charging: null, reason: "仅 2.4G 无线模式支持电量读取" };
      }
      return this._enqueue(async () => {
        try {
          const pkt = build24gPacket(CMD_24G_BATTERY, 0x01, 0x00, []);
          const waitBat = this._waitForReport((r) => r.length >= 4 && r[0] === 0x20, 500);
          await this.device.sendReport(0, pkt);
          const resp = await waitBat;
          const parsed = parseBatteryResponse(resp);
          if (!parsed) {
            return { supported: true, available: false, level: null, charging: null, reason: "未返回有效电量数据" };
          }
          return { supported: true, available: true, ...parsed };
        } catch (err) {
          return { supported: true, available: false, level: null, charging: null, reason: err.message };
        }
      });
    }

    async setLighting({ enabled = true, mode = 11, brightness = 5, speed = 3, direction = 0, color = [255, 128, 0], rainbow = false }) {
      const modeId = !enabled || mode === 0 || mode === 20 ? 0 : Number(mode);
      const payload16 = buildLightingPayload16({
        modeId,
        brightness: Number(brightness),
        speed: Number(speed),
        direction: Number(direction),
        colorRgb: color,
        rainbow: Boolean(rainbow),
      });
      return this._enqueue(async () => {
        if (this.is24g) {
          const pkt = await this._send24gPacket(CMD_24G_LIGHTING, 16, 0x00, payload16);
          return { ok: true, mode: "hardware", protocol: "webhid-2.4g", packet_count: 1, raw_hex: Array.from(pkt).map((b) => b.toString(16).padStart(2, "0")).join("") };
        }
        const page = new Uint8Array(REPORT_SIZE);
        page.set(payload16, 0);
        await this._writeUsbTransaction(CMD_LIGHTING, [page], CMD_BEGIN, true);
        return { ok: true, mode: "hardware", protocol: "webhid-usb", packet_count: 5 };
      });
    }

    async setPerKeyRgb(colorsMap) {
      const pagesCount = 9;
      const buf = new Uint8Array(pagesCount * REPORT_SIZE);
      for (let slot = 0; slot < 128; slot++) buf[slot * 4] = 0xff;

      const byIdx = new Map((this.profile.keys || []).map((k) => [String(k.key_index), k]));
      for (const [keyIdent, rgb] of Object.entries(colorsMap || {})) {
        const info = byIdx.get(String(keyIdent));
        if (!info) continue;
        const slot = info.light_index - 1;
        if (slot * 4 + 4 > buf.length - 2) continue;
        const [r, g, b] = rgb.map((c) => Math.max(0, Math.min(255, Number(c) || 0)));
        if (r === 0 && g === 0 && b === 0) {
          buf[slot * 4] = 0xff;
        } else {
          buf[slot * 4] = info.light_index & 0xff;
          buf[slot * 4 + 1] = r;
          buf[slot * 4 + 2] = g;
          buf[slot * 4 + 3] = b;
        }
      }
      buf[buf.length - 2] = TRAILER[0];
      buf[buf.length - 1] = TRAILER[1];

      return this._enqueue(async () => {
        if (this.is24g) {
          const modePl = new Uint8Array(16);
          modePl[0] = 0x80;
          modePl[14] = TRAILER[0];
          modePl[15] = TRAILER[1];
          await this._send24gPacket(CMD_24G_LIGHTING, 16, 0x00, modePl);
          const chunks = await this._send24gChunks(CMD_24G_PER_KEY_RGB, buf);
          return { ok: true, mode: "hardware", protocol: "webhid-2.4g", packet_count: 1 + chunks.length };
        }
        const pages = [];
        for (let i = 0; i < pagesCount; i++) pages.push(buf.slice(i * REPORT_SIZE, (i + 1) * REPORT_SIZE));
        await this._writeUsbTransaction(CMD_PER_KEY_RGB, pages, CMD_BEGIN, true);
        return { ok: true, mode: "hardware", protocol: "webhid-usb", packet_count: pagesCount + 4 };
      });
    }

    async setKeymap(mappings, layer = "base") {
      const pagesCount = 9;
      const buf = new Uint8Array(pagesCount * REPORT_SIZE);
      const keys = this.profile.keys || [];
      for (const k of keys) {
        const slot = k.key_index - 1;
        if (slot * 4 + 4 <= buf.length - 2) {
          buf[slot * 4 + 2] = k.code & 0xff;
        }
      }
      const byIdx = new Map(keys.map((k) => [String(k.key_index), k]));
      for (const [keyIdent, spec] of Object.entries(mappings || {})) {
        const info = byIdx.get(String(keyIdent));
        if (!info) continue;
        if (layer === "fn" && info.fnlayer_disable) {
          throw new Error(`按键 ${info.name} 不支持 Fn 层修改`);
        }
        const parsed = typeof spec === "string" ? Keycodes.parseKeyTarget(spec) : spec;
        const off = (info.key_index - 1) * 4;
        if (parsed.kind === "default") {
          buf.set([0x00, 0x00, info.code & 0xff, 0x00], off);
        } else if (parsed.kind === "disable") {
          buf.set([0xff, 0x00, 0x00, 0x00], off);
        } else if (parsed.kind === "key") {
          buf.set([0x00, 0x00, parsed.code & 0xff, 0x00], off);
        } else if (parsed.kind === "combo") {
          buf.set([0x01, parsed.mod_mask & 0xff, parsed.code & 0xff, 0x00], off);
        } else if (parsed.kind === "mouse") {
          buf.set([0x02, parsed.code & 0xff, 0x00, 0x00], off);
        } else if (parsed.kind === "consumer") {
          buf.set([0x03, 0x00, parsed.code & 0xff, (parsed.code >> 8) & 0xff], off);
        } else if (parsed.kind === "macro") {
          buf.set([0x04, parsed.macro_id & 0xff, parsed.repeat_mode & 0xff, parsed.repeat_count & 0xff], off);
        }
      }
      buf[buf.length - 2] = TRAILER[0];
      buf[buf.length - 1] = TRAILER[1];

      return this._enqueue(async () => {
        if (this.is24g) {
          const cmd = layer === "fn" ? CMD_24G_KEYMAP_FN : CMD_24G_KEYMAP_BASE;
          const chunks = await this._send24gChunks(cmd, buf);
          return { ok: true, mode: "hardware", protocol: "webhid-2.4g", packet_count: chunks.length };
        }
        const pages = [];
        for (let i = 0; i < pagesCount; i++) pages.push(buf.slice(i * REPORT_SIZE, (i + 1) * REPORT_SIZE));
        await this._writeUsbTransaction(layer === "fn" ? CMD_KEYMAP_FN : CMD_KEYMAP_BASE, pages, CMD_BEGIN, true);
        return { ok: true, mode: "hardware", protocol: "webhid-usb", packet_count: pagesCount + 4 };
      });
    }

    async setMacro(steps, macroId = 0) {
      const raw = [macroId & 0xff, (steps || []).length & 0xff];
      for (const st of steps || []) {
        const flags = (((st.type || "key") === "key" ? 0 : 1) << 1) | (st.pressed !== false ? 1 : 0);
        const code = Number(st.code || 0) & 0xff;
        const delay = Math.max(0, Math.min(65535, Number(st.delay_ms || 10)));
        raw.push(flags, code, delay & 0xff, (delay >> 8) & 0xff);
      }

      return this._enqueue(async () => {
        if (this.is24g) {
          const blob = new Uint8Array([...raw, TRAILER[0], TRAILER[1]]);
          const chunks = await this._send24gChunks(CMD_24G_MACRO, blob);
          return { ok: true, mode: "hardware", protocol: "webhid-2.4g", packet_count: chunks.length };
        }
        const total = Math.ceil((raw.length + 2) / REPORT_SIZE) * REPORT_SIZE;
        const buf = new Uint8Array(total);
        buf.set(raw, 0);
        buf[total - 2] = TRAILER[0];
        buf[total - 1] = TRAILER[1];
        const pages = [];
        for (let i = 0; i < total / REPORT_SIZE; i++) pages.push(buf.slice(i * REPORT_SIZE, (i + 1) * REPORT_SIZE));
        await this._writeUsbTransaction(CMD_MACRO, pages, CMD_BEGIN_MACRO, true);
        return { ok: true, mode: "hardware", protocol: "webhid-usb", packet_count: pages.length + 4 };
      });
    }

    async setSettings({ debounce = 2, sleep_minutes = 5, win_lock = false, profile_id = 0 }) {
      const deb = Number(debounce);
      if (deb < 1 || deb > 5) throw new Error(`防抖档位需在 1..5，当前为 ${deb}`);
      return this._enqueue(async () => {
        if (this.is24g) {
          const pl = new Uint8Array(16);
          pl[0] = 0x00;
          pl[1] = 0x01;
          pl[2] = win_lock ? 1 : 0;
          pl[6] = Math.max(0, Math.min(255, Number(sleep_minutes) || 5));
          pl[8] = deb & 0xff;
          pl[14] = TRAILER[0];
          pl[15] = TRAILER[1];
          await this._send24gPacket(CMD_24G_SETTINGS, 16, 0x00, pl);
          return { ok: true, mode: "hardware", protocol: "webhid-2.4g", packet_count: 1 };
        }
        const page = new Uint8Array(REPORT_SIZE);
        page[0] = 0x00;
        page[1] = Number(profile_id) & 0x03;
        page[2] = 0x5a;
        page[3] = win_lock ? 1 : 0;
        page[4] = deb & 0xff;
        page[5] = Math.max(0, Math.min(255, Number(sleep_minutes) || 5));
        page[62] = TRAILER[0];
        page[63] = TRAILER[1];
        await this._writeUsbTransaction(CMD_SETTINGS, [page], CMD_BEGIN, true);
        return { ok: true, mode: "hardware", protocol: "webhid-usb", packet_count: 5 };
      });
    }
  }

  driverPluginManager.register(SonixHfdDriver);

  const exported = {
    SonixHfdDriver,
    build24gPacket,
    buildLightingPayload16,
    parseBatteryResponse,
    getCollectionByteLength,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  } else {
    root.KbdPlatform = root.KbdPlatform || {};
    root.KbdPlatform.Drivers = root.KbdPlatform.Drivers || {};
    root.KbdPlatform.Drivers.SonixHfdDriver = SonixHfdDriver;
    root.KbdPlatform.Drivers.SonixHelpers = exported;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
