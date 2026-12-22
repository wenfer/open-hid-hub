(function (root) {
  "use strict";

  const { BaseMouseDriver, HidTransport } =
    typeof require !== "undefined" ? require("../core/hid_driver_base.js") : root.KbdPlatform.HidDriverBase;
  const { driverPluginManager } =
    typeof require !== "undefined" ? require("../core/plugin_manager.js") : root.KbdPlatform;
  const { DPI_3311, sensorCodecs } =
    typeof require !== "undefined" ? require("../core/sensor_codecs.js") : root.KbdPlatform;

  const COMPX_REPORT_ID = 0x08;
  const COMPX_RESPONSE_ID = 0x09;
  const COMPX_PAYLOAD_LEN = 16;
  const COMPX_VIDS = [0x373b, 0x3554];

  const POLLING_TO_CODE = {
    125: 0x08,
    250: 0x04,
    500: 0x02,
    1000: 0x01,
    2000: 0x10,
    4000: 0x20,
    8000: 0x40,
  };

  const CODE_TO_POLLING = Object.fromEntries(
    Object.entries(POLLING_TO_CODE).map(([hz, code]) => [code, Number(hz)])
  );

  const MOUSE_BUTTON_ACTIONS = {
    LEFT: { label: "左键 (Left Click)", category: "mouse", bytes: [0x01, 0x01, 0x00] },
    RIGHT: { label: "右键 (Right Click)", category: "mouse", bytes: [0x01, 0x02, 0x00] },
    MIDDLE: { label: "中键 (Middle Click)", category: "mouse", bytes: [0x01, 0x04, 0x00] },
    BACK: { label: "后退 (Back)", category: "mouse", bytes: [0x01, 0x08, 0x00] },
    FORWARD: { label: "前进 (Forward)", category: "mouse", bytes: [0x01, 0x10, 0x00] },
    DPI_LOOP: { label: "DPI 循环切换", category: "dpi", bytes: [0x02, 0x01, 0x00] },
    DPI_PLUS: { label: "DPI +", category: "dpi", bytes: [0x02, 0x02, 0x00] },
    DPI_MINUS: { label: "DPI -", category: "dpi", bytes: [0x02, 0x03, 0x00] },
    DOUBLE_CLICK: { label: "双击左键", category: "fire", bytes: [0x04, 0x32, 0x02] },
    TRIPLE_CLICK: { label: "三连击左键", category: "fire", bytes: [0x04, 0x32, 0x03] },
    RGB_SWITCH: { label: "灯效模式切换", category: "system", bytes: [0x07, 0x00, 0x00] },
    POLLING_SWITCH: { label: "回报率切换", category: "system", bytes: [0x08, 0x00, 0x00] },
    PROFILE_SWITCH: { label: "板载配置切换", category: "system", bytes: [0x09, 0x00, 0x00] },
    DISABLE: { label: "禁用按键", category: "system", bytes: [0x00, 0x00, 0x00] },
  };

  const MEDIA_USAGES = {
    0x00cd: "播放 / 暂停",
    0x00b5: "下一曲",
    0x00b6: "上一曲",
    0x00b7: "停止播放",
    0x00e9: "音量 +",
    0x00ea: "音量 -",
    0x00e2: "静音",
    0x0192: "计算器",
    0x0194: "文件管理器",
    0x0223: "浏览器主页",
    0x0221: "网页搜索",
  };

  const MODIFIER_HID_CODES = [
    [0x01, 0xe0], // Ctrl
    [0x02, 0xe1], // Shift
    [0x04, 0xe2], // Alt
    [0x08, 0xe3], // Win / GUI
  ];

  function compxChecksum(bytes) {
    let sum = 0;
    for (let i = 0; i < bytes.length; i++) sum = (sum + (bytes[i] & 0xff)) & 0xff;
    return (0x55 - sum) & 0xff;
  }

  function pairByte(v) {
    const b = v & 0xff;
    return [b, (0x55 - b) & 0xff];
  }

  function verifyPair(v, chk) {
    return (((v & 0xff) + (chk & 0xff)) & 0xff) === 0x55;
  }

  function buildCompxPacket(cmd, addrHi = 0, addrLo = 0, dataBytes = [], explicitLen = null) {
    const pkt = new Uint8Array(COMPX_PAYLOAD_LEN);
    pkt[0] = cmd & 0xff;
    pkt[1] = 0x00;
    pkt[2] = addrHi & 0xff;
    pkt[3] = addrLo & 0xff;
    pkt[4] = (explicitLen != null ? explicitLen : dataBytes.length) & 0xff;
    for (let i = 0; i < Math.min(dataBytes.length, 10); i++) {
      pkt[5 + i] = dataBytes[i] & 0xff;
    }
    let sum = COMPX_REPORT_ID;
    for (let i = 0; i < 15; i++) sum = (sum + pkt[i]) & 0xff;
    pkt[15] = (0x55 - sum) & 0xff;
    return pkt;
  }

  function clamp(n, lo, hi) {
    return Math.max(lo, Math.min(hi, n));
  }

  function encodeDpiAxis(dpi, codec = "paw3395") {
    const strategy = sensorCodecs.get(codec) || sensorCodecs.get("paw3395");
    return strategy.encodeAxis(dpi);
  }

  function encodeDpiStage(xDpi, yDpi, codec = "paw3395") {
    const strategy = sensorCodecs.get(codec) || sensorCodecs.get("paw3395");
    return strategy.encodeStage(xDpi, yDpi);
  }

  function decodeDpiStage(bytes4, codec = "paw3395") {
    const strategy = sensorCodecs.get(codec) || sensorCodecs.get("paw3395");
    return strategy.decodeStage(bytes4);
  }

  function detectSensorCodec(dpiTable32, productId, profile = null) {
    return sensorCodecs.resolve("auto", dpiTable32, productId, profile).id;
  }

  // Legacy 16-bit helpers kept for compatibility
  function encodeDpiValue(dpi) {
    const clamped = clamp(Math.round(Number(dpi) / 50) * 50, 100, 26000);
    const step = Math.max(0, Math.round(clamped / 50) - 1);
    return [step & 0xff, (step >> 8) & 0xff];
  }

  function decodeDpiValue(lo, hi) {
    const step = ((hi & 0xff) << 8) | (lo & 0xff);
    return clamp((step + 1) * 50, 100, 26000);
  }

  function rgbToHex(r, g, b) {
    return (
      "#" +
      [r, g, b]
        .map((c) => clamp(c | 0, 0, 255).toString(16).padStart(2, "0"))
        .join("")
    );
  }

  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return [255, 0, 0];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
  }

  function normalizeButtonBinding(binding) {
    if (!binding) return { type: "preset", key: "DISABLE" };
    if (typeof binding === "string") return { type: "preset", key: binding };
    if (binding.type) return binding;
    return { type: "preset", key: "LEFT" };
  }

  function encodeButtonBinding(binding) {
    const b = normalizeButtonBinding(binding);
    let tri = [0x00, 0x00, 0x00];
    let zone2 = null;

    if (b.type === "preset") {
      tri = (MOUSE_BUTTON_ACTIONS[b.key] || MOUSE_BUTTON_ACTIONS.DISABLE).bytes;
    } else if (b.type === "fire") {
      tri = [0x04, clamp(Number(b.delayMs) || 50, 1, 255), clamp(Number(b.count) || 2, 2, 255)];
    } else if (b.type === "macro") {
      tri = [0x06, clamp(Number(b.macroIndex) || 0, 0, 7), (Number(b.repeatMode) || 0xfe) & 0xff];
    } else if (b.type === "combo") {
      tri = [0x05, 0x00, 0x00];
      const seq = [];
      const mask = Number(b.modMask) || 0;
      const keycode = Number(b.keycode) || 0;
      for (const [bit, hid] of MODIFIER_HID_CODES) {
        if (mask & bit) seq.push(0x81, hid, 0x00);
      }
      if (keycode) seq.push(0x81, keycode & 0xff, 0x00, 0x41, keycode & 0xff, 0x00);
      for (let i = MODIFIER_HID_CODES.length - 1; i >= 0; i--) {
        const [bit, hid] = MODIFIER_HID_CODES[i];
        if (mask & bit) seq.push(0x41, hid, 0x00);
      }
      const count = Math.floor(seq.length / 3);
      const body = [count, ...seq];
      zone2 = new Uint8Array(32);
      zone2.set(body.slice(0, 31), 0);
      zone2[Math.min(31, body.length)] = compxChecksum(body.slice(0, 31));
    } else if (b.type === "media") {
      tri = [0x05, 0x00, 0x00];
      const usage = Number(b.usage) || 0x00cd;
      const lo = usage & 0xff;
      const hi = (usage >> 8) & 0xff;
      const body = [0x02, 0x82, lo, hi, 0x42, lo, hi];
      zone2 = new Uint8Array(32);
      zone2.set(body, 0);
      zone2[7] = compxChecksum(body);
    } else if (b.type === "raw" && Array.isArray(b.bytes) && b.bytes.length >= 3) {
      tri = [b.bytes[0] & 0xff, b.bytes[1] & 0xff, b.bytes[2] & 0xff];
    }

    return {
      matrix4: [tri[0], tri[1], tri[2], compxChecksum(tri)],
      zone2,
    };
  }

  function decodeButtonSlot(bytes4) {
    if (!bytes4 || bytes4.length < 4) return { type: "preset", key: "LEFT" };
    const [b0, b1, b2, chk] = bytes4;
    if ((chk & 0xff) !== compxChecksum([b0, b1, b2])) {
      return { type: "raw", bytes: [b0, b1, b2] };
    }
    for (const [key, act] of Object.entries(MOUSE_BUTTON_ACTIONS)) {
      if (act.bytes[0] === b0 && act.bytes[1] === b1 && act.bytes[2] === b2) {
        return { type: "preset", key };
      }
    }
    if (b0 === 0x04) {
      return { type: "fire", delayMs: b1 || 50, count: b2 || 2 };
    }
    if (b0 === 0x06) {
      return { type: "macro", macroIndex: b1, repeatMode: b2 || 0xfe };
    }
    if (b0 === 0x05) {
      return { type: "combo", modMask: 0, keycode: 0, label: "键盘/多媒体按键" };
    }
    return { type: "raw", bytes: [b0, b1, b2] };
  }

  function decodeZone2Binding(buf32) {
    if (!buf32 || buf32.length < 8) return null;
    const count = buf32[0];
    if (!count || count > 10) return null;
    const act1 = buf32[1];
    if (act1 === 0x82 && count >= 2) {
      const usage = buf32[2] | (buf32[3] << 8);
      return { type: "media", usage, label: MEDIA_USAGES[usage] || `多媒体 0x${usage.toString(16)}` };
    }
    if (act1 === 0x81) {
      let modMask = 0;
      let keycode = 0;
      for (let i = 0; i < count; i++) {
        const off = 1 + i * 3;
        if (off + 1 >= buf32.length) break;
        const type = buf32[off];
        const code = buf32[off + 1];
        if ((type & 0x80) === 0) continue;
        const mod = MODIFIER_HID_CODES.find(([, hid]) => hid === code);
        if (mod) modMask |= mod[0];
        else keycode = code;
      }
      return { type: "combo", modMask, keycode, label: `HID 0x${keycode.toString(16)}` };
    }
    return null;
  }

  class CompxMouseDriver extends BaseMouseDriver {
    static id = "compx_mouse";
    static priority = 100;
    static label = "Compx 游戏鼠标";
    static filters = [
      { vendorId: 0x373b, usagePage: 0xff02 },
      { vendorId: 0x3554, usagePage: 0xff02 },
      { usagePage: 0xff02 },
    ];

    constructor(device, options = {}) {
      super(device, options);
      this.profileMeta = options.profile || null;
      this._lastEeprom = null;
    }

    static matches(device, profile = null) {
      if (profile && profile.driver && profile.driver !== "compx_mouse") return false;
      const cols = device.collections || [];
      const hasFF02Report08 = cols.some(
        (c) =>
          c.usagePage === 0xff02 &&
          ((c.outputReports || []).some((r) => r.reportId === COMPX_REPORT_ID) ||
            (c.inputReports || []).some((r) => r.reportId === COMPX_REPORT_ID))
      );
      if (hasFF02Report08) return true;
      return (
        COMPX_VIDS.includes(device.vendorId) &&
        cols.some((c) => c.usagePage === 0xff02)
      );
    }

    static score(device, profile = null) {
      return this.matches(device, profile) ? 100 : 0;
    }

    static async probe(device, profile = null) {
      if (!this.matches(device, profile)) {
        return { ok: false, confidence: 0, detail: "接口不匹配 Compx 鼠标" };
      }
      const wasOpen = Boolean(device.opened);
      const transport = new HidTransport(device);
      try {
        await transport.open();
        const pkt = buildCompxPacket(0x03, 0, 0, []);
        const waitAck = transport.waitForReport(
          (r, rid) => (rid === COMPX_REPORT_ID || rid === COMPX_RESPONSE_ID) && r.length >= 1 && r[0] === 0x03,
          300,
          "Compx 握手超时"
        );
        await transport.sendOutput(COMPX_REPORT_ID, pkt);
        await waitAck;
        return { ok: true, confidence: 115, detail: "Compx 无线/有线协议（主动握手确认）" };
      } catch {
        return { ok: true, confidence: 90, detail: "Compx 接口匹配（鼠标可能处于休眠）" };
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

    onReport({ reportId, bytes }) {
      if (reportId !== COMPX_REPORT_ID && reportId !== COMPX_RESPONSE_ID) return;
      if (bytes.length >= 7 && bytes[0] === 0x0a) {
        this.events.emit("statusChanged", { mask: bytes[5], raw: bytes });
      }
    }

    onStatusChanged(cb) {
      return this.onEvent("statusChanged", cb);
    }

    getCapabilities() {
      return {
        driver: this.id,
        driverLabel: this.label,
        readConfig: true,
        writeConfig: true,
        independentXY: true,
        dpiColors: true,
        lodOptions: [0.7, 1, 2],
        pollingRates: [125, 250, 500, 1000, 2000, 4000, 8000],
        macros: true,
        factoryReset: true,
        battery: true,
        sensorCodecs: sensorCodecs.list(),
      };
    }

    async _sendCommand(cmd, addrHi = 0, addrLo = 0, dataBytes = [], explicitLen = null) {
      return this.transport.enqueue(async () => {
        const pkt = buildCompxPacket(cmd, addrHi, addrLo, dataBytes, explicitLen);
        const waitAck = this.transport.waitForReport(
          (r, rid) => (rid === COMPX_REPORT_ID || rid === COMPX_RESPONSE_ID) && r.length >= 1 && r[0] === cmd,
          500,
          "鼠标未响应（请确认鼠标已唤醒且处于连接状态）"
        );
        await this.transport.sendOutput(COMPX_REPORT_ID, pkt);
        return waitAck;
      });
    }

    async getDeviceInfo() {
      const info = { online: true, fwMain: null, fwSub: null };
      try {
        const r3 = await this._sendCommand(0x03, 0, 0, []);
        info.online = r3[5] === 1;
      } catch {
        // Ignore if unsupported
      }
      try {
        const r1 = await this._sendCommand(0x01, 0, 0, []);
        if (r1[4] >= 2) {
          info.fwMain = `v${r1[5].toString(16).padStart(2, "0")}.${r1[6].toString(16).padStart(2, "0")}`;
        }
      } catch {
        // Ignore if unsupported
      }
      try {
        const r12 = await this._sendCommand(0x12, 0, 0, []);
        if (r12[4] >= 2) {
          info.fwSub = `v${r12[5].toString(16).padStart(2, "0")}.${r12[6].toString(16).padStart(2, "0")}`;
        }
      } catch {
        // Ignore if unsupported
      }
      return info;
    }

    async getBattery() {
      try {
        const resp = await this._sendCommand(0x04, 0x00, 0x00, []);
        const level = Math.min(100, resp[5] || 0);
        const charging = resp[6] === 1;
        const voltageMv = ((resp[7] || 0) << 8) | (resp[8] || 0);
        const voltageV = voltageMv >= 2500 && voltageMv <= 5000 ? (voltageMv / 1000).toFixed(2) : null;
        return {
          supported: true,
          available: level > 0,
          level: level > 0 ? level : null,
          charging,
          voltageMv: voltageMv > 0 ? voltageMv : null,
          voltageV,
          raw_hex: Array.from(resp.slice(0, 10))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join(""),
        };
      } catch (err) {
        return { supported: true, available: false, level: null, charging: null, reason: err.message };
      }
    }

    async readEeprom(addr, length = 8) {
      const hi = (addr >> 8) & 0xff;
      const lo = addr & 0xff;
      const readLen = clamp(Number(length) || 8, 1, 10);
      const resp = await this._sendCommand(0x08, hi, lo, [], readLen);
      return resp.slice(5, 5 + readLen);
    }

    async readEepromRange(addr, totalLen) {
      const out = new Uint8Array(totalLen);
      let off = 0;
      while (off < totalLen) {
        const chunkLen = Math.min(10, totalLen - off);
        const chunk = await this.readEeprom(addr + off, chunkLen);
        out.set(chunk, off);
        off += chunkLen;
      }
      return out;
    }

    async writeEeprom(addr, dataBytes) {
      const hi = (addr >> 8) & 0xff;
      const lo = addr & 0xff;
      return this._sendCommand(0x07, hi, lo, dataBytes);
    }

    async writeEepromRange(addr, bytes) {
      let off = 0;
      let packets = 0;
      while (off < bytes.length) {
        const slice = Array.from(bytes.slice(off, off + 10));
        await this.writeEeprom(addr + off, slice);
        packets += 1;
        off += slice.length;
      }
      return packets;
    }

    async readConfig(preferredCodec = "auto") {
      const mem = await this.readEepromRange(0x0000, 0x00c0);
      this._lastEeprom = mem;

      const pollingRate = verifyPair(mem[0x00], mem[0x01]) ? CODE_TO_POLLING[mem[0x00]] || 1000 : 1000;
      const dpiCount = verifyPair(mem[0x02], mem[0x03]) ? clamp(mem[0x02] || 4, 1, 8) : 4;
      const activeDpiIndex = verifyPair(mem[0x04], mem[0x05])
        ? clamp(mem[0x04] || 0, 0, dpiCount - 1)
        : 0;
      const rawLod = verifyPair(mem[0x0a], mem[0x0b]) ? mem[0x0a] : 1;
      const lodMm = rawLod === 3 ? 0.7 : rawLod === 2 ? 2 : 1;

      const detectedCodec =
        preferredCodec === "paw3311" || preferredCodec === "paw3395"
          ? preferredCodec
          : detectSensorCodec(mem.slice(0x0c, 0x2c), this.device?.productId);

      const dpiStages = [];
      let enableXY = false;
      for (let i = 0; i < 8; i++) {
        const dOff = 0x0c + i * 4;
        const cOff = 0x2c + i * 4;
        const decoded = decodeDpiStage(mem.slice(dOff, dOff + 4), detectedCodec);
        const colValid = (mem[cOff + 3] & 0xff) === compxChecksum(mem.slice(cOff, cOff + 3));
        const color = colValid ? rgbToHex(mem[cOff], mem[cOff + 1], mem[cOff + 2]) : "#ff0000";
        if (i < dpiCount && decoded.x !== decoded.y) enableXY = true;
        dpiStages.push({ x: decoded.x, y: decoded.y, color });
      }

      const dpiLed = {
        mode: verifyPair(mem[0x4c], mem[0x4d]) ? mem[0x4c] : 1,
        brightness: verifyPair(mem[0x4e], mem[0x4f]) ? mem[0x4e] : 128,
        speed: verifyPair(mem[0x50], mem[0x51]) ? mem[0x50] : 3,
        offFlag: verifyPair(mem[0x52], mem[0x53]) ? mem[0x52] : 0,
      };

      const buttons = {};
      for (let slot = 0; slot < 6; slot++) {
        const off = 0x60 + slot * 4;
        let decoded = decodeButtonSlot(mem.slice(off, off + 4));
        if (decoded.type === "combo") {
          try {
            const z2 = await this.readEepromRange(0x0100 + slot * 0x20, 16);
            const z2Decoded = decodeZone2Binding(z2);
            if (z2Decoded) decoded = z2Decoded;
          } catch {
            // Keep generic combo label if Zone 2 read fails
          }
        }
        buttons[slot] = decoded;
      }

      const debounceMs = verifyPair(mem[0xa9], mem[0xaa]) ? clamp(mem[0xa9], 0, 30) : 8;
      const motionSync = verifyPair(mem[0xab], mem[0xac]) ? mem[0xab] === 1 : true;
      const sleepSeconds = verifyPair(mem[0xad], mem[0xae]) ? clamp((mem[0xad] || 6) * 10, 10, 2550) : 60;
      const angleSnap = verifyPair(mem[0xaf], mem[0xb0]) ? mem[0xaf] === 1 : false;
      const rippleControl = verifyPair(mem[0xb1], mem[0xb2]) ? mem[0xb1] === 1 : false;
      const ledOffMoving = verifyPair(mem[0xb3], mem[0xb4]) ? mem[0xb3] === 1 : false;
      const deepSleepVal = verifyPair(mem[0xb7], mem[0xb8]) ? mem[0xb7] : 6;
      const rawMode = verifyPair(mem[0xb9], mem[0xba]) ? mem[0xb9] : 1;
      const sensorMode = rawMode === 0 ? "lp" : rawMode === 2 ? "competitive" : "hp";

      return {
        pollingRate,
        dpiCount,
        activeDpiIndex,
        detectedCodec,
        enableXY,
        dpiStages,
        dpiLed,
        lodMm,
        buttons,
        debounceMs,
        motionSync,
        sleepSeconds,
        angleSnap,
        rippleControl,
        ledOffMoving,
        deepSleepVal,
        sensorMode,
      };
    }

    async applyConfig(cfg, { diffOnly = true } = {}) {
      const codec =
        cfg.sensorCodec && cfg.sensorCodec !== "auto"
          ? cfg.sensorCodec
          : cfg.detectedCodec || detectSensorCodec([], this.device?.productId);

      // Guardrail: at least one physical button (0..5) must stay Left Click
      const btnMap = cfg.buttons || {};
      const hasLeft = [0, 1, 2, 3, 4, 5].some((slot) => {
        const b = normalizeButtonBinding(btnMap[slot]);
        return b.type === "preset" && b.key === "LEFT";
      });
      if (!hasLeft) {
        throw new Error("至少需要保留一个按键作为“左键 (Left Click)”，否则鼠标将无法点击。");
      }

      const dpiCount = clamp(Number(cfg.dpiCount) || 4, 1, 8);
      const activeIdx = clamp(Number(cfg.activeDpiIndex) || 0, 0, dpiCount - 1);
      const pollCode = POLLING_TO_CODE[Number(cfg.pollingRate)] || 0x01;
      const lodCode = Number(cfg.lodMm) === 0.7 ? 3 : Number(cfg.lodMm) === 2 ? 2 : 1;
      const modeCode = cfg.sensorMode === "lp" ? 0 : cfg.sensorMode === "competitive" ? 2 : 1;

      const writes = [];
      writes.push({ addr: 0x0000, data: pairByte(pollCode), name: "pollingRate" });
      writes.push({ addr: 0x0002, data: pairByte(dpiCount), name: "dpiCount" });
      writes.push({ addr: 0x0004, data: pairByte(activeIdx), name: "activeDpiIndex" });
      writes.push({ addr: 0x000a, data: pairByte(lodCode), name: "lodMm" });

      const stages = Array.isArray(cfg.dpiStages) ? cfg.dpiStages : [];
      for (let i = 0; i < 8; i++) {
        const st = stages[i];
        const xVal = typeof st === "object" && st ? st.x : Number(st) || 800;
        const yVal = cfg.enableXY && typeof st === "object" && st ? st.y : xVal;
        writes.push({
          addr: 0x000c + i * 4,
          data: encodeDpiStage(xVal, yVal, codec),
          name: `dpiStage${i}`,
        });
        const [r, g, b] = hexToRgb(typeof st === "object" && st ? st.color : "#ff0000");
        writes.push({
          addr: 0x002c + i * 4,
          data: [r, g, b, compxChecksum([r, g, b])],
          name: `dpiColor${i}`,
        });
      }

      if (cfg.dpiLed) {
        const l = cfg.dpiLed;
        writes.push({
          addr: 0x004c,
          data: [
            ...pairByte(clamp(Number(l.mode) ?? 1, 0, 2)),
            ...pairByte(clamp(Number(l.brightness) ?? 128, 0, 255)),
            ...pairByte(clamp(Number(l.speed) ?? 3, 1, 5)),
            ...pairByte(l.offFlag ? 1 : 0),
          ],
          name: "dpiLed",
        });
      }

      const zone2Writes = [];
      for (let slot = 0; slot < 6; slot++) {
        if (btnMap[slot] == null) continue;
        const { matrix4, zone2 } = encodeButtonBinding(btnMap[slot]);
        writes.push({ addr: 0x0060 + slot * 4, data: matrix4, name: `button${slot}` });
        if (zone2) {
          zone2Writes.push({ addr: 0x0100 + slot * 0x20, data: Array.from(zone2), name: `zone2_${slot}` });
        }
      }

      const sleepVal = clamp(Math.round((Number(cfg.sleepSeconds) || 60) / 10), 1, 255);
      writes.push({ addr: 0x00a9, data: pairByte(clamp(Number(cfg.debounceMs) ?? 8, 0, 30)), name: "debounceMs" });
      writes.push({ addr: 0x00ab, data: pairByte(cfg.motionSync ? 1 : 0), name: "motionSync" });
      writes.push({ addr: 0x00ad, data: pairByte(sleepVal), name: "sleepSeconds" });
      writes.push({ addr: 0x00af, data: pairByte(cfg.angleSnap ? 1 : 0), name: "angleSnap" });
      writes.push({ addr: 0x00b1, data: pairByte(cfg.rippleControl ? 1 : 0), name: "rippleControl" });
      writes.push({ addr: 0x00b3, data: pairByte(cfg.ledOffMoving ? 1 : 0), name: "ledOffMoving" });
      if (cfg.deepSleepVal != null) {
        writes.push({ addr: 0x00b7, data: pairByte(clamp(Number(cfg.deepSleepVal), 0, 255)), name: "deepSleep" });
      }
      writes.push({ addr: 0x00b9, data: pairByte(modeCode), name: "sensorMode" });

      let packets = 0;
      const writtenRegions = [];
      for (const w of writes) {
        const unchanged =
          diffOnly &&
          this._lastEeprom &&
          w.data.every((byte, idx) => this._lastEeprom[w.addr + idx] === byte);
        if (unchanged) continue;

        packets += await this.writeEepromRange(w.addr, w.data);
        writtenRegions.push(w.name);
        if (this._lastEeprom) {
          for (let i = 0; i < w.data.length; i++) {
            if (w.addr + i < this._lastEeprom.length) this._lastEeprom[w.addr + i] = w.data[i];
          }
        }
      }

      for (const z of zone2Writes) {
        packets += await this.writeEepromRange(z.addr, z.data);
        writtenRegions.push(z.name);
      }

      return {
        ok: true,
        mode: "hardware",
        driver: this.id,
        packet_count: packets,
        written_regions: writtenRegions,
      };
    }

    async readMacro(macroIndex = 0) {
      const idx = clamp(Number(macroIndex) || 0, 0, 7);
      const base = 0x0300 + idx * 0x180;
      const hdr = await this.readEepromRange(base, 32);
      const nameLen = clamp(hdr[0] === 0xff ? 0 : hdr[0], 0, 28);
      let name = "";
      for (let i = 0; i < nameLen; i++) {
        const c = hdr[1 + i];
        if (c >= 0x20 && c <= 0x7e) name += String.fromCharCode(c);
      }
      const stepCount = hdr[0x1f] === 0xff ? 0 : clamp(hdr[0x1f], 0, 64);
      const steps = [];
      if (stepCount > 0) {
        const raw = await this.readEepromRange(base + 0x20, stepCount * 5);
        for (let i = 0; i < stepCount; i++) {
          const off = i * 5;
          const b0 = raw[off];
          const code = raw[off + 1];
          const delayMs = ((raw[off + 3] || 0) << 8) | (raw[off + 4] || 0);
          const cat = b0 & 0x0f;
          steps.push({
            kind: cat === 4 ? "mouse" : cat === 5 ? "delay" : "key",
            action: b0 & 0x80 ? "down" : "up",
            code,
            delayMs,
          });
        }
      }
      return { macroIndex: idx, name: name || `Macro ${idx + 1}`, steps };
    }

    async writeMacro(macroIndex = 0, { name = "Macro", steps = [] } = {}) {
      const idx = clamp(Number(macroIndex) || 0, 0, 7);
      const base = 0x0300 + idx * 0x180;
      const cleanSteps = (steps || []).slice(0, 64);

      const hdr = new Uint8Array(32).fill(0xff);
      const ascii = String(name || `Macro ${idx + 1}`).slice(0, 28);
      hdr[0] = ascii.length;
      for (let i = 0; i < ascii.length; i++) hdr[1 + i] = ascii.charCodeAt(i) & 0x7f;
      hdr[0x1f] = cleanSteps.length;

      const body = new Uint8Array(cleanSteps.length * 5 + 1);
      for (let i = 0; i < cleanSteps.length; i++) {
        const s = cleanSteps[i];
        const cat = s.kind === "mouse" ? 4 : s.kind === "delay" ? 5 : 0;
        const ev = s.action === "up" ? 0x40 : 0x80;
        const delay = clamp(Number(s.delayMs) || 10, 0, 65535);
        const off = i * 5;
        body[off] = ev | cat;
        body[off + 1] = (Number(s.code) || 0) & 0xff;
        body[off + 2] = 0x00;
        body[off + 3] = (delay >> 8) & 0xff;
        body[off + 4] = delay & 0xff;
      }
      body[body.length - 1] = compxChecksum([cleanSteps.length, ...body.slice(0, body.length - 1)]);

      let packets = 0;
      packets += await this.writeEepromRange(base, hdr);
      packets += await this.writeEepromRange(base + 0x20, body);
      return { ok: true, macroIndex: idx, stepCount: cleanSteps.length, packet_count: packets };
    }

    async factoryReset() {
      this._lastEeprom = null;
      await this._sendCommand(0x09, 0, 0, []);
      return { ok: true, mode: "hardware", driver: this.id };
    }
  }

  driverPluginManager.register(CompxMouseDriver);

  const exported = {
    CompxMouseDriver,
    COMPX_REPORT_ID,
    COMPX_RESPONSE_ID,
    COMPX_PAYLOAD_LEN,
    POLLING_TO_CODE,
    CODE_TO_POLLING,
    DPI_3311,
    MOUSE_BUTTON_ACTIONS,
    MEDIA_USAGES,
    compxChecksum,
    pairByte,
    verifyPair,
    buildCompxPacket,
    encodeDpiAxis,
    encodeDpiStage,
    decodeDpiStage,
    detectSensorCodec,
    encodeDpiValue,
    decodeDpiValue,
    normalizeButtonBinding,
    encodeButtonBinding,
    decodeButtonSlot,
    decodeZone2Binding,
    rgbToHex,
    hexToRgb,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  } else {
    root.KbdPlatform = root.KbdPlatform || {};
    root.KbdPlatform.MouseDrivers = root.KbdPlatform.MouseDrivers || {};
    root.KbdPlatform.MouseDrivers.CompxMouseDriver = CompxMouseDriver;
    root.KbdPlatform.MouseDrivers.CompxHelpers = exported;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
