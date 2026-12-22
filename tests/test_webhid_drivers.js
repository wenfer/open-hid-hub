"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const Keycodes = require("../open_hid_hub/static/core/keycodes.js");
const ViaLayout = require("../open_hid_hub/static/core/via_layout.js");
const {
  SonixHfdDriver,
  build24gPacket,
  buildLightingPayload16,
  parseBatteryResponse,
} = require("../open_hid_hub/static/drivers/sonix_hfd.js");
const { ViaQmkDriver, rgbToHsByte } = require("../open_hid_hub/static/drivers/via_qmk.js");
const { selectBestDevice } = require("../open_hid_hub/static/core/driver_registry.js");
const {
  CompxMouseDriver,
  buildCompxPacket,
  encodeDpiValue,
  decodeDpiValue,
  encodeDpiStage,
  decodeDpiStage,
} = require("../open_hid_hub/static/drivers/mouse_compx.js");
const { selectBestMouseDevice, normalizeMouseConfig } = require("../open_hid_hub/static/core/mouse_registry.js");
const { EventBus, ProfileStore, SingleFlightDebouncer } = require("../open_hid_hub/static/core/runtime_utils.js");
const { BaseKeyboardDriver, BaseMouseDriver } = require("../open_hid_hub/static/core/hid_driver_base.js");
const { driverPluginManager } = require("../open_hid_hub/static/core/plugin_manager.js");
const { sensorCodecs } = require("../open_hid_hub/static/core/sensor_codecs.js");

function makeMockDevice({ vendorId = 0x05ac, productId = 0x024f, productName = "Test", collections = [] }) {
  const listeners = new Map();
  const sentFeature = [];
  const sentOutput = [];
  const dev = {
    vendorId,
    productId,
    productName,
    opened: false,
    collections,
    sentFeature,
    sentOutput,
    async open() {
      this.opened = true;
    },
    async close() {
      this.opened = false;
    },
    addEventListener(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
    },
    removeEventListener(name, fn) {
      listeners.get(name)?.delete(fn);
    },
    emitInput(bytes) {
      const evt = { reportId: 0, data: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) };
      for (const fn of listeners.get("inputreport") || []) fn(evt);
    },
    async sendFeatureReport(_id, data) {
      sentFeature.push(new Uint8Array(data));
    },
    async receiveFeatureReport() {
      return new DataView(new Uint8Array(64).buffer);
    },
    async sendReport(_id, data) {
      const pkt = new Uint8Array(data);
      sentOutput.push(pkt);
      // Auto-ACK for Sonix 2.4G / battery / VIA
      queueMicrotask(() => {
        if (pkt[0] === 0x20 && pkt[1] === 0x01) {
          this.emitInput(new Uint8Array([0x20, 0x01, 0x00, 75]));
        } else if (vendorId === 0x05ac && productId === 0x024f) {
          this.emitInput(new Uint8Array([pkt[0], pkt[1], pkt[2]]));
        } else {
          // VIA echo
          const resp = new Uint8Array(32);
          resp.set(pkt.slice(0, 4), 0);
          if (pkt[0] === 0x01) {
            resp[1] = 0x00;
            resp[2] = 0x0c; // VIA v12
          } else if (pkt[0] === 0x11) {
            resp[1] = 4; // 4 layers
          }
          this.emitInput(resp);
        }
      });
    },
  };
  return dev;
}

