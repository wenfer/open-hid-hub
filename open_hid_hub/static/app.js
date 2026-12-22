let layoutData = null;
let selectedKey = null;
let activeTab = "light";
let lightEnabled = localStorage.getItem("open_hid_hub_light_enabled") !== "false";
let currentSystemMode = { effective_mode: "win", display_label: "Win 模式", display_sublabel: "Linux 适用", override: "auto" };
const perKeyColors = {};
const stagedKeymap = { base: {}, fn: {} };
let macroSteps = [
  { type: "key", code: 4, pressed: true, delay_ms: 20 },
  { type: "key", code: 4, pressed: false, delay_ms: 20 },
];

const SVG_OK = '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M8 15A7 7 0 1 1 8 1a7 7 0 0 1 0 14zm3.3-8.7a.75.75 0 0 0-1.06-1.06L7 8.48 5.76 7.24a.75.75 0 0 0-1.06 1.06l1.77 1.77a.75.75 0 0 0 1.06 0l3.77-3.77z"/></svg>';
const SVG_WARN = '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M8.98 1.56a1.13 1.13 0 0 0-1.96 0L1.14 11.75A1.13 1.13 0 0 0 2.12 13.5h11.76a1.13 1.13 0 0 0 .98-1.75L8.98 1.56zM8 5.5a.75.75 0 0 1 .75.75v2.75a.75.75 0 0 1-1.5 0V6.25A.75.75 0 0 1 8 5.5zm0 6.5a.88.88 0 1 1 0-1.75.88.88 0 0 1 0 1.75z"/></svg>';
const SVG_WIN = '<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor"><path d="M1 2.75 7 1.9v5.6H1V2.75zm7-1L15 1v6.5H8V1.75zM1 8.5h6v5.6l-6-.85V8.5zm7 0h7V15l-7-1V8.5z"/></svg>';
const SVG_MAC = '<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor"><path d="M5 3a2 2 0 1 0 0 4h1V6H5a1 1 0 1 1 1-1v1h4V5a2 2 0 1 1 4 0 2 2 0 0 1-2 2h-1v2h1a2 2 0 1 1-2 2v-1H6v1a2 2 0 1 1-2-2h1V7H4a2 2 0 0 1 1-4zm1 4v2h4V7H6zm5-2a1 1 0 1 0 1-1 1 1 0 0 0-1 1zm0 6a1 1 0 1 0 1 1 1 1 0 0 0-1-1zm-6 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/></svg>';

function showFeedback(message, kind = "ok", rawData = null) {
  const banner = document.getElementById("feedback-banner");
  const icon = document.getElementById("feedback-icon");
  const text = document.getElementById("feedback-text");
  banner.className = "feedback-banner " + (kind === "error" ? "is-error" : "is-ok");
  icon.innerHTML = kind === "error" ? SVG_WARN : SVG_OK;
  text.textContent = message;
  banner.hidden = false;

  if (rawData !== null) {
    document.getElementById("log-box").textContent =
      typeof rawData === "string" ? rawData : JSON.stringify(rawData, null, 2);
  }
}

const isTauriApp = () => Boolean(window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === "function");
const webhidRegistry =
  window.KbdPlatform && window.KbdPlatform.DriverRegistry
    ? new window.KbdPlatform.DriverRegistry()
    : null;
let backendMode = isTauriApp() ? "tauri" : "auto"; // "tauri" | "http" | "webhid"

