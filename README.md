# Open HID Hub · 开源跨平台键鼠驱动控制台

面向有线与 2.4G 机械键盘、游戏鼠标的跨平台开源配置工具，提供浏览器 WebHID 控制台、原生 Tauri v2 桌面客户端（Linux / Windows / macOS）以及零依赖 Python CLI 与本地服务。

在线控制台（GitHub Pages）：https://wenfer.github.io/open-hid-hub/ （使用桌面版 Chrome / Edge 打开即可通过 WebHID 直连设备）

## 功能特性

- 浏览器免安装驱动（WebHID）：支持直接在 Chrome / Edge 中连接键鼠（可托管至 GitHub Pages），内置可插拔驱动：
  1. Sonix / HFD 键盘驱动（`open_hid_hub/static/drivers/sonix_hfd.js`）：适配 Sonix / HFD 方案有线（`0xFF13`）与 2.4G（`0xFF60`）三模键盘，支持 2.4G 实时电量读取；
  2. VIA / QMK 键盘驱动（`open_hid_hub/static/drivers/via_qmk.js`）：适配标准 VIA 有线/无线键盘，支持导入官方 `via.json` 配列、读写多层键位与 RGB Matrix 调光；
  3. Compx 游戏鼠标驱动（`open_hid_hub/static/drivers/mouse_compx.js`）：适配 `0x373B` / `0x3554` 等 Compx 方案无线/有线鼠标，支持 1–8 档 DPI（独立 X/Y 轴、PAW3311/3395/3950）、125–8000 Hz 回报率、0.7/1/2 mm LOD、防抖、休眠、宏编辑、固件版本与电池电压读取；
  4. 通用 HID 探测器与鼠标回报率测速（`generic_hid.js` / `mouse_generic.js`）：支持探测任意有线/无线键鼠的 HID 接口与原始报文收发，并提供浏览器实时指针回报率测速。
- 可视化控制台：物理布局画布动态适配不同键盘配列，支持 20 种灯效（含背光开关与参数热重载）、单键 RGB 上色、多层改键、宏编辑、5 档防抖延迟与配置 JSON 导入导出。
- 跨平台原生客户端 (Tauri v2 + Rust)：一套前端界面同时驱动 Linux（原生 `/dev/hidraw`）、Windows 与 macOS（`hidapi`），并提供开箱即用的 Linux `.deb` 安装包。
- Linux 系统集成：自动部署非 root `udev` 权限规则（涵盖键盘与 Compx 鼠标）与 `hid_apple fnmode=2` 修复配置（解决 2.4G 下 F1–F12/Fn 错乱）。
- 相关文档：[USB & 2.4G HID 通信协议文档](docs/PROTOCOL.md) · [系统架构与插件扩展设计](docs/ARCHITECTURE.md)

### 扩展适配更多设备
- VIA / QMK 键盘：在网页「HID 探测」页点击导入 VIA JSON 配列即可适配。
- Sonix / HFD 键盘：在 `open_hid_hub/static/devices/` 新增对应配列 JSON 并在 `index.json` 注册。
- 新增驱动或传感器：继承 `BaseKeyboardDriver` / `BaseMouseDriver` 并向 `driverPluginManager` 自注册，详见 [架构设计文档](docs/ARCHITECTURE.md)。

## 快速开始

### 1. 检测键盘状态
```bash
python3 -m open_hid_hub detect
```

### 2. 安装 Linux 权限规则与 Fn 修复（一次性）
```bash
sudo bash scripts/install_linux_rules.sh
```

### 3. CLI 常用命令（加 `--dry-run` 可安全预览报文）
```bash
# 设置灯效（模式 11，亮度 5，速度 3，橙色）
python3 -m open_hid_hub light --mode 11 --brightness 5 --speed 3 --color '#FF8000' --dry-run

# 单键 RGB
python3 -m open_hid_hub per-key --all '#102030' --set ESC='#FF0000' --dry-run

# 基础层 / Fn 层改键
python3 -m open_hid_hub remap --layer fn --key F1 --to MEDIA_PREV --dry-run

# 防抖档位 (1..5) 与休眠时间
python3 -m open_hid_hub settings --debounce 1 --sleep 10 --dry-run
```

### 4. 启动本地 Web 配置界面
```bash
python3 -m open_hid_hub serve --port 8765
# 浏览器打开 http://127.0.0.1:8765
```

## 跨平台原生桌面客户端 (Tauri v2 + Rust，支持 Linux / Windows / macOS)

`desktop/` 目录提供与 Web 界面共享同一套 UI 的原生桌面客户端（Linux 走原生 `/dev/hidraw`，Windows 与 macOS 走 `hidapi`）：

```bash
cd desktop
npm install
npm run build:deb   # Linux 下直接打包 .deb（自动附带 udev 与 hid_apple fnmode=2 规则）
```

- **Linux**：安装生成的 `.deb` 包后自动配置 `udev` 非 root 权限与 `hid_apple fnmode=2`（无需手动执行安装脚本）。
- **Windows**：免装驱动，可直接通过 GitHub Actions（[.github/workflows/release.yml](.github/workflows/release.yml)）构建 `.msi` / `.exe`。
- **macOS**：构建 `.dmg` 后首次运行请在「系统设置 → 隐私与安全性 → 输入监控」中允许应用访问 HID 设备。

## 运行测试
```bash
python3 -m unittest discover -s tests -v
cargo test --manifest-path desktop/src-tauri/Cargo.toml
```