async function runTests() {
  // 1. Keycodes & QMK mapping
  assert.deepEqual(Keycodes.parseKeyTarget("CTRL+C"), { kind: "combo", mod_mask: 0x01, code: 0x06 });
  assert.equal(Keycodes.targetToQmkCode("CTRL+C"), 0x0106);
  assert.equal(Keycodes.qmkCodeToLabel(0x0106), "C+C");
  assert.equal(Keycodes.qmkCodeToLabel(0x5221), "MO(1)");

  // 2. VIA/KLE JSON parser
  const viaSample = {
    name: "Sample65",
    matrix: { rows: 5, cols: 15 },
    layouts: {
      keymap: [
        ["0,0", { w: 2 }, "0,1"],
        [{ x: 0.5 }, "1,0"],
      ],
    },
  };
  const parsedVia = ViaLayout.parseViaJson(viaSample);
  assert.equal(parsedVia.keys.length, 3);
  assert.equal(parsedVia.keys[1].row, 0);
  assert.equal(parsedVia.keys[1].col, 1);
  assert.ok(parsedVia.keys[1].rect.width > parsedVia.keys[0].rect.width);

  // 3. Sonix 2.4G packet checksum & lighting payload offsets
  const batPkt = build24gPacket(0x20, 0x01, 0x00, []);
  assert.equal(batPkt.length, 32);
  assert.equal(batPkt[31], 0x21);
  const lgPl = buildLightingPayload16({ modeId: 11, brightness: 5, speed: 3, direction: 1, colorRgb: [0x12, 0x34, 0x56], rainbow: true });
  assert.deepEqual(Array.from(lgPl.slice(0, 4)), [11, 0x12, 0x34, 0x56]);
  assert.deepEqual(Array.from(lgPl.slice(8, 12)), [1, 5, 3, 1]);
  assert.deepEqual(Array.from(lgPl.slice(14, 16)), [0xaa, 0x55]);
  assert.deepEqual(parseBatteryResponse(new Uint8Array([0x20, 0x01, 0x00, 70])), {
    level: 70,
    charging: false,
    raw_hex: "20010046",
  });

  // 4. SonixHfdDriver wired + 2.4G runtime
  const betopProfile = JSON.parse(
    fs.readFileSync(path.join(__dirname, "../open_hid_hub/static/devices/sonix-hfd-84.json"), "utf8")
  );
  const dev24g = makeMockDevice({
    productName: "2.4G Dongle",
    collections: [
      {
        usagePage: 0xff60,
        usage: 0x61,
        inputReports: [{ items: [{ reportSize: 8, reportCount: 32 }] }],
        outputReports: [{ items: [{ reportSize: 8, reportCount: 32 }] }],
      },
    ],
  });
  assert.equal(SonixHfdDriver.matches(dev24g, { driver: "sonix_hfd" }), true);
  const sonix24g = new SonixHfdDriver(dev24g, betopProfile);
  await sonix24g.open();
  const bat = await sonix24g.getBattery();
  assert.equal(bat.available, true);
  assert.equal(bat.level, 75);
  const lgRes = await sonix24g.setLighting({ enabled: true, mode: 1, brightness: 4, speed: 2, color: [10, 20, 30] });
  assert.equal(lgRes.ok, true);
  assert.equal(lgRes.protocol, "webhid-2.4g");
  assert.equal(dev24g.sentOutput[1][0], 0x05);
  await sonix24g.close();

  const devUsb = makeMockDevice({
    productName: "SONiX USB DEVICE",
    collections: [{ usagePage: 0xff13, usage: 0x01, featureReports: [{ items: [{ reportSize: 8, reportCount: 64 }] }] }],
  });
  const sonixUsb = new SonixHfdDriver(devUsb, betopProfile);
  sonixUsb.delayMs = 0;
  await sonixUsb.open();
  const usbRes = await sonixUsb.setLighting({ enabled: true, mode: 11, brightness: 5, speed: 3, color: [255, 128, 0] });
  assert.equal(usbRes.protocol, "webhid-usb");
  assert.equal(devUsb.sentFeature.length, 5);
  await sonixUsb.close();

  // 5. ViaQmkDriver wired keyboard
  const viaDev = makeMockDevice({
    vendorId: 0x3434,
    productId: 0x0361,
    productName: "Keychron V1",
    collections: [{ usagePage: 0xff60, usage: 0x61, inputReports: [{ items: [{ reportSize: 8, reportCount: 32 }] }], outputReports: [{ items: [{ reportSize: 8, reportCount: 32 }] }] }],
  });
  assert.equal(ViaQmkDriver.matches(viaDev, null), true);
  const viaDrv = new ViaQmkDriver(viaDev, parsedVia);
  await viaDrv.open();
  assert.equal(viaDrv.protocolVersion, 12);
  assert.equal(viaDrv.layerCount, 4);
  const kmRes = await viaDrv.setKeymap({ 1: "ESC" }, "0");
  assert.equal(kmRes.protocol, "via-qmk");
  assert.deepEqual(Array.from(viaDev.sentOutput[2].slice(0, 6)), [0x05, 0, 0, 0, 0x00, 0x29]);
  assert.deepEqual(rgbToHsByte([255, 0, 0]), [0, 255]);
  await viaDrv.close();

  // 6. Device selection prefers 32B 0xFF60 over 64B 0xFF60
  const dev64 = makeMockDevice({
    productName: "2.4G Dongle",
    collections: [{ usagePage: 0xff60, usage: 0x61, outputReports: [{ items: [{ reportSize: 8, reportCount: 64 }] }] }],
  });
  const best = selectBestDevice([dev64, dev24g], [{ vid: "0x05AC", pid: "0x024F", driver: "sonix_hfd" }]);
  assert.equal(best.device, dev24g);

  // 7. CompxMouseDriver: framing, live ATK A9 EEPROM decode, PAW3395 X/Y DPI, macro & battery voltage
  const compxPkt = buildCompxPacket(0x04, 0, 0, []);
  assert.equal(compxPkt.length, 16);
  const sum = 0x08 + Array.from(compxPkt).reduce((a, b) => a + b, 0);
  assert.equal(sum & 0xff, 0x55);

  const readPkt = buildCompxPacket(0x08, 0x00, 0x0c, [], 8);
  assert.equal(readPkt[4], 8);
  assert.equal(readPkt[5], 0);
  assert.equal((0x08 + Array.from(readPkt).reduce((a, b) => a + b, 0)) & 0xff, 0x55);

  assert.deepEqual(encodeDpiValue(800), [15, 0]);
  assert.equal(decodeDpiValue(15, 0), 800);

  // PAW3395 independent X/Y DPI roundtrip (including >26000)
  const xyStage = encodeDpiStage(800, 1200, "paw3395");
  assert.deepEqual(decodeDpiStage(xyStage, "paw3395"), { x: 800, y: 1200, valid: true });
  const highStage = encodeDpiStage(26000, 30000, "paw3395");
  assert.deepEqual(decodeDpiStage(highStage, "paw3395"), { x: 26000, y: 30000, valid: true });

  // Live 192-byte EEPROM captured from ATK A9 (373b:10c9)
  const LIVE_ATK_A9_EEPROM = Uint8Array.from([
    0x02, 0x53, 0x04, 0x51, 0x03, 0x52, 0x00, 0x55, 0x00, 0x55, 0x01, 0x54, 0x09, 0x09, 0x00, 0x43,
    0x12, 0x12, 0x00, 0x31, 0x41, 0x41, 0x00, 0xd3, 0x4b, 0x4b, 0x00, 0xbf, 0x4b, 0x4b, 0x00, 0xbf,
    0x4b, 0x4b, 0x00, 0xbf, 0x4b, 0x4b, 0x00, 0xbf, 0x4b, 0x4b, 0x00, 0xbf, 0xff, 0x00, 0x00, 0x56,
    0x00, 0xff, 0x00, 0x56, 0x00, 0x00, 0xff, 0x56, 0xff, 0x00, 0xff, 0x57, 0xff, 0x00, 0xff, 0x57,
    0xff, 0x00, 0xff, 0x57, 0xff, 0x00, 0xff, 0x57, 0xff, 0x00, 0xff, 0x57, 0x01, 0x54, 0x80, 0xd5,
    0x03, 0x52, 0x00, 0x55, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    0x01, 0x01, 0x00, 0x53, 0x01, 0x02, 0x00, 0x52, 0x01, 0x04, 0x00, 0x50, 0x0b, 0x01, 0x00, 0x49,
    0x06, 0x00, 0xfe, 0x51, 0x02, 0x01, 0x00, 0x52, 0x00, 0x00, 0x00, 0x55, 0x00, 0x00, 0x00, 0x55,
    0x00, 0x00, 0x00, 0x55, 0x00, 0x00, 0x00, 0x55, 0x00, 0x00, 0x00, 0x55, 0x00, 0x00, 0x00, 0x55,
    0x00, 0x00, 0x00, 0x55, 0x00, 0x00, 0x00, 0x55, 0x00, 0x00, 0x00, 0x55, 0x00, 0x00, 0x00, 0x55,
    0x00, 0x00, 0x00, 0x00, 0x08, 0x09, 0x44, 0x00, 0x55, 0x08, 0x4d, 0x01, 0x54, 0x03, 0x52, 0x00,
    0x55, 0x00, 0x55, 0x00, 0x55, 0x00, 0x55, 0x06, 0x4f, 0x00, 0x55, 0xff, 0xff, 0xff, 0xff, 0xff,
  ]);
  const LIVE_MACRO_0 = new Uint8Array(64).fill(0xff);
  LIVE_MACRO_0[0] = 0x08;
  LIVE_MACRO_0.set([0x02, 0x02, 0x02, 0x02, 0x02, 0x02, 0x02, 0x02], 1);
  LIVE_MACRO_0[0x1f] = 0x02;
  LIVE_MACRO_0.set([0x84, 0x01, 0x00, 0x00, 0x14, 0x44, 0x01, 0x00, 0x00, 0x14, 0x61], 0x20);

  const mouseVendorDev = {
    vendorId: 0x373b,
    productId: 0x10c9,
    productName: "Compx NK mouse NANO dongle",
    opened: false,
    collections: [{ usagePage: 0xff02, usage: 0x02, outputReports: [{ reportId: 0x08 }], inputReports: [{ reportId: 0x08 }] }],
    _listeners: new Set(),
    sent: [],
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    addEventListener(n, fn) { if (n === "inputreport") this._listeners.add(fn); },
    removeEventListener(n, fn) { if (n === "inputreport") this._listeners.delete(fn); },
    async sendReport(id, data) {
      const pkt = new Uint8Array(data);
      this.sent.push({ id, pkt });
      queueMicrotask(() => {
        const resp = new Uint8Array(16);
        resp[0] = pkt[0];
        resp[2] = pkt[2];
        resp[3] = pkt[3];
        if (pkt[0] === 0x01) {
          resp[4] = 0x07;
          resp[5] = 0x02;
          resp[6] = 0x43;
        } else if (pkt[0] === 0x03) {
          resp[4] = 0x01;
          resp[5] = 0x01;
        } else if (pkt[0] === 0x04) {
          resp[4] = 0x02;
          resp[5] = 0x5f; // 95%
          resp[6] = 0x00;
          resp[7] = 0x0f;
          resp[8] = 0xf3; // 4083 mV
        } else if (pkt[0] === 0x12) {
          resp[4] = 0x02;
          resp[5] = 0x01;
          resp[6] = 0x27;
        } else if (pkt[0] === 0x08) {
          const addr = (pkt[2] << 8) | pkt[3];
          const len = pkt[4];
          resp[4] = len;
          for (let i = 0; i < len; i++) {
            const a = addr + i;
            if (a < LIVE_ATK_A9_EEPROM.length) resp[5 + i] = LIVE_ATK_A9_EEPROM[a];
            else if (a >= 0x0300 && a < 0x0300 + LIVE_MACRO_0.length) resp[5 + i] = LIVE_MACRO_0[a - 0x0300];
          }
        }
        const evt = { reportId: id, data: new DataView(resp.buffer) };
        for (const fn of this._listeners) fn(evt);
      });
    },
  };
  const mouseStdDev = { vendorId: 0x373b, productId: 0x10c9, collections: [{ usagePage: 0x01, usage: 0x02 }] };
  assert.equal(selectBestMouseDevice([mouseStdDev, mouseVendorDev]), mouseVendorDev);
  assert.equal(CompxMouseDriver.matches(mouseVendorDev), true);

  const mDrv = new CompxMouseDriver(mouseVendorDev);
  await mDrv.open();
  const devInfo = await mDrv.getDeviceInfo();
  assert.equal(devInfo.online, true);
  assert.equal(devInfo.fwMain, "v02.43");
  assert.equal(devInfo.fwSub, "v01.27");

  const mBat = await mDrv.getBattery();
  assert.equal(mBat.available, true);
  assert.equal(mBat.level, 95);
  assert.equal(mBat.voltageMv, 4083);
  assert.equal(mBat.voltageV, "4.08");

  const liveCfg = await mDrv.readConfig("auto");
  assert.equal(liveCfg.pollingRate, 500);
  assert.equal(liveCfg.dpiCount, 4);
  assert.equal(liveCfg.activeDpiIndex, 3);
  assert.equal(liveCfg.lodMm, 1);
  assert.equal(liveCfg.detectedCodec, "paw3311");
  assert.deepEqual(liveCfg.dpiStages.slice(0, 4).map((s) => s.x), [400, 800, 2800, 3200]);
  assert.deepEqual(liveCfg.dpiStages.slice(0, 4).map((s) => s.color), ["#ff0000", "#00ff00", "#0000ff", "#ff00ff"]);
  assert.equal(liveCfg.debounceMs, 8);
  assert.equal(liveCfg.motionSync, true);
  assert.equal(liveCfg.sleepSeconds, 30);
  assert.equal(liveCfg.angleSnap, false);
  assert.equal(liveCfg.rippleControl, false);
  assert.deepEqual(liveCfg.buttons[3], { type: "raw", bytes: [0x0b, 0x01, 0x00] });
  assert.deepEqual(liveCfg.buttons[4], { type: "macro", macroIndex: 0, repeatMode: 0xfe });

  const macro0 = await mDrv.readMacro(0);
  assert.equal(macro0.steps.length, 2);
  assert.deepEqual(macro0.steps[0], { kind: "mouse", action: "down", code: 1, delayMs: 20 });
  assert.deepEqual(macro0.steps[1], { kind: "mouse", action: "up", code: 1, delayMs: 20 });

  // Diff-only write when changing only pollingRate should write 1 region
  const diffRes = await mDrv.applyConfig({ ...liveCfg, pollingRate: 1000 }, { diffOnly: true });
  assert.equal(diffRes.ok, true);
  assert.deepEqual(diffRes.written_regions, ["pollingRate"]);

  // Guardrail: removing all Left Click bindings throws
  await assert.rejects(
    () => mDrv.applyConfig({ ...liveCfg, buttons: { ...liveCfg.buttons, 0: { type: "preset", key: "DISABLE" } } }),
    /左键/
  );

  // Legacy config normalization
  const upgraded = normalizeMouseConfig({ dpiStages: [400, 800], sleepMinutes: 5, buttons: { 0: "LEFT" } });
  assert.equal(upgraded.dpiStages[1].x, 800);
  assert.equal(upgraded.sleepSeconds, 300);
  assert.deepEqual(upgraded.buttons[0], { type: "preset", key: "LEFT" });

  await mDrv.close();

  // 8. Plugin Architecture & OCP Extensibility (EventBus, ProfileStore, SingleFlightDebouncer, custom drivers & sensor codec)
  const bus = new EventBus();
  const seen = [];
  const unsub = bus.on("ping", (v) => seen.push(v));
  bus.emit("ping", 42);
  unsub();
  bus.emit("ping", 99);
  assert.deepEqual(seen, [42]);

  const store = new ProfileStore({ namespace: "test_ns", defaultFactory: () => ({ a: 1 }) });
  assert.equal(store.deviceKey({ vendorId: 0x373b, productId: 0x10c9 }, 2), "test_ns_373b_10c9_slot_2");

  let debRuns = 0;
  const debouncer = new SingleFlightDebouncer(async () => {
    debRuns += 1;
  }, { delayMs: 10 });
  debouncer.schedule();
  debouncer.schedule();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(debRuns, 1);

  class MockCustomKbdDriver extends BaseKeyboardDriver {
    static id = "mock_custom_kbd";
    static priority = 120;
    static filters = [{ vendorId: 0x1234, productId: 0x5678 }];
    static matches(d) { return d.vendorId === 0x1234 && d.productId === 0x5678; }
  }
  class MockCustomMouseDriver extends BaseMouseDriver {
    static id = "mock_custom_mouse";
    static priority = 120;
    static filters = [{ vendorId: 0xabcd, usagePage: 0xff99 }];
    static matches(d) { return d.vendorId === 0xabcd; }
  }
  const Mock42kCodec = {
    id: "mock_42k",
    label: "Mock 42K",
    minDpi: 50,
    maxDpi: 42000,
    step: 50,
    encodeStage(x, y) { return [x & 0xff, (x >> 8) & 0xff, y & 0xff, 0x55]; },
    decodeStage(b) { return { x: b[0] | (b[1] << 8), y: b[2], valid: true }; },
    matchScore() { return 0; },
  };

  driverPluginManager.register(MockCustomKbdDriver);
  driverPluginManager.register(MockCustomMouseDriver);
  sensorCodecs.register(Mock42kCodec);
  try {
    const customKbdDev = makeMockDevice({ vendorId: 0x1234, productId: 0x5678, productName: "Custom Kbd" });
    const kbdMatch = selectBestDevice([customKbdDev], []);
    assert.equal(kbdMatch.DriverClass, MockCustomKbdDriver);

    const customMouseDev = makeMockDevice({ vendorId: 0xabcd, productId: 0x0001, productName: "Custom Mouse" });
    assert.equal(selectBestMouseDevice([customMouseDev], []), customMouseDev);
    assert.ok(driverPluginManager.getWebHidFilters("mouse").some((f) => f.vendorId === 0xabcd));

    const encoded42k = encodeDpiStage(32000, 100, "mock_42k");
    assert.deepEqual(decodeDpiStage(encoded42k, "mock_42k"), { x: 32000, y: 100, valid: true });
  } finally {
    driverPluginManager.unregister("mock_custom_kbd");
    driverPluginManager.unregister("mock_custom_mouse");
    sensorCodecs.unregister("mock_42k");
  }

  // 9. Active Protocol Auto-Probe / Blind-Plug Detection
  const unlistedViaDev = makeMockDevice({
    vendorId: 0x3434,
    productId: 0x9999,
    productName: "Unlisted VIA Board",
    collections: [{ usagePage: 0xff60, usage: 0x61, inputReports: [{ items: [{ reportSize: 8, reportCount: 32 }] }], outputReports: [{ items: [{ reportSize: 8, reportCount: 32 }] }] }],
  });
  const viaProbeRes = await driverPluginManager.probeBestMatch("keyboard", [unlistedViaDev], []);
  assert.equal(viaProbeRes.DriverClass.id, "via_qmk");
  assert.equal(unlistedViaDev.opened, false);

  // Unlisted Sonix 2.4G dongle shares 0xFF60/0x61 (32B), ignores VIA 0x01, answers Sonix 0x20 0x01
  const unlistedSonix24g = {
    vendorId: 0x1111,
    productId: 0x2222,
    productName: "Unlisted 2.4G Keyboard",
    opened: false,
    collections: [{ usagePage: 0xff60, usage: 0x61, inputReports: [{ items: [{ reportSize: 8, reportCount: 32 }] }], outputReports: [{ items: [{ reportSize: 8, reportCount: 32 }] }] }],
    _listeners: new Set(),
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    addEventListener(n, fn) { if (n === "inputreport") this._listeners.add(fn); },
    removeEventListener(n, fn) { if (n === "inputreport") this._listeners.delete(fn); },
    async sendReport(_id, data) {
      const pkt = new Uint8Array(data);
      if (pkt[0] === 0x20 && pkt[1] === 0x01) {
        queueMicrotask(() => {
          const evt = { reportId: 0, data: new DataView(new Uint8Array([0x20, 0x01, 0x00, 80]).buffer) };
          for (const fn of this._listeners) fn(evt);
        });
      }
    },
  };
  const sonix24gProbe = await driverPluginManager.probeBestMatch("keyboard", [unlistedSonix24g], []);
  assert.equal(sonix24gProbe.DriverClass.id, "sonix_hfd");
  assert.equal(unlistedSonix24g.opened, false);

  const unlistedSonixUsb = makeMockDevice({
    vendorId: 0x1111,
    productId: 0x2223,
    productName: "Unlisted Sonix Wired",
    collections: [{ usagePage: 0xff13, usage: 0x01, featureReports: [{ items: [{ reportSize: 8, reportCount: 64 }] }] }],
  });
  const sonixUsbProbe = await driverPluginManager.probeBestMatch("keyboard", [unlistedSonixUsb], []);
  assert.equal(sonixUsbProbe.DriverClass.id, "sonix_hfd");

  // Unlisted Compx mouse & unknown proprietary mouse fallback
  const unlistedCompxMouse = {
    vendorId: 0x9999,
    productId: 0x0001,
    productName: "Unlisted OEM Gaming Mouse",
    opened: false,
    collections: [{ usagePage: 0xff02, usage: 0x02, outputReports: [{ reportId: 0x08 }], inputReports: [{ reportId: 0x08 }] }],
    _listeners: new Set(),
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    addEventListener(n, fn) { if (n === "inputreport") this._listeners.add(fn); },
    removeEventListener(n, fn) { if (n === "inputreport") this._listeners.delete(fn); },
    async sendReport(id, data) {
      const pkt = new Uint8Array(data);
      if (pkt[0] === 0x03) {
        queueMicrotask(() => {
          const resp = new Uint8Array(16);
          resp[0] = 0x03;
          resp[4] = 0x01;
          resp[5] = 0x01;
          for (const fn of this._listeners) fn({ reportId: id, data: new DataView(resp.buffer) });
        });
      }
    },
  };
  const compxProbe = await driverPluginManager.probeBestMatch("mouse", [unlistedCompxMouse], []);
  assert.equal(compxProbe.DriverClass.id, "compx_mouse");
  assert.equal(unlistedCompxMouse.opened, false);

  const unknownMouse = makeMockDevice({
    vendorId: 0x046d,
    productId: 0xc547,
    productName: "Proprietary Mouse",
    collections: [{ usagePage: 0xff00, usage: 0x01 }],
  });
  const genericMouseProbe = await driverPluginManager.probeBestMatch("mouse", [unknownMouse], []);
  assert.equal(genericMouseProbe.DriverClass.id, "generic_mouse");

  console.log("All WebHID driver & parser tests passed (9 suites)!");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