async function api(path, method = "GET", body = null) {
  if (isTauriApp()) {
    const invoke = window.__TAURI__.core.invoke;
    if (path === "/api/status") return invoke("get_status");
    if (path.startsWith("/api/battery")) return invoke("get_battery", { forceRefresh: path.includes("refresh=1") });
    if (path === "/api/layout") return invoke("get_layout");
    if (path === "/api/profile") return invoke("get_profile");
    if (path === "/api/light") return invoke("set_lighting", { req: body || {} });
    if (path === "/api/per-key") return invoke("set_per_key", { req: body || {} });
    if (path === "/api/keymap") return invoke("set_keymap", { req: body || {} });
    if (path === "/api/macro") return invoke("set_macro", { req: body || {} });
    if (path === "/api/settings") return invoke("set_settings", { req: body || {} });
    if (path === "/api/profile/import") return invoke("import_profile", { profile: body || {} });
    if (path === "/api/reset") return invoke("reset_lighting");
    throw new Error(`Unsupported Tauri IPC route: ${method} ${path}`);
  }
  if (backendMode === "webhid" && webhidRegistry) {
    return webhidRegistry.handleApi(path, method, body);
  }
  const opts = { method, headers: {} };
  if (body !== null) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function hexToRgb(hex) {
  const v = hex.replace("#", "");
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

function rgbToHex(rgb) {
  if (!Array.isArray(rgb) || rgb.length < 3) return "#b83b1a";
  return (
    "#" +
    rgb
      .slice(0, 3)
      .map((c) => Math.max(0, Math.min(255, Number(c) || 0)).toString(16).padStart(2, "0"))
      .join("")
  );
}

function applyLightingControls(lg) {
  if (!lg) return;
  if (typeof lg.enabled === "boolean") lightEnabled = lg.enabled;
  if (lg.mode !== undefined && lg.mode !== 0 && lg.mode !== 20) {
    document.getElementById("light-mode").value = String(lg.mode);
  }
  if (lg.brightness !== undefined) {
    document.getElementById("light-brightness").value = String(lg.brightness);
    document.getElementById("val-brightness").textContent = String(lg.brightness);
  }
  if (lg.speed !== undefined) {
    document.getElementById("light-speed").value = String(lg.speed);
    document.getElementById("val-speed").textContent = String(lg.speed);
  }
  if (lg.direction !== undefined) {
    document.getElementById("light-direction").value = String(lg.direction);
  }
  if (lg.color !== undefined) {
    document.getElementById("light-color").value = rgbToHex(lg.color);
  }
  if (lg.rainbow !== undefined) {
    document.getElementById("light-rainbow").checked = Boolean(lg.rainbow);
  }
}

function formatWriteResult(actionName, res) {
  if (!res.ok) {
    showFeedback(`${actionName}失败：${res.error || "未知错误"}`, "error", res);
    return;
  }
  if (res.mode === "hardware") {
    showFeedback(`${actionName}成功 · 已写入键盘 (${res.hidraw})`, "ok", res);
  } else {
    showFeedback(
      `${actionName}仅模拟预览（未写入真实键盘：当前无 hidraw 权限，请运行 sudo bash scripts/install_linux_rules.sh 并重启服务）`,
      "error",
      res,
    );
  }
}

function updateStageHeader() {
  const hint = document.getElementById("stage-hint");
  const badge = document.getElementById("stage-badge");
  const layer = document.getElementById("remap-layer").value;
  if (activeTab === "light") {
    hint.textContent = lightEnabled ? "实时灯效预览 · 参数调整自动同步" : "背光已关闭（硬件 Fn 切换不会主动回传）";
    badge.hidden = true;
  } else if (activeTab === "perkey") {
    hint.textContent = "点击或回车选中按键即可独立上色";
    badge.hidden = true;
  } else if (activeTab === "keymap") {
    hint.textContent = "选择按键以修改映射（虚线按键不支持 Fn 层）";
    badge.hidden = false;
    badge.textContent = layer === "fn" ? "当前编辑：Fn 层" : "当前编辑：基础层";
  } else if (activeTab === "macro") {
    hint.textContent = "编辑按键动作序列与延时";
    badge.hidden = true;
  } else {
    hint.textContent = "防抖、休眠与配置管理";
    badge.hidden = true;
  }
}

function syncLightUiState() {
  localStorage.setItem("open_hid_hub_light_enabled", String(lightEnabled));
  const chk = document.getElementById("light-enabled");
  const group = document.getElementById("light-params-group");
  const tray = document.getElementById("kbd-tray");

  if (chk) chk.checked = lightEnabled;
  if (group) group.classList.toggle("is-disabled-group", !lightEnabled);
  if (tray) tray.classList.toggle("is-light-off", !lightEnabled);
  updateStageHeader();
  renderKeyboard();
}

function renderKeyboard() {
  if (!layoutData) return;
  const canvas = document.getElementById("kbd-canvas");
  canvas.innerHTML = "";

  const isCustomCanvas = Boolean(layoutData.canvas && layoutData.canvas.width && layoutData.canvas.height);
  const canvasW = isCustomCanvas ? layoutData.canvas.width : 703;
  const canvasH = isCustomCanvas ? layoutData.canvas.height : 302;
  canvas.style.aspectRatio = `${canvasW} / ${canvasH}`;

  const layer = document.getElementById("remap-layer").value;
  const lightRgb = hexToRgb(document.getElementById("light-color").value);
  const lightBrightness = Number(document.getElementById("light-brightness").value) / 5;
  const isRainbow = document.getElementById("light-rainbow").checked;

  for (const k of layoutData.keys) {
    const btn = document.createElement("button");
    btn.type = "button";
    const isSelected = selectedKey && selectedKey.key_index === k.key_index;
    const isFnLocked = activeTab === "keymap" && layer === "fn" && k.fnlayer_disable;

    let cls = "keycap";
    if (isSelected) cls += " selected";
    if (isFnLocked) cls += " fn-locked";

    const leftPx = isCustomCanvas ? k.rect.left : k.rect.left - 71 + 20;
    const topPx = isCustomCanvas ? k.rect.top : k.rect.top - 24 + 20;
    btn.className = cls;
    btn.style.left = ((leftPx / canvasW) * 100).toFixed(3) + "%";
    btn.style.top = ((topPx / canvasH) * 100).toFixed(3) + "%";
    btn.style.width = ((k.rect.width / canvasW) * 100).toFixed(3) + "%";
    btn.style.height = ((k.rect.height / canvasH) * 100).toFixed(3) + "%";
    const isMac = currentSystemMode && currentSystemMode.effective_mode === "mac";
    let keyLabel = k.name;
    if (isMac) {
      if (k.name === "Win_L") keyLabel = "⌘ Cmd";
      else if (k.name === "Alt_L" || k.name === "Alt_R") keyLabel = "⌥ Opt";
    } else {
      if (k.name === "Win_L") keyLabel = "Win";
      else if (k.name === "Alt_L" || k.name === "Alt_R") keyLabel = "Alt";
    }
    btn.textContent = keyLabel;
    btn.setAttribute("aria-pressed", isSelected ? "true" : "false");
    btn.setAttribute("aria-label", `${k.desc} 键`);

    if (activeTab === "perkey" && perKeyColors[k.key_index]) {
      const [r, g, b] = perKeyColors[k.key_index];
      const isOff = r === 0 && g === 0 && b === 0;
      if (!isOff) {
        btn.classList.add("has-dot");
        btn.style.setProperty("--dot-color", `rgb(${r},${g},${b})`);
        btn.style.setProperty("--glow", `inset 0 0 10px rgba(${r},${g},${b},0.45)`);
      }
    } else if (activeTab === "light" && lightEnabled && lightBrightness > 0) {
      const alpha = (0.18 + 0.32 * lightBrightness).toFixed(2);
      const rgb = isRainbow ? [230, 117, 69] : lightRgb;
      btn.style.setProperty("--glow", `inset 0 0 10px rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`);
    } else if (activeTab === "keymap" && stagedKeymap[layer][k.key_index]) {
      btn.classList.add("has-dot");
      btn.style.setProperty("--dot-color", "var(--accent)");
    }

    btn.onclick = () => onKeyClick(k);
    canvas.appendChild(btn);
  }

  if (!layoutData.device || layoutData.device.has_knob !== false) {
    const knob = document.createElement("div");
    knob.className = "knob-widget";
    knob.setAttribute("role", "img");
    knob.setAttribute("aria-label", "物理音量旋钮");
    knob.textContent = "旋钮";
    canvas.appendChild(knob);
  }
}

function onKeyClick(k) {
  selectedKey = k;
  if (activeTab === "perkey") {
    perKeyColors[k.key_index] = hexToRgb(document.getElementById("perkey-color").value);
  } else if (activeTab === "keymap") {
    const fnInfo = k.fnlayer_disable ? " · 不支持 Fn 层" : "";
    document.getElementById("selected-key-label").textContent =
      `${k.desc} (槽位 ${k.key_index}${fnInfo})`;
  }
  renderKeyboard();
}

function renderMacroBuilder() {
  const list = document.getElementById("macro-step-list");
  list.innerHTML = "";
  const keyOptions = layoutData ? Object.keys(HID_NAMES_BY_CODE) : [];

  macroSteps.forEach((step, idx) => {
    const row = document.createElement("div");
    row.className = "macro-row";

    const num = document.createElement("span");
    num.className = "macro-idx";
    num.textContent = `#${idx + 1}`;

    const keySel = document.createElement("select");
    keySel.setAttribute("aria-label", `步骤 ${idx + 1} 按键`);
    for (const codeStr of keyOptions) {
      const opt = document.createElement("option");
      opt.value = codeStr;
      opt.textContent = HID_NAMES_BY_CODE[codeStr];
      if (Number(codeStr) === Number(step.code)) opt.selected = true;
      keySel.appendChild(opt);
    }
    keySel.onchange = () => {
      step.code = Number(keySel.value);
      syncMacroTextarea();
    };

    const actionSel = document.createElement("select");
    actionSel.setAttribute("aria-label", `步骤 ${idx + 1} 动作`);
    [
      { val: "1", label: "按下" },
      { val: "0", label: "抬起" },
    ].forEach((a) => {
      const opt = document.createElement("option");
      opt.value = a.val;
      opt.textContent = a.label;
      if ((step.pressed ? "1" : "0") === a.val) opt.selected = true;
      actionSel.appendChild(opt);
    });
    actionSel.onchange = () => {
      step.pressed = actionSel.value === "1";
      syncMacroTextarea();
    };

    const delayInput = document.createElement("input");
    delayInput.type = "number";
    delayInput.min = "0";
    delayInput.max = "65535";
    delayInput.value = step.delay_ms;
    delayInput.setAttribute("aria-label", `步骤 ${idx + 1} 延时毫秒`);
    delayInput.style.width = "84px";
    delayInput.onchange = () => {
      step.delay_ms = Math.max(0, Number(delayInput.value) || 0);
      syncMacroTextarea();
    };

    const unit = document.createElement("span");
    unit.className = "muted-note";
    unit.textContent = "ms";

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn danger";
    delBtn.textContent = "删除";
    delBtn.onclick = () => {
      macroSteps.splice(idx, 1);
      renderMacroBuilder();
      syncMacroTextarea();
    };

    row.append(num, keySel, actionSel, delayInput, unit, delBtn);
    list.appendChild(row);
  });
  syncMacroTextarea();
}

function syncMacroTextarea() {
  document.getElementById("macro-json").value = JSON.stringify(macroSteps, null, 2);
}

const HID_NAMES_BY_CODE = {
  4: "A", 5: "B", 6: "C", 7: "D", 8: "E", 9: "F", 10: "G", 11: "H", 12: "I",
  13: "J", 14: "K", 15: "L", 16: "M", 17: "N", 18: "O", 19: "P", 20: "Q", 21: "R",
  22: "S", 23: "T", 24: "U", 25: "V", 26: "W", 27: "X", 28: "Y", 29: "Z",
  30: "1", 31: "2", 32: "3", 33: "4", 34: "5", 35: "6", 36: "7", 37: "8", 38: "9", 39: "0",
  40: "Enter", 41: "Esc", 42: "Backspace", 43: "Tab", 44: "Space",
  224: "Ctrl_L", 225: "Shift_L", 226: "Alt_L", 227: "Win_L",
};

function switchTab(nextTab) {
  activeTab = nextTab;
  document.querySelectorAll("#tabs .seg-btn").forEach((btn) => {
    const isSel = btn.dataset.tab === activeTab;
    btn.classList.toggle("active", isSel);
    btn.setAttribute("aria-selected", isSel ? "true" : "false");
    btn.setAttribute("tabindex", isSel ? "0" : "-1");
  });
  document.querySelectorAll("#view-keyboard .panel").forEach((p) => {
    const show = p.id === "panel-" + activeTab;
    p.classList.toggle("active", show);
    p.hidden = !show;
  });
  updateStageHeader();
  renderKeyboard();
}

let activeDevice = "keyboard";
let activeMouseTab = "dpi";
let cachedKeyboardBrand = { title: "通用键鼠驱动", sub: "键盘 (Sonix / VIA / QMK)" };

function switchDevice(nextDevice) {
  activeDevice = nextDevice === "mouse" ? "mouse" : "keyboard";
  document.querySelectorAll("#device-switcher .dev-switch-btn").forEach((btn) => {
    const isSel = btn.dataset.device === activeDevice;
    btn.classList.toggle("active", isSel);
    btn.setAttribute("aria-selected", isSel ? "true" : "false");
  });

  document.getElementById("view-keyboard").hidden = activeDevice !== "keyboard";
  document.getElementById("panel-mouse").hidden = activeDevice !== "mouse";
  document.getElementById("topbar-keyboard-status").hidden = activeDevice !== "keyboard";
  document.getElementById("topbar-mouse-status").hidden = activeDevice !== "mouse";

  if (activeDevice === "mouse") {
    refreshMouseStatus();
  } else {
    const titleEl = document.getElementById("brand-title");
    const subEl = document.getElementById("brand-sub");
    if (titleEl) titleEl.textContent = cachedKeyboardBrand.title;
    if (subEl) subEl.textContent = cachedKeyboardBrand.sub;
  }
}

function switchMouseTab(nextTab) {
  activeMouseTab = nextTab;
  document.querySelectorAll("#mouse-tabs .mouse-seg-btn").forEach((btn) => {
    const isSel = btn.dataset.mouseTab === activeMouseTab;
    btn.classList.toggle("active", isSel);
    btn.setAttribute("aria-selected", isSel ? "true" : "false");
    btn.setAttribute("tabindex", isSel ? "0" : "-1");
  });
  document.querySelectorAll("#panel-mouse .mouse-subpanel").forEach((p) => {
    const show = p.id === "mouse-panel-" + activeMouseTab;
    p.classList.toggle("active", show);
    p.hidden = !show;
  });
}

let lastConnectionMode = "none";

function renderBatteryPill(battery, connMode) {
  if (connMode) lastConnectionMode = connMode;
  const pill = document.getElementById("battery-pill");
  const icon = document.getElementById("battery-icon");
  const text = document.getElementById("battery-text");
  if (!pill) return;

  if (battery && battery.available && typeof battery.level === "number") {
    const lvl = Math.max(0, Math.min(100, battery.level));
    const fillW = Math.max(1, Math.round((lvl / 100) * 10));
    const bolt = battery.charging
      ? '<path d="M8.5 4.5 6.5 8h2l-1 3.5L10.5 7.5h-2l1-3z"/>'
      : "";
    icon.innerHTML = `<svg width="16" height="12" viewBox="0 0 18 12" fill="none"><rect x="1" y="1.5" width="13" height="9" rx="2" stroke="currentColor" stroke-width="1.3"/><path d="M15.5 4.2v3.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><rect x="2.5" y="3" width="${fillW}" height="6" rx="1" fill="currentColor"/>${bolt}</svg>`;
    text.textContent = battery.charging ? `${lvl}% 充电中` : `${lvl}%`;
    pill.className = "mode-pill battery-btn " + (lvl <= 20 && !battery.charging ? "is-low" : "is-win");
    pill.title = "点击刷新键盘电量";
  } else if (lastConnectionMode === "usb") {
    icon.innerHTML = SVG_OK;
    text.textContent = "有线供电";
    pill.className = "mode-pill battery-btn is-win";
    pill.title = "USB 有线模式下不单独上报百分比电量";
  } else {
    icon.innerHTML = SVG_WARN;
    text.textContent = "电量未知";
    pill.className = "mode-pill battery-btn is-warn";
    pill.title = (battery && battery.reason) || "点击重试读取电量";
  }
}

function renderSystemModePill(sysMode) {
  if (!sysMode) return;
  currentSystemMode = sysMode;
  const pill = document.getElementById("sysmode-pill");
  const icon = document.getElementById("sysmode-icon");
  const text = document.getElementById("sysmode-text");
  const eff = sysMode.effective_mode;
  if (eff === "mac") {
    pill.className = "mode-pill is-mac";
    icon.innerHTML = SVG_MAC;
  } else if (eff === "mac_hijacked") {
    pill.className = "mode-pill is-warn";
    icon.innerHTML = SVG_WARN;
  } else {
    pill.className = "mode-pill is-win";
    icon.innerHTML = SVG_WIN;
  }
  text.textContent = `${sysMode.display_label} · ${sysMode.display_sublabel}`;
  const osSel = document.getElementById("sys-osmode");
  if (osSel && sysMode.override) {
    osSel.value = sysMode.override;
  }
}

function applyCapabilities(caps, status) {
  if (!caps) return;
  const tabMap = {
    light: caps.lighting !== false,
    perkey: caps.perKeyRgb !== false,
    keymap: caps.keymap !== false,
    macro: caps.macros !== false,
    system: caps.settings !== false,
    inspector: caps.inspector !== false,
  };
  for (const [tabName, visible] of Object.entries(tabMap)) {
    const btn = document.getElementById(`tab-${tabName}`);
    if (btn) btn.hidden = !visible;
  }
  if (!tabMap[activeTab]) {
    const firstVisible = Object.keys(tabMap).find((k) => tabMap[k]) || "inspector";
    switchTab(firstVisible);
  }

  const batPill = document.getElementById("battery-pill");
  if (batPill) {
    batPill.hidden = caps.battery === false && status.connection_mode === "usb" && backendMode === "webhid";
  }

  const layerSel = document.getElementById("remap-layer");
  if (layerSel && Array.isArray(caps.layers) && caps.layers.length) {
    layerSel.innerHTML = "";
    for (const l of caps.layers) {
      const opt = document.createElement("option");
      opt.value = l.id;
      opt.textContent = l.label;
      layerSel.appendChild(opt);
      if (!(l.id in stagedKeymap)) stagedKeymap[l.id] = {};
    }
  }

  cachedKeyboardBrand = {
    title: status.device_name || "通用键鼠驱动",
    sub: caps.driverLabel ? `${caps.driverLabel} · WebHID / Native` : "键盘 (Sonix / VIA / QMK)",
  };
  if (activeDevice === "keyboard") {
    const titleEl = document.getElementById("brand-title");
    const subEl = document.getElementById("brand-sub");
    if (titleEl) titleEl.textContent = cachedKeyboardBrand.title;
    if (subEl) subEl.textContent = cachedKeyboardBrand.sub;
  }
}

async function refreshAppState() {
  const [status, layout, profile] = await Promise.all([
    api("/api/status"),
    api("/api/layout"),
    api("/api/profile").catch(() => null),
  ]);
  layoutData = layout;

  renderSystemModePill(status.system_mode);
  renderBatteryPill(status.battery, status.connection_mode);
  if (status.capabilities) applyCapabilities(status.capabilities, status);

  const sb = document.getElementById("status-bar");
  const sIcon = document.getElementById("status-icon");
  const sText = document.getElementById("status-text");
  const connText = status.connection_label || "未连接";
  if (status.accessible && !status.mock_mode) {
    sb.className = "status-pill is-ok";
    sIcon.innerHTML = SVG_OK;
    sText.textContent = status.vendor_hidraw ? `${connText} (${status.vendor_hidraw})` : connText;
  } else {
    sb.className = "status-pill is-warn";
    sIcon.innerHTML = SVG_WARN;
    sText.textContent = status.connected ? `${connText} · 预览模式（hidraw 需授权）` : "预览模式（未接入硬件）";
  }

  const webhidBtn = document.getElementById("btn-webhid-connect");
  if (webhidBtn) {
    webhidBtn.hidden = isTauriApp();
    webhidBtn.textContent = backendMode === "webhid" && status.connected ? "切换键盘" : "连接键盘（自动识别）";
  }

  const colBox = document.getElementById("hid-collections-box");
  if (colBox && status.hid_descriptor) {
    colBox.textContent = JSON.stringify(status.hid_descriptor, null, 2);
  }

  const linuxGuide = document.getElementById("linux-guide");
  if (linuxGuide) {
    const hostOs = status.system_mode && status.system_mode.host_os;
    linuxGuide.hidden = Boolean(hostOs && hostOs !== "Linux");
  }
  document.getElementById("linux-guide-text").innerHTML =
    `Linux 权限与 Fn 修复：运行 <code>sudo bash scripts/install_linux_rules.sh</code> ` +
    `（当前 <code>hid_apple fnmode=${status.hid_apple_fnmode ?? "未加载"}</code>）。`;

  const modeSel = document.getElementById("light-mode");
  modeSel.innerHTML = "";
  for (const m of layout.light_modes || []) {
    if (m.id === 20) continue;
    const opt = document.createElement("option");
    opt.value = m.id;
    opt.textContent = `${m.id}. ${m.name}`;
    modeSel.appendChild(opt);
  }
  if (layout.device && layout.device.light_defaults) {
    modeSel.value = layout.device.light_defaults.mode;
  }

  const debSel = document.getElementById("sys-debounce");
  debSel.innerHTML = "";
  for (const d of layout.debounce_tiers || []) {
    const opt = document.createElement("option");
    opt.value = d.level;
    opt.textContent = `档位 ${d.level}：${d.summary}`;
    debSel.appendChild(opt);
  }
  if (debSel.options.length) debSel.value = 2;

  const tgtSel = document.getElementById("remap-target");
  tgtSel.innerHTML = "";
  for (const item of [...(layout.keycodes || []), ...(layout.consumer_codes || []), ...(layout.mouse_actions || []), "DISABLE", "DEFAULT"]) {
    const opt = document.createElement("option");
    opt.value = item;
    opt.textContent = item;
    tgtSel.appendChild(opt);
  }

  if (profile && profile.lighting) {
    applyLightingControls(profile.lighting);
  }
  syncLightUiState();
  renderMacroBuilder();
}

async function init() {
  if (!isTauriApp() && backendMode === "auto") {
    try {
      const probe = await fetch("./api/status");
      const ct = probe.headers.get("content-type") || "";
      if (probe.ok && ct.includes("application/json")) {
        backendMode = "http";
      } else {
        backendMode = "webhid";
      }
    } catch {
      backendMode = "webhid";
    }
  }
  if (backendMode === "webhid" && webhidRegistry) {
    await webhidRegistry.autoReconnect().catch(() => null);
  }
  await initMousePanel();
  await refreshAppState();
}

const tabButtons = Array.from(document.querySelectorAll("#tabs .seg-btn"));
tabButtons.forEach((btn, idx) => {
  btn.onclick = () => switchTab(btn.dataset.tab);
  btn.onkeydown = (e) => {
    let targetIdx = null;
    if (e.key === "ArrowRight") targetIdx = (idx + 1) % tabButtons.length;
    else if (e.key === "ArrowLeft") targetIdx = (idx - 1 + tabButtons.length) % tabButtons.length;
    else if (e.key === "Home") targetIdx = 0;
    else if (e.key === "End") targetIdx = tabButtons.length - 1;
    if (targetIdx !== null) {
      e.preventDefault();
      tabButtons[targetIdx].focus();
      switchTab(tabButtons[targetIdx].dataset.tab);
    }
  };
});

document.getElementById("feedback-close").onclick = () => {
  document.getElementById("feedback-banner").hidden = true;
};

let lightDebounceTimer = null;
let lightSyncInFlight = false;
let lightSyncPending = false;
let lightPendingSilent = true;

async function sendLightUpdate({ silent = false } = {}) {
  if (lightSyncInFlight) {
    lightSyncPending = true;
    lightPendingSilent = lightPendingSilent && silent;
    return;
  }
  lightSyncInFlight = true;
  try {
    const modeVal = Number(document.getElementById("light-mode").value);
    const res = await api("/api/light", "POST", {
      enabled: lightEnabled,
      mode: lightEnabled ? modeVal : 0,
      brightness: Number(document.getElementById("light-brightness").value),
      speed: Number(document.getElementById("light-speed").value),
      direction: Number(document.getElementById("light-direction").value),
      color: hexToRgb(document.getElementById("light-color").value),
      rainbow: document.getElementById("light-rainbow").checked,
    });
    if (!res.ok || res.mode !== "hardware") {
      formatWriteResult(lightEnabled ? "灯效更新" : "关闭背光", res);
    } else {
      formatWriteResult(lightEnabled ? (silent ? "灯效实时同步" : "灯效更新") : "关闭背光", res);
    }
  } catch (err) {
    showFeedback(`灯效同步失败：${err.message}`, "error");
  } finally {
    lightSyncInFlight = false;
    if (lightSyncPending) {
      const nextSilent = lightPendingSilent;
      lightSyncPending = false;
      lightPendingSilent = true;
      await sendLightUpdate({ silent: nextSilent });
    }
  }
}

function scheduleLightHotReload(delayMs = 120) {
  if (!lightEnabled) return;
  if (lightDebounceTimer) {
    clearTimeout(lightDebounceTimer);
    lightDebounceTimer = null;
  }
  if (delayMs <= 0) {
    void sendLightUpdate({ silent: true });
    return;
  }
  lightDebounceTimer = setTimeout(() => {
    lightDebounceTimer = null;
    void sendLightUpdate({ silent: true });
  }, delayMs);
}

document.querySelectorAll(".swatch:not(.perkey-swatch)").forEach((sw) => {
  sw.onclick = () => {
    document.getElementById("light-color").value = sw.dataset.color;
    renderKeyboard();
    scheduleLightHotReload(0);
  };
});
document.querySelectorAll(".perkey-swatch").forEach((sw) => {
  sw.onclick = () => {
    document.getElementById("perkey-color").value = sw.dataset.color;
  };
});

document.getElementById("light-mode").onchange = () => {
  renderKeyboard();
  scheduleLightHotReload(0);
};
document.getElementById("light-color").oninput = () => {
  renderKeyboard();
  scheduleLightHotReload(120);
};
document.getElementById("light-color").onchange = () => scheduleLightHotReload(0);
document.getElementById("light-rainbow").onchange = () => {
  renderKeyboard();
  scheduleLightHotReload(0);
};
document.getElementById("light-brightness").oninput = (e) => {
  document.getElementById("val-brightness").textContent = e.target.value;
  renderKeyboard();
  scheduleLightHotReload(120);
};
document.getElementById("light-brightness").onchange = () => scheduleLightHotReload(0);
document.getElementById("light-speed").oninput = (e) => {
  document.getElementById("val-speed").textContent = e.target.value;
  scheduleLightHotReload(120);
};
document.getElementById("light-speed").onchange = () => scheduleLightHotReload(0);
document.getElementById("light-direction").onchange = () => scheduleLightHotReload(0);

document.getElementById("light-enabled").onchange = async (e) => {
  if (lightDebounceTimer) {
    clearTimeout(lightDebounceTimer);
    lightDebounceTimer = null;
  }
  lightEnabled = e.target.checked;
  syncLightUiState();
  await sendLightUpdate({ silent: false });
};

document.getElementById("btn-apply-light").onclick = async () => {
  if (lightDebounceTimer) {
    clearTimeout(lightDebounceTimer);
    lightDebounceTimer = null;
  }
  await sendLightUpdate({ silent: false });
};

document.getElementById("btn-perkey-fill").onclick = () => {
  const rgb = hexToRgb(document.getElementById("perkey-color").value);
  for (const k of layoutData.keys) perKeyColors[k.key_index] = rgb;
  renderKeyboard();
  showFeedback("已填充全部 82 个按键预览，点击“写入单键灯色”生效。");
};
document.getElementById("btn-perkey-clear").onclick = () => {
  for (const k of layoutData.keys) perKeyColors[k.key_index] = [0, 0, 0];
  renderKeyboard();
  showFeedback("已清空全部按键预览，点击“写入单键灯色”生效。");
};
document.getElementById("btn-apply-perkey").onclick = async () => {
  formatWriteResult("单键灯色写入", await api("/api/per-key", "POST", { colors: perKeyColors }));
};

document.getElementById("remap-layer").onchange = () => {
  const layer = document.getElementById("remap-layer").value;
  document.getElementById("staged-count").textContent =
    `当前层已暂存 ${Object.keys(stagedKeymap[layer]).length} 项`;
  updateStageHeader();
  renderKeyboard();
};
document.getElementById("btn-stage-remap").onclick = () => {
  if (!selectedKey) return showFeedback("请先在上方键盘图中点击一个按键。", "error");
  const layer = document.getElementById("remap-layer").value;
  if (layer === "fn" && selectedKey.fnlayer_disable) {
    return showFeedback(`${selectedKey.desc} 禁止在 Fn 层修改。`, "error");
  }
  const custom = document.getElementById("remap-custom").value.trim();
  const target = custom || document.getElementById("remap-target").value;
  stagedKeymap[layer][selectedKey.key_index] = target;
  document.getElementById("staged-count").textContent =
    `当前层已暂存 ${Object.keys(stagedKeymap[layer]).length} 项`;
  renderKeyboard();
  showFeedback(`已暂存 ${layer === "fn" ? "Fn 层" : "基础层"}：${selectedKey.desc} → ${target}`);
};
document.getElementById("btn-clear-remap").onclick = () => {
  const layer = document.getElementById("remap-layer").value;
  stagedKeymap[layer] = {};
  document.getElementById("staged-count").textContent = "当前层已暂存 0 项";
  renderKeyboard();
  showFeedback(`已清空 ${layer === "fn" ? "Fn 层" : "基础层"} 暂存。`);
};
document.getElementById("btn-apply-keymap").onclick = async () => {
  const layer = document.getElementById("remap-layer").value;
  formatWriteResult("按键映射写入", await api("/api/keymap", "POST", { layer, mappings: stagedKeymap[layer] }));
};

document.getElementById("btn-add-macro-step").onclick = () => {
  macroSteps.push({ type: "key", code: 4, pressed: true, delay_ms: 20 }, { type: "key", code: 4, pressed: false, delay_ms: 20 });
  renderMacroBuilder();
};
document.getElementById("btn-add-single-step").onclick = () => {
  macroSteps.push({ type: "key", code: 4, pressed: true, delay_ms: 20 });
  renderMacroBuilder();
};
document.getElementById("macro-json").onchange = () => {
  try {
    const parsed = JSON.parse(document.getElementById("macro-json").value);
    if (Array.isArray(parsed)) {
      macroSteps = parsed;
      renderMacroBuilder();
    }
  } catch {
    showFeedback("宏 JSON 格式无效，请检查语法。", "error");
  }
};
document.getElementById("btn-apply-macro").onclick = async () => {
  formatWriteResult("宏写入", await api("/api/macro", "POST", {
    macro_id: Number(document.getElementById("macro-id").value),
    steps: macroSteps,
  }));
};

document.getElementById("btn-apply-settings").onclick = async () => {
  const res = await api("/api/settings", "POST", {
    debounce: Number(document.getElementById("sys-debounce").value),
    sleep_minutes: Number(document.getElementById("sys-sleep").value),
    win_lock: document.getElementById("sys-winlock").checked,
    os_mode: document.getElementById("sys-osmode").value,
  });
  if (res.system_mode) {
    renderSystemModePill(res.system_mode);
    renderKeyboard();
  }
  formatWriteResult("系统设置保存", res);
};

document.getElementById("sys-osmode").onchange = async () => {
  const res = await api("/api/settings", "POST", {
    debounce: Number(document.getElementById("sys-debounce").value),
    sleep_minutes: Number(document.getElementById("sys-sleep").value),
    win_lock: document.getElementById("sys-winlock").checked,
    os_mode: document.getElementById("sys-osmode").value,
  });
  if (res.system_mode) {
    renderSystemModePill(res.system_mode);
    renderKeyboard();
  }
};

document.getElementById("btn-export-profile").onclick = async (e) => {
  if (!isTauriApp() && backendMode !== "webhid") return;
  e.preventDefault();
  try {
    const profile = await api("/api/profile");
    const blob = new Blob([JSON.stringify(profile, null, 2) + "\n"], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "peripheral-profile.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showFeedback("已导出配置文件 peripheral-profile.json");
  } catch (err) {
    showFeedback(`导出失败：${err.message}`, "error");
  }
};

document.getElementById("btn-import-profile").onclick = () => {
  document.getElementById("import-file").click();
};
document.getElementById("import-file").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const profile = JSON.parse(await file.text());
    formatWriteResult("配置导入", await api("/api/profile/import", "POST", profile));
  } catch (err) {
    showFeedback(`导入失败：${err.message}`, "error");
  }
};

document.getElementById("btn-reset-light").onclick = async () => {
  if (!window.confirm("确定要恢复出厂默认灯效参数吗？")) return;
  if (lightDebounceTimer) {
    clearTimeout(lightDebounceTimer);
    lightDebounceTimer = null;
  }
  lightEnabled = true;
  const res = await api("/api/reset", "POST", {});
  if (res.lighting) applyLightingControls(res.lighting);
  syncLightUiState();
  formatWriteResult("恢复默认灯效", res);
};

document.getElementById("btn-copy-udev").onclick = async () => {
  const cmd = "sudo bash scripts/install_linux_rules.sh";
  try {
    await navigator.clipboard.writeText(cmd);
    showFeedback(`已复制命令：${cmd}`);
  } catch {
    showFeedback(`请手动运行：${cmd}`);
  }
};

document.getElementById("battery-pill").onclick = async () => {
  const bat = await api("/api/battery?refresh=1");
  renderBatteryPill(bat, lastConnectionMode);
  if (bat.available) {
    showFeedback(`当前键盘电量：${bat.level}%${bat.charging ? "（充电中）" : ""}`, "ok", bat);
  } else {
    showFeedback(`暂无法读取电量：${bat.reason || "请确认 2.4G 已连接"}`, "error", bat);
  }
};

setInterval(async () => {
  if (document.hidden) return;
  try {
    const bat = await api("/api/battery");
    renderBatteryPill(bat, lastConnectionMode);
  } catch {
    // Ignore transient polling errors
  }
}, 30000);

function appendInspectorLog(line) {
  const box = document.getElementById("insp-log-box");
  if (!box) return;
  if (box.textContent === "等待设备事件…") box.textContent = "";
  box.textContent = `${line}\n${box.textContent}`.slice(0, 6000);
}

if (webhidRegistry) {
  webhidRegistry.onInspectorInput((evt) => {
    appendInspectorLog(`[IN ${evt.ts}] id=${evt.reportId} (${evt.length}B): ${evt.hex}`);
  });
}

async function connectViaWebHid(allowAny = true) {
  if (!webhidRegistry || !webhidRegistry.isSupported()) {
    return showFeedback("当前浏览器不支持 WebHID，请使用桌面版 Chrome 或 Edge（HTTPS / localhost）。", "error");
  }
  try {
    const drv = await webhidRegistry.requestAndConnect({ allowAny });
    if (!drv) return;
    backendMode = "webhid";
    await refreshAppState();
    const name = drv.device?.productName || "HID 键盘";
    const vid = (drv.device?.vendorId || 0).toString(16).toUpperCase().padStart(4, "0");
    const pid = (drv.device?.productId || 0).toString(16).toUpperCase().padStart(4, "0");
    if (drv.id === "generic_hid") {
      showFeedback(
        `已连接 ${name} (${vid}:${pid})，暂未匹配已知改键/调光协议，已进入通用 HID 探测模式。`,
        "error"
      );
    } else {
      showFeedback(`已自动识别为 ${drv.label}（${drv.probeDetail || "协议匹配"}）· ${name}`);
    }
  } catch (err) {
    showFeedback(`WebHID 连接失败：${err.message}`, "error");
  }
}

document.getElementById("btn-webhid-connect").onclick = () => connectViaWebHid(true);
document.getElementById("btn-webhid-any").onclick = () => connectViaWebHid(true);

document.getElementById("btn-import-via-json").onclick = () => {
  document.getElementById("via-json-file").click();
};
document.getElementById("via-json-file").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file || !webhidRegistry) return;
  try {
    const raw = JSON.parse(await file.text());
    const parsed = webhidRegistry.importViaJson(raw);
    backendMode = "webhid";
    await refreshAppState();
    showFeedback(`已导入 VIA 配列：${parsed.device.name} (${parsed.keys.length} 键)`);
  } catch (err) {
    showFeedback(`VIA JSON 解析失败：${err.message}`, "error");
  }
};

