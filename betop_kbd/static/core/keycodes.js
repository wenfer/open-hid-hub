(function (root) {
  "use strict";

  const HID_KEYCODES = {
    NONE: 0x00,
    A: 0x04, B: 0x05, C: 0x06, D: 0x07, E: 0x08, F: 0x09,
    G: 0x0a, H: 0x0b, I: 0x0c, J: 0x0d, K: 0x0e, L: 0x0f,
    M: 0x10, N: 0x11, O: 0x12, P: 0x13, Q: 0x14, R: 0x15,
    S: 0x16, T: 0x17, U: 0x18, V: 0x19, W: 0x1a, X: 0x1b,
    Y: 0x1c, Z: 0x1d,
    1: 0x1e, 2: 0x1f, 3: 0x20, 4: 0x21, 5: 0x22,
    6: 0x23, 7: 0x24, 8: 0x25, 9: 0x26, 0: 0x27,
    ENTER: 0x28, ESC: 0x29, BACKSPACE: 0x2a, TAB: 0x2b, SPACE: 0x2c,
    MINUS: 0x2d, EQUAL: 0x2e, LBRACKET: 0x2f, RBRACKET: 0x30,
    BACKSLASH: 0x31, SEMICOLON: 0x33, QUOTE: 0x34, GRAVE: 0x35,
    COMMA: 0x36, DOT: 0x37, SLASH: 0x38, CAPSLOCK: 0x39,
    F1: 0x3a, F2: 0x3b, F3: 0x3c, F4: 0x3d, F5: 0x3e, F6: 0x3f,
    F7: 0x40, F8: 0x41, F9: 0x42, F10: 0x43, F11: 0x44, F12: 0x45,
    PRINTSCREEN: 0x46, SCROLLLOCK: 0x47, PAUSE: 0x48,
    INSERT: 0x49, HOME: 0x4a, PAGEUP: 0x4b,
    DELETE: 0x4c, END: 0x4d, PAGEDOWN: 0x4e,
    RIGHT: 0x4f, LEFT: 0x50, DOWN: 0x51, UP: 0x52,
    NUMLOCK: 0x53,
    CTRL_L: 0xe0, LCTRL: 0xe0,
    SHIFT_L: 0xe1, LSHIFT: 0xe1,
    ALT_L: 0xe2, LALT: 0xe2,
    WIN_L: 0xe3, LGUI: 0xe3, META_L: 0xe3,
    CTRL_R: 0xe4, RCTRL: 0xe4,
    SHIFT_R: 0xe5, RSHIFT: 0xe5,
    ALT_R: 0xe6, RALT: 0xe6,
    WIN_R: 0xe7, RGUI: 0xe7,
    FN: 0xaf,
  };

  const MODIFIER_MASKS = {
    CTRL: 0x01, LCTRL: 0x01,
    SHIFT: 0x02, LSHIFT: 0x02,
    ALT: 0x04, LALT: 0x04,
    WIN: 0x08, LGUI: 0x08, META: 0x08,
    RCTRL: 0x10, RSHIFT: 0x20, RALT: 0x40, RGUI: 0x80,
  };

  const CONSUMER_CODES = {
    MEDIA_PLAY_PAUSE: 0x00cd,
    MEDIA_STOP: 0x00b7,
    MEDIA_PREV: 0x00b6,
    MEDIA_NEXT: 0x00b5,
    VOL_UP: 0x00e9,
    VOL_DOWN: 0x00ea,
    VOL_MUTE: 0x00e2,
    CALC: 0x0192,
    MAIL: 0x018a,
    HOME_PAGE: 0x0223,
    BROWSER_BACK: 0x0224,
    BROWSER_FWD: 0x0225,
    BROWSER_STOP: 0x0226,
    BROWSER_REFRESH: 0x0227,
    BROWSER_BOOKMARKS: 0x022a,
    BROWSER_SEARCH: 0x0221,
  };

  const MOUSE_ACTIONS = {
    MOUSE_LEFT: 0x01,
    MOUSE_RIGHT: 0x02,
    MOUSE_MIDDLE: 0x04,
    MOUSE_BACK: 0x08,
    MOUSE_FORWARD: 0x10,
    MOUSE_WHEEL_UP: 0x20,
    MOUSE_WHEEL_DOWN: 0x21,
  };

  // QMK / VIA special keycodes
  const QMK_SPECIAL = {
    KC_NO: 0x0000,
    KC_TRNS: 0x0001,
    MO_1: 0x5221,
    MO_2: 0x5222,
    MO_3: 0x5223,
    RGB_TOG: 0x7820,
    RGB_MOD: 0x7821,
    RGB_VAI: 0x7824,
    RGB_VAD: 0x7825,
  };

  const REVERSE_HID = {};
  for (const [k, v] of Object.entries(HID_KEYCODES)) {
    if (!(v in REVERSE_HID) || k.length <= REVERSE_HID[v].length) {
      REVERSE_HID[v] = k;
    }
  }
  REVERSE_HID[0x29] = "Esc";
  REVERSE_HID[0x28] = "Enter";
  REVERSE_HID[0x2a] = "Back";
  REVERSE_HID[0x2c] = "Space";
  REVERSE_HID[0x39] = "Caps";
  REVERSE_HID[0xe0] = "Ctrl";
  REVERSE_HID[0xe1] = "Shift";
  REVERSE_HID[0xe2] = "Alt";
  REVERSE_HID[0xe3] = "Win";

  function parseKeyTarget(spec) {
    const raw = String(spec || "").trim();
    const upper = raw.toUpperCase();
    if (upper === "DEFAULT") return { kind: "default" };
    if (upper === "DISABLE" || upper === "NONE" || upper === "KC_NO") return { kind: "disable" };
    if (upper === "TRNS" || upper === "KC_TRNS") return { kind: "trns" };
    if (upper.startsWith("MACRO:")) {
      const parts = upper.slice(6).split(":");
      return {
        kind: "macro",
        macro_id: parseInt(parts[0], 10) & 0xff,
        repeat_mode: parts[1] ? parseInt(parts[1], 10) & 0xff : 0,
        repeat_count: parts[2] ? parseInt(parts[2], 10) & 0xff : 1,
      };
    }
    if (upper in CONSUMER_CODES) return { kind: "consumer", code: CONSUMER_CODES[upper] };
    if (upper in MOUSE_ACTIONS) return { kind: "mouse", code: MOUSE_ACTIONS[upper] };
    if (upper.includes("+")) {
      const parts = upper.split("+").map((p) => p.trim()).filter(Boolean);
      let mask = 0;
      for (let i = 0; i < parts.length - 1; i++) {
        if (!(parts[i] in MODIFIER_MASKS)) {
          throw new Error(`未知修饰键 ${parts[i]} (${spec})`);
        }
        mask |= MODIFIER_MASKS[parts[i]];
      }
      const keyPart = parts[parts.length - 1];
      if (!(keyPart in HID_KEYCODES)) {
        throw new Error(`未知键值 ${keyPart} (${spec})`);
      }
      return { kind: "combo", mod_mask: mask, code: HID_KEYCODES[keyPart] };
    }
    if (upper in HID_KEYCODES) return { kind: "key", code: HID_KEYCODES[upper] };
    if (upper.startsWith("0X")) {
      const val = parseInt(upper, 16);
      if (!Number.isNaN(val)) return { kind: "raw", code: val };
    }
    if (upper in QMK_SPECIAL) return { kind: "raw", code: QMK_SPECIAL[upper] };
    throw new Error(`不支持的键值目标: ${spec}`);
  }

  function targetToQmkCode(spec) {
    const parsed = typeof spec === "string" ? parseKeyTarget(spec) : spec;
    if (parsed.kind === "disable") return 0x0000;
    if (parsed.kind === "trns" || parsed.kind === "default") return 0x0001;
    if (parsed.kind === "key") return parsed.code & 0xff;
    if (parsed.kind === "combo") return ((parsed.mod_mask & 0xff) << 8) | (parsed.code & 0xff);
    if (parsed.kind === "raw") return parsed.code & 0xffff;
    if (parsed.kind === "consumer") {
      // QMK consumer keycodes map basic media keys (0x00A5..0x00BD)
      const map = { 0x00e2: 0x00a8, 0x00e9: 0x00a9, 0x00ea: 0x00aa, 0x00b5: 0x00ab, 0x00b6: 0x00ac, 0x00b7: 0x00ad, 0x00cd: 0x00ae };
      return map[parsed.code] ?? 0x0001;
    }
    return 0x0001;
  }

  function qmkCodeToLabel(code) {
    const c = Number(code) & 0xffff;
    if (c === 0x0000) return "✕";
    if (c === 0x0001) return "▽";
    if (c <= 0xff) return REVERSE_HID[c] || `0x${c.toString(16)}`;
    if ((c & 0xff00) === 0x5200) return `MO(${c & 0x0f})`;
    const modBits = (c >> 8) & 0x1f;
    const base = c & 0xff;
    if (modBits && base in REVERSE_HID) {
      const mods = [];
      if (modBits & 0x01) mods.push("C");
      if (modBits & 0x02) mods.push("S");
      if (modBits & 0x04) mods.push("A");
      if (modBits & 0x08) mods.push("G");
      return `${mods.join("+")}+${REVERSE_HID[base]}`;
    }
    return `0x${c.toString(16).toUpperCase()}`;
  }

  const api = {
    HID_KEYCODES,
    MODIFIER_MASKS,
    CONSUMER_CODES,
    MOUSE_ACTIONS,
    QMK_SPECIAL,
    parseKeyTarget,
    targetToQmkCode,
    qmkCodeToLabel,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.KbdPlatform = root.KbdPlatform || {};
    root.KbdPlatform.Keycodes = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
