(function (root) {
  "use strict";

  // Complete 200-entry PAW3311 / PAW3395SE sensitivity table (50..10000 DPI, step 50).
  const DPI_3311 = [
    0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0e, 0x0f, 0x10, 0x11, 0x12,
    0x13, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1b, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x22, 0x23, 0x24, 0x25,
    0x26, 0x27, 0x29, 0x2a, 0x2b, 0x2c, 0x2d, 0x2f, 0x30, 0x31, 0x32, 0x33, 0x34, 0x36, 0x37, 0x38,
    0x39, 0x3a, 0x3b, 0x3d, 0x3e, 0x3f, 0x40, 0x41, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x4a, 0x4b,
    0x4c, 0x4d, 0x4e, 0x4f, 0x51, 0x52, 0x53, 0x54, 0x55, 0x57, 0x58, 0x59, 0x5a, 0x5b, 0x5c, 0x5e,
    0x5f, 0x60, 0x61, 0x62, 0x63, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6b, 0x6c, 0x6d, 0x6e, 0x6f, 0x70,
    0x72, 0x73, 0x74, 0x75, 0x76, 0x77, 0x79, 0x7a, 0x7b, 0x7c, 0x7d, 0x7f, 0x80, 0x81, 0x82, 0x83,
    0x84, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x8b, 0x8d, 0x8e, 0x8f, 0x90, 0x91, 0x93, 0x94, 0x95, 0x96,
    0x97, 0x98, 0x9a, 0x9b, 0x9c, 0x9d, 0x9e, 0x9f, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5, 0xa7, 0xa8, 0xa9,
    0xaa, 0xab, 0xac, 0xae, 0xaf, 0xb0, 0xb1, 0xb2, 0xb3, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xbb, 0xbc,
    0xbd, 0xbe, 0xbf, 0xc0, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcc, 0xcd, 0xcf,
    0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xdb, 0xdd, 0xde, 0xdf, 0xe0, 0xe1,
    0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xea, 0xeb,
  ];

  function clamp(n, lo, hi) {
    return Math.max(lo, Math.min(hi, n));
  }

  function compxChecksum(bytes) {
    let sum = 0;
    for (let i = 0; i < bytes.length; i++) sum = (sum + (bytes[i] & 0xff)) & 0xff;
    return (0x55 - sum) & 0xff;
  }

  const Paw3311Codec = {
    id: "paw3311",
    label: "PAW3311 / PAW3395SE",
    minDpi: 50,
    maxDpi: 26000,
    step: 50,
    encodeAxis(dpi) {
      const clamped = clamp(Number(dpi) || 800, 50, 26000);
      if (clamped <= 10000) {
        const snapped = Math.round(clamped / 50) * 50;
        const idx = clamp(Math.round(snapped / 50) - 1, 0, 199);
        return { code: DPI_3311[idx], mul: 0 };
      }
      if (clamped <= 20000) {
        const snapped = Math.round(clamped / 100) * 100;
        const idx = clamp(Math.round(snapped / 100) - 1, 0, 199);
        return { code: DPI_3311[idx], mul: 2 };
      }
      const snapped = Math.round(clamped / 200) * 200;
      const idx = clamp(Math.round(snapped / 200) - 1, 0, 199);
      return { code: DPI_3311[idx], mul: 3 };
    },
    decodeAxis(codeByte, mulNibble) {
      let idx = DPI_3311.indexOf(codeByte & 0xff);
      if (idx < 0) {
        let bestDiff = 999;
        idx = 0;
        for (let i = 0; i < DPI_3311.length; i++) {
          const d = Math.abs(DPI_3311[i] - (codeByte & 0xff));
          if (d < bestDiff) {
            bestDiff = d;
            idx = i;
          }
        }
      }
      const base = mulNibble & 2 ? 100 : 50;
      const factor = mulNibble & 1 ? 2 : 1;
      return clamp((idx + 1) * base * factor, 50, 26000);
    },
    encodeStage(xDpi, yDpi) {
      const x = this.encodeAxis(xDpi);
      const y = this.encodeAxis(yDpi ?? xDpi);
      const flags = ((y.mul & 0x0f) << 4) | (x.mul & 0x0f);
      return [x.code, y.code, flags, compxChecksum([x.code, y.code, flags])];
    },
    decodeStage(bytes4) {
      if (!bytes4 || bytes4.length < 4) return { x: 800, y: 800, valid: false };
      if ((bytes4[3] & 0xff) !== compxChecksum(bytes4.slice(0, 3))) return { x: 800, y: 800, valid: false };
      const flags = bytes4[2] & 0xff;
      return {
        x: this.decodeAxis(bytes4[0], flags & 0x0f),
        y: this.decodeAxis(bytes4[1], (flags >> 4) & 0x0f),
        valid: true,
      };
    },
    matchScore(dpiTable32, productId, profile) {
      if (profile?.sensorCodec === "paw3311" || productId === 0x10c9) return 100;
      const marks = new Set([0x09, 0x12, 0x25, 0x41, 0x4b]);
      let score = 0;
      for (let i = 0; i < 4; i++) {
        const off = i * 4;
        if (off + 3 >= (dpiTable32?.length || 0)) break;
        if (marks.has(dpiTable32[off])) score += 10;
      }
      return score;
    },
  };

  const Paw3395Codec = {
    id: "paw3395",
    label: "PAW3395 / PAW3950",
    minDpi: 50,
    maxDpi: 30000,
    step: 50,
    encodeAxis(dpi) {
      const snapped = clamp(Math.round((Number(dpi) || 800) / 50) * 50, 50, 30000);
      const code10 = clamp(Math.round(snapped / 50) - 1, 0, 599);
      return { code: code10 & 0xff, hi: (code10 >> 8) & 0x03 };
    },
    encodeStage(xDpi, yDpi) {
      const x = this.encodeAxis(xDpi);
      const y = this.encodeAxis(yDpi ?? xDpi);
      const flags = ((x.hi & 0x03) << 6) | ((y.hi & 0x03) << 2);
      return [x.code, y.code, flags, compxChecksum([x.code, y.code, flags])];
    },
    decodeStage(bytes4) {
      if (!bytes4 || bytes4.length < 4) return { x: 800, y: 800, valid: false };
      if ((bytes4[3] & 0xff) !== compxChecksum(bytes4.slice(0, 3))) return { x: 800, y: 800, valid: false };
      const flags = bytes4[2] & 0xff;
      const codeX = (bytes4[0] & 0xff) | (((flags >> 6) & 0x03) << 8);
      const codeY = (bytes4[1] & 0xff) | (((flags >> 2) & 0x03) << 8);
      const baseX = flags & 0x02 ? 100 : 50;
      const baseY = flags & 0x20 ? 100 : 50;
      let x = (codeX + 1) * baseX;
      let y = (codeY + 1) * baseY;
      if (flags & 0x01) x *= 2;
      if (flags & 0x10) y *= 2;
      return { x: clamp(x, 50, 30000), y: clamp(y, 50, 30000), valid: true };
    },
    matchScore(dpiTable32, _productId, profile) {
      if (profile?.sensorCodec === "paw3395") return 100;
      const marks = new Set([0x07, 0x0f, 0x1f, 0x3f]);
      let score = 5;
      for (let i = 0; i < 4; i++) {
        const off = i * 4;
        if (off + 3 >= (dpiTable32?.length || 0)) break;
        if (marks.has(dpiTable32[off])) score += 10;
      }
      return score;
    },
  };

  const Pmw3370Codec = {
    id: "pmw3370",
    label: "PMW3370",
    minDpi: 50,
    maxDpi: 19000,
    step: 50,
    encodeAxis(dpi) {
      const val = clamp(Number(dpi) || 800, 50, 19000);
      if (val <= 10000) {
        const snapped = Math.round(val / 50) * 50;
        return { code: clamp(snapped / 50 - 1, 0, 199), mul: 0 };
      }
      const snapped = Math.round(val / 100) * 100;
      return { code: clamp(snapped / 100 - 1, 0, 189), mul: 2 };
    },
    encodeStage(xDpi, yDpi) {
      const x = this.encodeAxis(xDpi);
      const y = this.encodeAxis(yDpi ?? xDpi);
      const flags = ((y.mul & 0x0f) << 4) | (x.mul & 0x0f);
      return [x.code, y.code, flags, compxChecksum([x.code, y.code, flags])];
    },
    decodeStage(bytes4) {
      if (!bytes4 || bytes4.length < 4) return { x: 800, y: 800, valid: false };
      if ((bytes4[3] & 0xff) !== compxChecksum(bytes4.slice(0, 3))) return { x: 800, y: 800, valid: false };
      const flags = bytes4[2] & 0xff;
      const dec = (code, mul) => {
        const base = mul & 2 ? 100 : 50;
        let v = (code + 1) * base;
        if (mul & 1) v *= 2;
        return clamp(v, 50, 19000);
      };
      return {
        x: dec(bytes4[0] & 0xff, flags & 0x0f),
        y: dec(bytes4[1] & 0xff, (flags >> 4) & 0x0f),
        valid: true,
      };
    },
    matchScore(_dpiTable32, _productId, profile) {
      return profile?.sensorCodec === "pmw3370" ? 100 : 0;
    },
  };

  class SensorCodecRegistry {
    constructor() {
      this._codecs = new Map();
    }

    register(codec) {
      if (!codec || !codec.id) throw new Error("SensorCodecRegistry.register: codec.id required");
      this._codecs.set(codec.id, codec);
      return codec;
    }

    unregister(id) {
      return this._codecs.delete(id);
    }

    get(id) {
      return this._codecs.get(id) || null;
    }

    list() {
      return Array.from(this._codecs.values()).map((c) => ({
        id: c.id,
        label: c.label || c.id,
        minDpi: c.minDpi || 50,
        maxDpi: c.maxDpi || 26000,
        step: c.step || 50,
      }));
    }

    resolve(preferredId = "auto", dpiTable32 = null, productId = 0, profile = null) {
      if (preferredId && preferredId !== "auto" && this._codecs.has(preferredId)) {
        return this._codecs.get(preferredId);
      }
      let best = Paw3395Codec;
      let bestScore = -1;
      for (const codec of this._codecs.values()) {
        const s = typeof codec.matchScore === "function" ? codec.matchScore(dpiTable32, productId, profile) : 0;
        if (s > bestScore) {
          bestScore = s;
          best = codec;
        }
      }
      return best;
    }
  }

  const sensorCodecs = new SensorCodecRegistry();
  sensorCodecs.register(Paw3311Codec);
  sensorCodecs.register(Paw3395Codec);
  sensorCodecs.register(Pmw3370Codec);

  const exported = {
    DPI_3311,
    Paw3311Codec,
    Paw3395Codec,
    Pmw3370Codec,
    SensorCodecRegistry,
    sensorCodecs,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  } else {
    root.KbdPlatform = root.KbdPlatform || {};
    root.KbdPlatform.SensorCodecRegistry = SensorCodecRegistry;
    root.KbdPlatform.sensorCodecs = sensorCodecs;
    root.KbdPlatform.DPI_3311 = DPI_3311;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