document.getElementById("btn-insp-send").onclick = async () => {
  if (!webhidRegistry || !webhidRegistry.activeInspector) {
    return showFeedback("请先点击“连接键盘”或“探测任意 HID 键盘”授权设备。", "error");
  }
  try {
    const res = await webhidRegistry.activeInspector.sendRawReport({
      reportType: document.getElementById("insp-type").value,
      reportId: Number(document.getElementById("insp-report-id").value || 0),
      hexData: document.getElementById("insp-hex").value,
    });
    appendInspectorLog(`[OUT ${res.reportType}] id=${res.reportId} (${res.length}B): ${res.hex}`);
  } catch (err) {
    showFeedback(`报文发送失败：${err.message}`, "error");
  }
};

document.getElementById("btn-insp-clear").onclick = () => {
  document.getElementById("insp-log-box").textContent = "等待设备事件…";
};

// ===== Mouse WebHID Panel =====
const mouseRegistry =
  window.KbdPlatform && window.KbdPlatform.MouseRegistry
    ? new window.KbdPlatform.MouseRegistry()
    : null;
const MOUSE_BTN_NAMES = {
  0: "左键",
  1: "右键",
  2: "中键滚轮",
  3: "后退侧键",
  4: "前进侧键",
  5: "DPI 键",
};
const MOUSE_MODE_LABELS = {
  lp: "常规 / LP",
  hp: "高性能 HP",
  competitive: "竞技模式",
};
let selectedMouseBtn = 0;
let mouseHydrating = false;
const mouseDebouncer =
  window.KbdPlatform && window.KbdPlatform.SingleFlightDebouncer
    ? new window.KbdPlatform.SingleFlightDebouncer(
        async () => {
          if (!mouseRegistry || !mouseRegistry.activeDriver) return;
          await mouseRegistry.applyConfig(mouseRegistry.config, { diffOnly: true });
          updateMouseTelemetryStrip();
        },
        {
          delayMs: 220,
          onError: (err) => showFeedback(`鼠标参数实时写入失败：${err.message}`, "error"),
        }
      )
    : null;

