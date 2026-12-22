# 系统架构与插件扩展设计

本平台采用分层插件架构，新增键盘、鼠标协议或光学传感器编解码器只需新增独立模块并自注册，无需修改核心调度逻辑或 UI 控制层。

## 分层架构图

```mermaid
flowchart TB
    UI["视图与交互层 (index.html / app.js)"]
    Facade["门面调度层 (DriverRegistry / MouseRegistry)"]
    Core["核心模式基础设施 (runtime_utils / hid_driver_base / plugin_manager / sensor_codecs)"]
    Plugins["设备驱动插件 (sonix_hfd / via_qmk / generic_hid / mouse_compx / mouse_generic)"]
    Catalog["声明式设备目录 (devices/index.json + profiles)"]

    UI --> Facade
    Facade --> Core
    Plugins --> Core
    Facade --> Catalog
```

## 核心设计模式

| 模块 | 设计模式 | 职责说明 |
| :--- | :--- | :--- |
| [hid_driver_base.js](file:///home/qiuyuan/vscode/keybord/betop_kbd/static/core/hid_driver_base.js) | 适配器 + 模板方法 | `HidTransport` 统一封装 WebHID 连接、命令串行队列、报文匹配等待与 Output/Feature 传输；`BaseKeyboardDriver` / `BaseMouseDriver` 规范生命周期与能力描述 (`getCapabilities()`)。 |
| [plugin_manager.js](file:///home/qiuyuan/vscode/keybord/betop_kbd/static/core/plugin_manager.js) | 插件注册表 + 评分工厂 | `DriverPluginManager` 收集自注册驱动的 WebHID Filters，并通过 `matches()` 与 `score()` 自动选择最匹配的接口与驱动实例。 |
| [sensor_codecs.js](file:///home/qiuyuan/vscode/keybord/betop_kbd/static/core/sensor_codecs.js) | 策略模式 (Strategy) | `SensorCodecRegistry` 管理 `Paw3311Codec`、`Paw3395Codec`、`Pmw3370Codec` 等 DPI 编解码策略，支持自动识别与动态扩展新传感器。 |
| [runtime_utils.js](file:///home/qiuyuan/vscode/keybord/betop_kbd/static/core/runtime_utils.js) | 观察者 + 仓储 + 单飞防抖 | `EventBus` 提供事件总线；`ProfileStore` 管理设备隔离与多槽位持久化；`SingleFlightDebouncer` 统一键盘与鼠标热重载防并发写入。 |
| [driver_registry.js](file:///home/qiuyuan/vscode/keybord/betop_kbd/static/core/driver_registry.js) / [mouse_registry.js](file:///home/qiuyuan/vscode/keybord/betop_kbd/static/core/mouse_registry.js) | 门面模式 (Facade) | 为 UI 提供统一会话、状态、配置读写与宏管理接口，内部委托给插件管理器与设备目录。 |

## 如何零侵入扩展新设备

### 1. 新增键盘或鼠标驱动插件
1. 在 `betop_kbd/static/drivers/` 下新建文件，继承 `BaseKeyboardDriver` 或 `BaseMouseDriver`。
2. 实现静态插件元信息（`id`、`priority`、`filters`、`matches(device, profile)`、`score(device, profile)`）与设备读写方法。
3. 文件末尾调用 `driverPluginManager.register(YourDriver)`，并在 `index.html` 引入该 `<script>`（若已有标准 VID/PID，可在 `devices/index.json` 中补充声明）。

### 2. 新增光学传感器 DPI 编解码策略
1. 构造实现 `{ id, label, minDpi, maxDpi, step, encodeStage(x, y), decodeStage(bytes4), matchScore(...) }` 的策略对象。
2. 调用 `sensorCodecs.register(YourCodec)`，鼠标 UI 下拉框与驱动编码将自动识别并生效。
