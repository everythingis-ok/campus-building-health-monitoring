# FS-Hi3861 建筑监测固件

适配本机 `D:\hi3861SDK\src` 的 OpenHarmony LiteOS-M / hispark_pegasus 工程和华清远见 FS-Hi3861 完整底板。已使用本机 RISC-V 工具链完成编译、链接和打包；实物接线、烧录和传感器测量仍需按指南验收。

## 从哪里开始

- [完整实现、接线、测量和操作指南](../docs/实现与操作指南.md)
- [逐步烧录指南](烧录指南.md)
- [通信协议](../docs/通信协议.md)
- [验证记录](../docs/验证记录.md)

手机端使用 DevEco Studio + OpenHarmony API 12；本目录固件运行于 Hi3861 的 LiteOS-M。两者共用 OpenHarmony 技术体系，但 HAP 和 MCU 镜像的工具链、格式和部署对象不同。使用 DevEco Studio 编辑本工程，在其 Terminal 调用下列脚本编译南向代码，再使用厂家 BurnTool 烧录。

## 接线摘要

所有模块共地，外部 I²C 和模拟信号采用 3.3V 电平。FS-Hi3861 本工程使用 **GPIO9 = I2C0 SCL，GPIO10 = I2C0 SDA**。请按底板丝印中对应的 GPIO 引出端接线，不按排针序号猜测。

| 模块 | 7位地址 | 接法 |
|---|---|---|
| MPU6050 倾角 | 0x68 | VCC→3.3V，GND→GND，SCL→GPIO9，SDA→GPIO10，AD0→GND |
| MPU6050 振动 | 0x69 | 同上，AD0→3.3V；INT、XDA、XCL 不接 |
| ADS1115 | 0x48 | VDD→3.3V，GND→GND，SCL→GPIO9，SDA→GPIO10，ADDR→GND，A0→拉杆滑动端 |
| 无源电位计拉杆 | 无 | 两个固定端接3.3V/GND，滑动端接ADS A0；先用万用表识别端子 |
| SHT20 | 0x40 | 完整底板上已有，检查底板相应接口/跳线已接通 |
| PCF8574 声光 | 0x21 | 完整底板上已有，P1蜂鸣器、P2 LED；本机BSP为低电平有效 |
| 可选电池检测 | ADS A1 | 默认关闭；启用前按完整指南安装分压回路 |

ADS 的 ±4.096V 是 ADC 量程配置，**3.3V 供电时 A0/A1 仍不得输入5V或直接输入锂电池电压**。若拉杆模块有独立供电/0~5V输出，应先核对型号并加合适调理电路，不能套用无源三线接法。

## 配置与编译

先编辑 [board_config.h](board_config.h)：Wi-Fi、设备编号、控制密钥、实际行程及电压端点、裂缝初始宽度、张开方向；电池检测完成接线后再启用。

在工作目录的 PowerShell / DevEco Studio Terminal 执行：

```powershell
Set-Location 'D:\work\projects\Campus Building Health Monitoring'
& '.\BuildingMonitor\firmware\build_firmware.ps1'
```

其他安装位置：

```powershell
& '.\BuildingMonitor\firmware\build_firmware.ps1' `
  -SdkRoot 'D:\hi3861SDK' `
  -ToolsRoot 'D:\work\projects\Campus Building Health Monitoring\app\DevTools_Hi3861V100_v1.0'
```

脚本将源文件复制到 SDK 的 `applications/sample/wifi-iot/app/building_monitor`，用 SDK 自带 `hb` 构建 `wifiiot_hispark_pegasus@hisilicon`，临时隔离会被 SDK 自动全链接的旧示例库，结束后恢复原应用列表、原配置和旧示例库。输出位于 `../output/firmware/`，烧录选择 **Hi3861_wifiiot_app_allinone.bin**。不要把 `.out` 或手机 HAP 当作全片镜像。

`-InstallOnly` 是保留 SDK 应用选择的高级集成选项，不执行编译和旧库隔离。一般使用上述完整构建命令即可；手动集成时必须清理旧示例构建缓存，避免其启动函数与本程序同时访问 I²C。

## 实现入口

| 文件 | 作用 |
|---|---|
| `board_config.h` | 板型、联网、测量换算与电池配置 |
| `hi3861_main.c` | 独立采集/联网/HTTP任务；MPU、ADS、SHT、声光；60帧缓存 |
| `monitor_core.c/.h` | 基线、角度归一化、连续确认/恢复、联合预警、CRC |
| `BUILD.gn` | 本机SDK构建目标 |
| `build_firmware.ps1` | 安装源文件、隔离旧应用、编译并收集镜像 |
| `burn.py`、`烧录.bat` | 定位镜像并打开厂家烧录GUI，不自行发送烧录协议 |

MPU按100Hz采样，约1秒一窗，输出倾角、去重力后的动态加速度RMS及峰值。ADS读取A0，SHT20验证CRC；网络连接失败不会阻止采集和声光报警。开机需要显式设置安装基线，基线保存在RAM，断电重设。连续3窗确认超限，连续5窗恢复或降级；无效传感器不能作为正常恢复证据。

| 指标（变化绝对值，振动除外） | 关注 | 预警 | 紧急 |
|---|---:|---:|---:|
| 裂缝位移 | 0.5mm | 1.0mm | 2.0mm |
| 最大俯仰/横滚偏差 | 1° | 3° | 5° |
| 动态振动RMS | 0.05g | 0.15g | 0.30g |
| 温度变化 | 2°C | 5°C | 8°C |
| 湿度变化 | 5%RH | 10%RH | 20%RH |

裂缝或倾角已关注，且 `|ΔT|≥5°C` 或 `|ΔRH|≥10%RH`，连续3窗形成多维联合预警。上述阈值用于模型演示，实际建筑需按现场专业确定。

## 联网接口与启动检查

串口115200，复位后查找 `[BM] BM-001 http://<IP>:8080 boot=...`；采集日志应持续递增，全部传感器有效时 `valid=31`。`baseline=0` 表示待标定。首次开机等待约5~10秒静止后，由手机请求基线。

- GET `/api/v1/telemetry?after=0&boot=`：真实采样与设备状态。
- POST `/api/v1/calibrate`：稳定条件满足时返回202，然后观察基线版本更新。
- POST `/api/v1/alarm-test`：5秒声光测试。
- POST都需 `X-BM-Token`，与 `BM_CONTROL_TOKEN` 一致；401检查密钥，409检查传感器及静止条件。

请在 [完整指南](../docs/实现与操作指南.md) 中完成拉杆换算和安装基线两个不同步骤，再进行真实测量。