function scheduleMouseHotReload(delayMs = 220) {
  if (mouseHydrating || !mouseRegistry || !mouseRegistry.activeDriver || !mouseDebouncer) return;
  const liveBox = document.getElementById("mouse-live-apply");
  if (!liveBox || !liveBox.checked) return;
  mouseDebouncer.schedule(undefined, delayMs);
}

function updateMouseTelemetryStrip() {
  if (!mouseRegistry) return;
  const cfg = mouseRegistry.config;
  const activeStage = cfg.dpiStages?.[cfg.activeDpiIndex] || { x: 800, y: 800, color: "#00ff00" };
  const dpiTxt = cfg.enableXY && activeStage.x !== activeStage.y
    ? `${activeStage.x}/${activeStage.y} DPI`
    : `${activeStage.x} DPI`;
  document.getElementById("mouse-summary-dpi").textContent = dpiTxt;
  document.getElementById("mouse-summary-poll").textContent = `${cfg.pollingRate || 1000} Hz`;
  document.getElementById("mouse-summary-mode").textContent = MOUSE_MODE_LABELS[cfg.sensorMode] || "高性能 HP";
  const ledDot = document.getElementById("mouse-dpi-led-dot");
  if (ledDot) ledDot.setAttribute("fill", activeStage.color || "#00ff00");
}

