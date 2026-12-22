(function (root) {
  "use strict";

  const DEFAULT_QMK_LIGHT_MODES = [
    { id: 0, name: "关闭背光" },
    { id: 1, name: "静态恒亮 (Solid)" },
    { id: 2, name: "呼吸渐变 (Breathing)" },
    { id: 6, name: "彩虹循环 (Cycle All)" },
    { id: 13, name: "流光波浪 (Rainbow Pinwheel)" },
  ];

  function parseViaJson(viaJson) {
    if (!viaJson || !viaJson.layouts || !Array.isArray(viaJson.layouts.keymap)) {
      throw new Error("无效的 VIA JSON：缺少 layouts.keymap 数组");
    }
    const keys = [];
    const unitPx = 44;
    const gapPx = 4;
    let curY = 0;
    let maxX = 0;
    let maxY = 0;
    let keyIndex = 1;

    for (const row of viaJson.layouts.keymap) {
      if (!Array.isArray(row)) continue;
      let curX = 0;
      let pending = { w: 1, h: 1 };
      for (const item of row) {
        if (item && typeof item === "object" && !Array.isArray(item)) {
          if (typeof item.x === "number") curX += item.x;
          if (typeof item.y === "number") curY += item.y;
          if (typeof item.w === "number") pending.w = item.w;
          if (typeof item.h === "number") pending.h = item.h;
          continue;
        }
        if (typeof item === "string") {
          const firstLine = item.split("\n")[0].trim();
          const rc = firstLine.match(/^(\d+)\s*,\s*(\d+)$/);
          const rowIdx = rc ? parseInt(rc[1], 10) : 0;
          const colIdx = rc ? parseInt(rc[2], 10) : keyIndex - 1;
          const left = Math.round(curX * unitPx);
          const top = Math.round(curY * unitPx);
          const width = Math.round(pending.w * unitPx - gapPx);
          const height = Math.round(pending.h * unitPx - gapPx);

          keys.push({
            code: 0,
            name: firstLine || `K${keyIndex}`,
            desc: `矩阵 (${rowIdx},${colIdx})`,
            key_index: keyIndex,
            light_index: keyIndex,
            row: rowIdx,
            col: colIdx,
            rect: { left, top, width, height },
            fnlayer_disable: false,
          });
          keyIndex += 1;
          maxX = Math.max(maxX, left + width);
          maxY = Math.max(maxY, top + height);
          curX += pending.w;
          pending = { w: 1, h: 1 };
        }
      }
      curY += 1;
    }

    const pad = 18;
    for (const k of keys) {
      k.rect.left += pad;
      k.rect.top += pad;
    }

    return {
      device: {
        id: (viaJson.name || "via-keyboard").toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        name: viaJson.name || "VIA / QMK 键盘",
        firmware_version: 3,
        driver: "via_qmk",
        has_knob: false,
        light_defaults: {
          mode: 1,
          brightness: 4,
          brightness_max: 5,
          speed: 3,
          speed_max: 5,
        },
      },
      matrix: viaJson.matrix || { rows: 6, cols: 16 },
      canvas: { width: maxX + pad * 2, height: maxY + pad * 2 },
      keys,
      light_modes: DEFAULT_QMK_LIGHT_MODES,
      debounce_tiers: [],
    };
  }

  function buildMatrixFallbackLayout(name, rows = 6, cols = 15) {
    const keys = [];
    const unitPx = 42;
    const pad = 16;
    let idx = 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        keys.push({
          code: 0,
          name: `${r},${c}`,
          desc: `矩阵 (${r},${c})`,
          key_index: idx,
          light_index: idx,
          row: r,
          col: c,
          rect: {
            left: pad + c * unitPx,
            top: pad + r * unitPx,
            width: unitPx - 4,
            height: unitPx - 4,
          },
          fnlayer_disable: false,
        });
        idx += 1;
      }
    }
    return {
      device: {
        id: "via-generic",
        name: name || "VIA / QMK 键盘",
        firmware_version: 3,
        driver: "via_qmk",
        has_knob: false,
        light_defaults: {
          mode: 1,
          brightness: 4,
          brightness_max: 5,
          speed: 3,
          speed_max: 5,
        },
      },
      matrix: { rows, cols },
      canvas: { width: cols * unitPx + pad * 2, height: rows * unitPx + pad * 2 },
      keys,
      light_modes: DEFAULT_QMK_LIGHT_MODES,
      debounce_tiers: [],
    };
  }

  const api = { parseViaJson, buildMatrixFallbackLayout, DEFAULT_QMK_LIGHT_MODES };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.KbdPlatform = root.KbdPlatform || {};
    root.KbdPlatform.ViaLayout = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