function setPillGroupActive(containerId, attrName, valueStr) {
  const box = document.getElementById(containerId);
  if (!box) return;
  box.querySelectorAll(".pill-option").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset[attrName] === String(valueStr));
  });
}

function getActiveCodecMaxDpi() {
  const codecSel = document.getElementById("mouse-sensor-codec")?.value || "auto";
  const resolved = codecSel === "auto" ? mouseRegistry?.config?.detectedCodec || "paw3311" : codecSel;
  return resolved === "paw3311" ? 26000 : 30000;
}

function formatMouseBindingLabel(binding) {
  const actions = window.KbdPlatform?.MouseDrivers?.CompxHelpers?.MOUSE_BUTTON_ACTIONS || {};
  const mediaMap = window.KbdPlatform?.MouseDrivers?.CompxHelpers?.MEDIA_USAGES || {};
  if (!binding) return "禁用按键";
  if (typeof binding === "string") return actions[binding]?.label || binding;
  if (binding.type === "preset") return actions[binding.key]?.label || binding.key;
  if (binding.type === "fire") return `连点 ${binding.count || 2}次 (${binding.delayMs || 40}ms)`;
  if (binding.type === "macro") {
    const rep = binding.repeatMode === 254 ? "按住循环" : binding.repeatMode === 255 ? "切换循环" : `${binding.repeatMode || 1}次`;
    return `宏 ${(binding.macroIndex ?? 0) + 1} · ${rep}`;
  }
  if (binding.type === "media") return mediaMap[binding.usage] || binding.label || "多媒体";
  if (binding.type === "combo") return binding.label || "键盘组合键";
  if (binding.type === "raw") {
    const hex = (binding.bytes || []).map((b) => b.toString(16).padStart(2, "0")).join(" ");
    return `原厂预设 (${hex})`;
  }
  return "自定义功能";
}

function renderMouseDpiRows() {
  if (!mouseRegistry) return;
  const cfg = mouseRegistry.config;
  const count = Math.max(1, Math.min(8, Number(document.getElementById("mouse-dpi-count").value || cfg.dpiCount)));
  cfg.dpiCount = count;
  if (cfg.activeDpiIndex >= count) cfg.activeDpiIndex = count - 1;
  const maxDpi = getActiveCodecMaxDpi();
  const independentXY = document.getElementById("mouse-xy-independent").checked;
  cfg.enableXY = independentXY;

  const activeSel = document.getElementById("mouse-active-dpi");
  activeSel.innerHTML = "";
  for (let i = 0; i < count; i++) {
    const st = cfg.dpiStages[i] || { x: 800, y: 800, color: "#00ff00" };
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = independentXY && st.x !== st.y
      ? `档位 ${i + 1} (${st.x}/${st.y} DPI)`
      : `档位 ${i + 1} (${st.x} DPI)`;
    activeSel.appendChild(opt);
  }
  activeSel.value = String(cfg.activeDpiIndex);

  const list = document.getElementById("mouse-dpi-list");
  list.innerHTML = "";
  for (let i = 0; i < count; i++) {
    const st = cfg.dpiStages[i] || { x: 800, y: 800, color: "#00ff00" };
    const row = document.createElement("div");
    row.className = "dpi-row" + (i === cfg.activeDpiIndex ? " is-active" : "");

    const colorInp = document.createElement("input");
    colorInp.type = "color";
    colorInp.value = st.color || "#00ff00";
    colorInp.title = `档位 ${i + 1} DPI 指示灯颜色`;
    colorInp.onchange = () => {
      st.color = colorInp.value;
      updateMouseTelemetryStrip();
      scheduleMouseHotReload();
    };

    const badge = document.createElement("span");
    badge.className = "dpi-badge";
    badge.textContent = i === cfg.activeDpiIndex ? `● 档位 ${i + 1}` : `档位 ${i + 1}`;

    const xTag = document.createElement("span");
    xTag.className = "dpi-axis-tag";
    xTag.textContent = independentXY ? "X" : "";

    const sliderX = document.createElement("input");
    sliderX.type = "range";
    sliderX.min = "50";
    sliderX.max = String(maxDpi);
    sliderX.step = "50";
    sliderX.value = String(Math.min(maxDpi, st.x || 800));

    const numX = document.createElement("input");
    numX.type = "number";
    numX.min = "50";
    numX.max = String(maxDpi);
    numX.step = "50";
    numX.value = String(Math.min(maxDpi, st.x || 800));
    numX.style.width = "84px";

    const updateX = (rawVal, triggerHot) => {
      const v = Math.max(50, Math.min(maxDpi, Math.round((Number(rawVal) || 800) / 50) * 50));
      st.x = v;
      if (!independentXY) st.y = v;
      sliderX.value = String(v);
      numX.value = String(v);
      activeSel.options[i].textContent = independentXY && st.x !== st.y
        ? `档位 ${i + 1} (${st.x}/${st.y} DPI)`
        : `档位 ${i + 1} (${v} DPI)`;
      updateMouseTelemetryStrip();
      if (triggerHot) scheduleMouseHotReload();
    };
    sliderX.oninput = () => updateX(sliderX.value, false);
    sliderX.onchange = () => updateX(sliderX.value, true);
    numX.onchange = () => updateX(numX.value, true);

    const actBtn = document.createElement("button");
    actBtn.type = "button";
    actBtn.className = "btn compact-btn";
    actBtn.textContent = i === cfg.activeDpiIndex ? "已激活" : "设为当前";
    actBtn.onclick = () => {
      cfg.activeDpiIndex = i;
      renderMouseDpiRows();
      updateMouseTelemetryStrip();
      scheduleMouseHotReload(80);
    };

    row.append(colorInp, badge, xTag, sliderX, numX, actBtn);

    if (independentXY) {
      const yWrap = document.createElement("div");
      yWrap.className = "dpi-xy-subrow";
      const yTag = document.createElement("span");
      yTag.className = "dpi-axis-tag";
      yTag.textContent = "Y";
      const sliderY = document.createElement("input");
      sliderY.type = "range";
      sliderY.min = "50";
      sliderY.max = String(maxDpi);
      sliderY.step = "50";
      sliderY.value = String(Math.min(maxDpi, st.y || st.x || 800));
      const numY = document.createElement("input");
      numY.type = "number";
      numY.min = "50";
      numY.max = String(maxDpi);
      numY.step = "50";
      numY.value = String(Math.min(maxDpi, st.y || st.x || 800));
      numY.style.width = "84px";

      const updateY = (rawVal, triggerHot) => {
        const v = Math.max(50, Math.min(maxDpi, Math.round((Number(rawVal) || 800) / 50) * 50));
        st.y = v;
        sliderY.value = String(v);
        numY.value = String(v);
        activeSel.options[i].textContent = `档位 ${i + 1} (${st.x}/${st.y} DPI)`;
        updateMouseTelemetryStrip();
        if (triggerHot) scheduleMouseHotReload();
      };
      sliderY.oninput = () => updateY(sliderY.value, false);
      sliderY.onchange = () => updateY(sliderY.value, true);
      numY.onchange = () => updateY(numY.value, true);
      yWrap.append(yTag, sliderY, numY);
      row.appendChild(yWrap);
    }
    list.appendChild(row);
  }
  updateMouseTelemetryStrip();
}

function syncMouseButtonEditorFromSlot(btnIdx) {
  if (!mouseRegistry) return;
  const binding = mouseRegistry.config.buttons?.[btnIdx] || { type: "preset", key: "LEFT" };
  const catSel = document.getElementById("mouse-btn-category");
  const cat = binding.type === "raw" ? "preset" : binding.type || "preset";
  catSel.value = cat;

  document.getElementById("mouse-btn-action").hidden = cat !== "preset";
  document.getElementById("mouse-btn-fire-group").hidden = cat !== "fire";
  document.getElementById("mouse-btn-combo-group").hidden = cat !== "combo";
  document.getElementById("mouse-btn-media-group").hidden = cat !== "media";
  document.getElementById("mouse-btn-macro-group").hidden = cat !== "macro";

  if (cat === "preset" && binding.key) {
    document.getElementById("mouse-btn-action").value = binding.key;
  } else if (cat === "fire") {
    document.getElementById("mouse-fire-count").value = String(binding.count || 3);
    document.getElementById("mouse-fire-delay").value = String(binding.delayMs || 40);
  } else if (cat === "combo") {
    document.getElementById("mouse-combo-input").value = binding.label || "";
  } else if (cat === "media" && binding.usage) {
    document.getElementById("mouse-media-select").value = String(binding.usage);
  } else if (cat === "macro") {
    document.getElementById("mouse-bind-macro-slot").value = String(binding.macroIndex ?? 0);
    document.getElementById("mouse-bind-macro-repeat").value = String(binding.repeatMode ?? 254);
  }
}

function renderMouseMacroSteps() {
  if (!mouseRegistry) return;
  const slot = Number(document.getElementById("mouse-macro-slot").value || 0);
  const macro = mouseRegistry.config.macros?.[slot] || { name: `Macro ${slot + 1}`, steps: [] };
  mouseRegistry.config.macros = mouseRegistry.config.macros || {};
  mouseRegistry.config.macros[slot] = macro;
  document.getElementById("mouse-macro-name").value = macro.name || `Macro ${slot + 1}`;

  const box = document.getElementById("mouse-macro-steps");
  box.innerHTML = "";
  if (!macro.steps.length) {
    box.innerHTML = '<div class="muted-note" style="padding:12px">暂无宏步骤，请点击上方按钮添加鼠标点击或键盘按键。</div>';
    return;
  }
  macro.steps.forEach((step, idx) => {
    const row = document.createElement("div");
    row.className = "macro-row";
    const num = document.createElement("span");
    num.className = "macro-idx";
    num.textContent = `#${idx + 1}`;

    const kindSel = document.createElement("select");
    kindSel.innerHTML = '<option value="mouse">鼠标键</option><option value="key">键盘键</option>';
    kindSel.value = step.kind === "mouse" ? "mouse" : "key";
    kindSel.onchange = () => {
      step.kind = kindSel.value;
      step.code = step.kind === "mouse" ? 1 : 4;
      renderMouseMacroSteps();
    };

    const actSel = document.createElement("select");
    actSel.innerHTML = '<option value="down">按下</option><option value="up">抬起</option>';
    actSel.value = step.action === "up" ? "up" : "down";
    actSel.onchange = () => { step.action = actSel.value; };

    const codeSel = document.createElement("select");
    if (step.kind === "mouse") {
      codeSel.innerHTML = '<option value="1">左键</option><option value="2">右键</option><option value="4">中键</option><option value="8">后退</option><option value="16">前进</option>';
      codeSel.value = String(step.code || 1);
      codeSel.onchange = () => { step.code = Number(codeSel.value); };
    } else {
      for (const [label, code] of Object.entries(window.KbdPlatform?.Keycodes?.HID_KEY_NAME_TO_CODE || { A: 4, SPACE: 44, ENTER: 40 })) {
        const opt = document.createElement("option");
        opt.value = String(code);
        opt.textContent = label;
        codeSel.appendChild(opt);
      }
      codeSel.value = String(step.code || 4);
      codeSel.onchange = () => { step.code = Number(codeSel.value); };
    }

    const delayInp = document.createElement("input");
    delayInp.type = "number";
    delayInp.min = "0";
    delayInp.max = "65535";
    delayInp.value = String(step.delayMs ?? 20);
    delayInp.style.width = "76px";
    delayInp.onchange = () => { step.delayMs = Math.max(0, Math.min(65535, Number(delayInp.value) || 0)); };

    const msLabel = document.createElement("span");
    msLabel.className = "muted-note";
    msLabel.textContent = "ms";

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn danger compact-btn";
    delBtn.textContent = "删除";
    delBtn.onclick = () => {
      macro.steps.splice(idx, 1);
      renderMouseMacroSteps();
    };

    row.append(num, kindSel, actSel, codeSel, delayInp, msLabel, delBtn);
    box.appendChild(row);
  });
}

function syncMouseFormFromConfig() {
  if (!mouseRegistry) return;
  mouseHydrating = true;
  try {
    const cfg = mouseRegistry.config;
    document.getElementById("mouse-polling").value = String(cfg.pollingRate || 1000);
    setPillGroupActive("mouse-polling-pills", "poll", cfg.pollingRate || 1000);

    document.getElementById("mouse-dpi-count").value = String(cfg.dpiCount || 4);
    document.getElementById("mouse-sensor-codec").value = cfg.sensorCodec || "auto";
    document.getElementById("mouse-xy-independent").checked = Boolean(cfg.enableXY);

    setPillGroupActive("mouse-perf-mode", "perf", cfg.sensorMode || "hp");
    document.getElementById("mouse-lod").value = String(cfg.lodMm || 1);
    setPillGroupActive("mouse-lod-pills", "lod", cfg.lodMm || 1);

    const deb = cfg.debounceMs ?? 8;
    document.getElementById("mouse-debounce").value = String(deb);
    document.getElementById("mouse-debounce-val").textContent = String(deb);
    setPillGroupActive("mouse-debounce-presets", "deb", deb);

    const sleepSel = document.getElementById("mouse-sleep");
    const targetSleep = String(cfg.sleepSeconds || 60);
    if (!Array.from(sleepSel.options).some((o) => o.value === targetSleep)) {
      const opt = document.createElement("option");
      opt.value = targetSleep;
      opt.textContent = `${targetSleep} 秒`;
      sleepSel.appendChild(opt);
    }
    sleepSel.value = targetSleep;

    document.getElementById("mouse-deep-sleep").value = String(cfg.deepSleepVal ?? 6);
    document.getElementById("mouse-motionsync").checked = Boolean(cfg.motionSync);
    document.getElementById("mouse-anglesnap").checked = Boolean(cfg.angleSnap);
    document.getElementById("mouse-ripple").checked = Boolean(cfg.rippleControl);
    document.getElementById("mouse-led-off-moving").checked = Boolean(cfg.ledOffMoving);

    document.getElementById("mouse-dpiled-mode").value = String(cfg.dpiLed?.mode ?? 1);
    document.getElementById("mouse-dpiled-bri").value = String(cfg.dpiLed?.brightness ?? 128);
    document.getElementById("mouse-dpiled-speed").value = String(cfg.dpiLed?.speed ?? 3);

    setPillGroupActive("mouse-profile-slots", "slot", mouseRegistry.profileSlot || 0);
    renderMouseDpiRows();
    selectMouseButton(selectedMouseBtn);
    renderMouseMacroSteps();
  } finally {
    mouseHydrating = false;
  }
}

function renderMouseButtonSummary() {
  const box = document.getElementById("mouse-btn-summary");
  if (!box || !mouseRegistry) return;
  box.innerHTML = "";
  for (let i = 0; i < 6; i++) {
    const actLabel = formatMouseBindingLabel(mouseRegistry.config.buttons?.[i]);
    const card = document.createElement("button");
    card.type = "button";
    card.className = "mouse-btn-card" + (selectedMouseBtn === i ? " is-selected" : "");
    card.innerHTML = `<span class="mouse-btn-card-name">${MOUSE_BTN_NAMES[i]}</span><span class="mouse-btn-card-act">${actLabel}</span>`;
    card.onclick = () => selectMouseButton(i);
    box.appendChild(card);
  }
}

function selectMouseButton(btnIdx) {
  selectedMouseBtn = btnIdx;
  document.querySelectorAll(".mouse-zone").forEach((el) => {
    el.classList.toggle("is-selected", Number(el.dataset.mouseBtn) === btnIdx);
  });
  document.getElementById("mouse-selected-btn").textContent = MOUSE_BTN_NAMES[btnIdx] || `按键 ${btnIdx}`;
  syncMouseButtonEditorFromSlot(btnIdx);
  renderMouseButtonSummary();
}

async function refreshMouseStatus() {
  if (!mouseRegistry) return;
  const st = await mouseRegistry.getStatus();
  const pill = document.getElementById("mouse-status-pill");
  const batPill = document.getElementById("mouse-battery-pill");
  const fwPill = document.getElementById("mouse-fw-pill");
  if (st.connected) {
    pill.className = "status-pill is-ok";
    pill.textContent = `${st.driverLabel} · ${st.productName} (${st.vidPid})`;
  } else {
    pill.className = "status-pill is-warn";
    pill.textContent = "未连接鼠标（预览模式）";
  }
  if (st.deviceInfo && st.deviceInfo.fwMain) {
    fwPill.hidden = false;
    fwPill.textContent = st.deviceInfo.fwSub
      ? `FW ${st.deviceInfo.fwMain} / ${st.deviceInfo.fwSub}`
      : `FW ${st.deviceInfo.fwMain}`;
  } else {
    fwPill.hidden = true;
  }
  if (st.battery && st.battery.available) {
    batPill.hidden = false;
    const volt = st.battery.voltageV ? ` · ${st.battery.voltageV}V` : "";
    batPill.textContent = st.battery.charging
      ? `鼠标 ${st.battery.level}% 充电中${volt}`
      : `鼠标 ${st.battery.level}%${volt}`;
  } else {
    batPill.hidden = true;
  }
  if (activeDevice === "mouse") {
    const titleEl = document.getElementById("brand-title");
    const subEl = document.getElementById("brand-sub");
    if (titleEl) titleEl.textContent = st.connected ? st.productName : "通用鼠标驱动";
    if (subEl) subEl.textContent = st.connected ? `${st.driverLabel} · WebHID` : "Compx 游戏鼠标 · 通用 HID 鼠标";
  }
}

async function initMousePanel() {
  if (!mouseRegistry) return;
  const actSel = document.getElementById("mouse-btn-action");
  const actions = window.KbdPlatform?.MouseDrivers?.CompxHelpers?.MOUSE_BUTTON_ACTIONS || {};
  actSel.innerHTML = "";
  for (const [k, v] of Object.entries(actions)) {
    const opt = document.createElement("option");
    opt.value = k;
    opt.textContent = v.label;
    actSel.appendChild(opt);
  }

  const mediaSel = document.getElementById("mouse-media-select");
  const mediaMap = window.KbdPlatform?.MouseDrivers?.CompxHelpers?.MEDIA_USAGES || {};
  mediaSel.innerHTML = "";
  for (const [usage, label] of Object.entries(mediaMap)) {
    const opt = document.createElement("option");
    opt.value = usage;
    opt.textContent = label;
    mediaSel.appendChild(opt);
  }

  const codecSel = document.getElementById("mouse-sensor-codec");
  if (codecSel && mouseRegistry.getAvailableCodecs) {
    codecSel.innerHTML = '<option value="auto">传感器编码：自动识别</option>';
    for (const c of mouseRegistry.getAvailableCodecs()) {
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = c.label;
      codecSel.appendChild(opt);
    }
  }

  const hostOs = navigator.userAgent.toLowerCase().includes("linux") ? "Linux" : "Other";
  const mGuide = document.getElementById("mouse-linux-guide");
  if (mGuide) mGuide.hidden = hostOs !== "Linux";

  mouseRegistry.onDeviceStatusChanged(async () => {
    if (!mouseRegistry.activeDriver) return;
    await mouseRegistry.readConfig().catch(() => null);
    syncMouseFormFromConfig();
    await refreshMouseStatus();
  });

  await mouseRegistry.autoReconnect().catch(() => null);
  if (mouseRegistry.activeDriver?.getCapabilities?.().readConfig) {
    await mouseRegistry.readConfig().catch(() => null);
  }
  syncMouseFormFromConfig();
  await refreshMouseStatus();
}

document.querySelectorAll("#device-switcher .dev-switch-btn").forEach((btn) => {
  btn.onclick = () => switchDevice(btn.dataset.device);
});
document.querySelectorAll("#mouse-tabs .mouse-seg-btn").forEach((btn) => {
  btn.onclick = () => switchMouseTab(btn.dataset.mouseTab);
});

document.querySelectorAll(".mouse-zone").forEach((el) => {
  el.onclick = () => selectMouseButton(Number(el.dataset.mouseBtn));
  el.onkeydown = (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      selectMouseButton(Number(el.dataset.mouseBtn));
    }
  };
});

document.getElementById("mouse-polling-pills").addEventListener("click", (e) => {
  const btn = e.target.closest(".pill-option");
  if (!btn || !mouseRegistry) return;
  const poll = Number(btn.dataset.poll);
  mouseRegistry.config.pollingRate = poll;
  document.getElementById("mouse-polling").value = String(poll);
  setPillGroupActive("mouse-polling-pills", "poll", poll);
  updateMouseTelemetryStrip();
  scheduleMouseHotReload(80);
});

document.getElementById("mouse-perf-mode").addEventListener("click", (e) => {
  const btn = e.target.closest(".pill-option");
  if (!btn || !mouseRegistry) return;
  mouseRegistry.config.sensorMode = btn.dataset.perf;
  setPillGroupActive("mouse-perf-mode", "perf", btn.dataset.perf);
  updateMouseTelemetryStrip();
  scheduleMouseHotReload(80);
});

document.getElementById("mouse-lod-pills").addEventListener("click", (e) => {
  const btn = e.target.closest(".pill-option");
  if (!btn || !mouseRegistry) return;
  const lod = Number(btn.dataset.lod);
  mouseRegistry.config.lodMm = lod;
  document.getElementById("mouse-lod").value = String(lod);
  setPillGroupActive("mouse-lod-pills", "lod", lod);
  scheduleMouseHotReload(80);
});

document.getElementById("mouse-debounce").oninput = (e) => {
  const v = Number(e.target.value);
  document.getElementById("mouse-debounce-val").textContent = String(v);
  setPillGroupActive("mouse-debounce-presets", "deb", v);
  if (mouseRegistry) mouseRegistry.config.debounceMs = v;
};
document.getElementById("mouse-debounce").onchange = () => scheduleMouseHotReload();
document.getElementById("mouse-debounce-presets").addEventListener("click", (e) => {
  const btn = e.target.closest(".pill-option");
  if (!btn || !mouseRegistry) return;
  const v = Number(btn.dataset.deb);
  mouseRegistry.config.debounceMs = v;
  document.getElementById("mouse-debounce").value = String(v);
  document.getElementById("mouse-debounce-val").textContent = String(v);
  setPillGroupActive("mouse-debounce-presets", "deb", v);
  scheduleMouseHotReload(80);
});

document.getElementById("mouse-dpi-count").onchange = () => {
  renderMouseDpiRows();
  scheduleMouseHotReload();
};
document.getElementById("mouse-active-dpi").onchange = (e) => {
  if (!mouseRegistry) return;
  mouseRegistry.config.activeDpiIndex = Number(e.target.value);
  renderMouseDpiRows();
  scheduleMouseHotReload(80);
};
document.getElementById("mouse-xy-independent").onchange = () => {
  renderMouseDpiRows();
  scheduleMouseHotReload();
};
document.getElementById("mouse-sensor-codec").onchange = async (e) => {
  if (!mouseRegistry) return;
  mouseRegistry.config.sensorCodec = e.target.value;
  if (mouseRegistry.activeDriver?.getCapabilities?.().readConfig) {
    await mouseRegistry.readConfig().catch(() => null);
    syncMouseFormFromConfig();
  } else {
    renderMouseDpiRows();
  }
};

["mouse-sleep", "mouse-deep-sleep", "mouse-motionsync", "mouse-anglesnap", "mouse-ripple", "mouse-led-off-moving", "mouse-dpiled-mode", "mouse-dpiled-bri", "mouse-dpiled-speed"].forEach((id) => {
  document.getElementById(id).onchange = () => {
    if (!mouseRegistry) return;
    const cfg = mouseRegistry.config;
    cfg.sleepSeconds = Number(document.getElementById("mouse-sleep").value);
    cfg.deepSleepVal = Number(document.getElementById("mouse-deep-sleep").value);
    cfg.motionSync = document.getElementById("mouse-motionsync").checked;
    cfg.angleSnap = document.getElementById("mouse-anglesnap").checked;
    cfg.rippleControl = document.getElementById("mouse-ripple").checked;
    cfg.ledOffMoving = document.getElementById("mouse-led-off-moving").checked;
    cfg.dpiLed = {
      ...cfg.dpiLed,
      mode: Number(document.getElementById("mouse-dpiled-mode").value),
      brightness: Number(document.getElementById("mouse-dpiled-bri").value),
      speed: Number(document.getElementById("mouse-dpiled-speed").value),
    };
    scheduleMouseHotReload();
  };
});

document.getElementById("mouse-btn-category").onchange = (e) => {
  const cat = e.target.value;
  document.getElementById("mouse-btn-action").hidden = cat !== "preset";
  document.getElementById("mouse-btn-fire-group").hidden = cat !== "fire";
  document.getElementById("mouse-btn-combo-group").hidden = cat !== "combo";
  document.getElementById("mouse-btn-media-group").hidden = cat !== "media";
  document.getElementById("mouse-btn-macro-group").hidden = cat !== "macro";
};

document.getElementById("btn-mouse-stage-btn").onclick = () => {
  if (!mouseRegistry) return;
  const cat = document.getElementById("mouse-btn-category").value;
  let nextBinding;
  if (cat === "preset") {
    nextBinding = { type: "preset", key: document.getElementById("mouse-btn-action").value };
  } else if (cat === "fire") {
    nextBinding = {
      type: "fire",
      count: Math.max(2, Math.min(255, Number(document.getElementById("mouse-fire-count").value) || 3)),
      delayMs: Math.max(5, Math.min(255, Number(document.getElementById("mouse-fire-delay").value) || 40)),
    };
  } else if (cat === "combo") {
    const rawCombo = document.getElementById("mouse-combo-input").value.trim();
    const parsed = window.KbdPlatform?.Keycodes?.parseKeyTarget?.(rawCombo);
    if (!parsed || parsed.kind === "none") {
      return showFeedback("请输入有效按键或组合键，如 CTRL+C、ALT+TAB、F5。", "error");
    }
    nextBinding = {
      type: "combo",
      modMask: parsed.mod_mask || 0,
      keycode: parsed.code || 0,
      label: rawCombo.toUpperCase(),
    };
  } else if (cat === "media") {
    const usage = Number(document.getElementById("mouse-media-select").value);
    const mediaMap = window.KbdPlatform?.MouseDrivers?.CompxHelpers?.MEDIA_USAGES || {};
    nextBinding = { type: "media", usage, label: mediaMap[usage] || "多媒体" };
  } else if (cat === "macro") {
    nextBinding = {
      type: "macro",
      macroIndex: Number(document.getElementById("mouse-bind-macro-slot").value) || 0,
      repeatMode: Number(document.getElementById("mouse-bind-macro-repeat").value) || 254,
    };
  }
  mouseRegistry.config.buttons = mouseRegistry.config.buttons || {};
  mouseRegistry.config.buttons[selectedMouseBtn] = nextBinding;
  renderMouseButtonSummary();
  showFeedback(`已更新鼠标按键：${MOUSE_BTN_NAMES[selectedMouseBtn]} → ${formatMouseBindingLabel(nextBinding)}`);
  scheduleMouseHotReload(80);
};

document.getElementById("mouse-macro-slot").onchange = () => renderMouseMacroSteps();
document.getElementById("mouse-macro-name").onchange = (e) => {
  if (!mouseRegistry) return;
  const slot = Number(document.getElementById("mouse-macro-slot").value || 0);
  mouseRegistry.config.macros[slot].name = e.target.value.trim() || `Macro ${slot + 1}`;
};
document.getElementById("btn-mouse-macro-add-mouse").onclick = () => {
  if (!mouseRegistry) return;
  const slot = Number(document.getElementById("mouse-macro-slot").value || 0);
  mouseRegistry.config.macros[slot].steps.push(
    { kind: "mouse", action: "down", code: 1, delayMs: 20 },
    { kind: "mouse", action: "up", code: 1, delayMs: 20 }
  );
  renderMouseMacroSteps();
};
document.getElementById("btn-mouse-macro-add-key").onclick = () => {
  if (!mouseRegistry) return;
  const slot = Number(document.getElementById("mouse-macro-slot").value || 0);
  mouseRegistry.config.macros[slot].steps.push(
    { kind: "key", action: "down", code: 4, delayMs: 20 },
    { kind: "key", action: "up", code: 4, delayMs: 20 }
  );
  renderMouseMacroSteps();
};
document.getElementById("btn-mouse-macro-clear").onclick = () => {
  if (!mouseRegistry) return;
  const slot = Number(document.getElementById("mouse-macro-slot").value || 0);
  mouseRegistry.config.macros[slot].steps = [];
  renderMouseMacroSteps();
};
document.getElementById("btn-mouse-macro-read").onclick = async () => {
  if (!mouseRegistry) return;
  const slot = Number(document.getElementById("mouse-macro-slot").value || 0);
  try {
    await mouseRegistry.readMacro(slot);
    renderMouseMacroSteps();
    showFeedback(`已从鼠标读取宏槽位 ${slot + 1}。`);
  } catch (err) {
    showFeedback(`读取鼠标宏失败：${err.message}`, "error");
  }
};
document.getElementById("btn-mouse-macro-write").onclick = async () => {
  if (!mouseRegistry) return;
  const slot = Number(document.getElementById("mouse-macro-slot").value || 0);
  const macro = mouseRegistry.config.macros?.[slot];
  try {
    const res = await mouseRegistry.writeMacro(slot, macro);
    showFeedback(
      res.mode === "mock"
        ? `已暂存宏槽位 ${slot + 1}（未连接鼠标）`
        : `宏槽位 ${slot + 1} 写入成功 (${res.stepCount} 步, ${res.packet_count} 包)`
    );
  } catch (err) {
    showFeedback(`写入鼠标宏失败：${err.message}`, "error");
  }
};

document.getElementById("mouse-profile-slots").addEventListener("click", async (e) => {
  const btn = e.target.closest(".pill-option");
  if (!btn || !mouseRegistry) return;
  const slot = Number(btn.dataset.slot);
  try {
    await mouseRegistry.switchProfileSlot(slot);
    syncMouseFormFromConfig();
    showFeedback(`已切换到配置方案 ${slot + 1}。`);
  } catch (err) {
    showFeedback(`切换配置方案失败：${err.message}`, "error");
  }
});

document.getElementById("btn-mouse-export").onclick = () => {
  if (!mouseRegistry) return;
  const data = mouseRegistry.exportProfile();
  const blob = new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `mouse-profile-slot${mouseRegistry.profileSlot + 1}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showFeedback(`已导出 ${a.download}`);
};
document.getElementById("btn-mouse-import").onclick = () => {
  document.getElementById("mouse-import-file").click();
};
document.getElementById("mouse-import-file").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file || !mouseRegistry) return;
  try {
    const raw = JSON.parse(await file.text());
    await mouseRegistry.importProfile(raw);
    syncMouseFormFromConfig();
    showFeedback("已导入鼠标配置并应用。");
  } catch (err) {
    showFeedback(`导入鼠标配置失败：${err.message}`, "error");
  }
};
document.getElementById("btn-mouse-factory-reset").onclick = async () => {
  if (!mouseRegistry || !window.confirm("确定向鼠标发送硬件恢复出厂指令 (cmd 0x09) 吗？")) return;
  try {
    await mouseRegistry.factoryReset();
    syncMouseFormFromConfig();
    showFeedback("鼠标已执行硬件恢复出厂设置。");
  } catch (err) {
    showFeedback(`硬件恢复出厂失败：${err.message}`, "error");
  }
};

document.getElementById("mouse-battery-pill").onclick = async () => {
  await refreshMouseStatus();
  const txt = document.getElementById("mouse-battery-pill").textContent;
  showFeedback(`已刷新鼠标状态：${txt}`);
};

async function connectMouseWebHid() {
  if (!mouseRegistry) return;
  try {
    const drv = await mouseRegistry.requestAndConnect({ allowAny: true });
    if (!drv) return;
    if (drv.getCapabilities?.().readConfig) await mouseRegistry.readConfig().catch(() => null);
    syncMouseFormFromConfig();
    await refreshMouseStatus();
    const name = drv.device?.productName || "HID 鼠标";
    const vid = (drv.device?.vendorId || 0).toString(16).toUpperCase().padStart(4, "0");
    const pid = (drv.device?.productId || 0).toString(16).toUpperCase().padStart(4, "0");
    if (drv.id === "generic_mouse") {
      showFeedback(
        `已连接 ${name} (${vid}:${pid})，暂未匹配已知鼠标写入协议，已进入通用模式（支持实时测回报率）。`,
        "error"
      );
    } else {
      const codec = mouseRegistry.config?.detectedCodec?.toUpperCase() || "";
      const codecPart = codec ? ` · ${codec}` : "";
      showFeedback(`已自动识别为 ${drv.label}（${drv.probeDetail || "协议匹配"}${codecPart}）· ${name}`);
    }
  } catch (err) {
    showFeedback(`连接鼠标失败：${err.message}`, "error");
  }
}

document.getElementById("btn-mouse-connect").onclick = () => connectMouseWebHid();
document.getElementById("btn-mouse-any").onclick = () => connectMouseWebHid();

document.getElementById("btn-mouse-read").onclick = async () => {
  if (!mouseRegistry || !mouseRegistry.activeDriver) {
    return showFeedback("请先点击“连接鼠标 (WebHID)”。", "error");
  }
  try {
    const cfg = await mouseRegistry.readConfig();
    if (!cfg) return showFeedback("当前通用鼠标不支持读取板载配置。", "error");
    syncMouseFormFromConfig();
    await refreshMouseStatus();
    showFeedback("已从鼠标读取当前板载配置。");
  } catch (err) {
    showFeedback(`读取鼠标配置失败：${err.message}`, "error");
  }
};

document.getElementById("btn-mouse-apply").onclick = async () => {
  if (!mouseRegistry) return;
  try {
    const res = await mouseRegistry.applyConfig(mouseRegistry.config, { diffOnly: false });
    if (res.mode === "hardware") {
      showFeedback(`鼠标配置写入成功 (${res.driver}, ${res.packet_count} 包)`, "ok", res);
    } else {
      showFeedback(res.note || "已保存至本地浏览器预览", "ok", res);
    }
  } catch (err) {
    showFeedback(`写入鼠标配置失败：${err.message}`, "error");
  }
};

document.getElementById("btn-mouse-reset").onclick = async () => {
  if (!mouseRegistry || !window.confirm("确定恢复鼠标默认参数吗？")) return;
  const res = await mouseRegistry.resetConfig();
  syncMouseFormFromConfig();
  showFeedback(res.mode === "hardware" ? "已恢复鼠标默认参数并写入。" : "已恢复默认参数预览。", "ok", res);
};

// Live mouse polling rate tester
let hzEvents = [];
let hzPeak = 0;
const hzPad = document.getElementById("mouse-hz-pad");
if (hzPad) {
  hzPad.addEventListener("pointermove", (e) => {
    const now = performance.now();
    const batch = e.getCoalescedEvents ? e.getCoalescedEvents().length : 1;
    for (let i = 0; i < batch; i++) hzEvents.push(now);
    const cutoff = now - 500;
    while (hzEvents.length && hzEvents[0] < cutoff) hzEvents.shift();
    if (hzEvents.length >= 4) {
      const spanMs = Math.max(20, now - hzEvents[0]);
      const hz = Math.round((hzEvents.length / spanMs) * 1000);
      hzPeak = Math.max(hzPeak, hz);
      document.getElementById("mouse-hz-now").textContent = `${hz} Hz`;
      document.getElementById("mouse-hz-peak").textContent = `${hzPeak} Hz`;
    }
  });
}
document.getElementById("btn-mouse-hz-reset").onclick = () => {
  hzEvents = [];
  hzPeak = 0;
  document.getElementById("mouse-hz-now").textContent = "0 Hz";
  document.getElementById("mouse-hz-peak").textContent = "0 Hz";
};

init();
