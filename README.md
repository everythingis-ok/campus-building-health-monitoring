# 校园建筑健康状态监测与预警系统

Campus Building Health Monitoring · BuildingMonitor 1.2.1

基于 **Hi3861 + OpenHarmony + Node.js / SQLite** 的校园建筑健康监测项目，覆盖传感采集、本地声光告警、手机与 Web 数据展示，以及告警接单、处置、归档和企业微信超时催办。

## 介绍视频与 PPT

大文件统一保存在本仓库的 Release 附件中，下载原文件无需安装 Git LFS。

| 材料 | 下载 |
| --- | --- |
| 作品功能演示视频（MP4，约 92.4 MiB） | [下载介绍视频](https://github.com/everythingis-ok/campus-building-health-monitoring/releases/download/v1.2.1/project-demo.mp4) |
| 答辩汇报 PPT（PPTX，约 99.3 MiB） | [下载介绍 PPT](https://github.com/everythingis-ok/campus-building-health-monitoring/releases/download/v1.2.1/project-presentation.pptx) |

也可进入 [Release 页面](https://github.com/everythingis-ok/campus-building-health-monitoring/releases/tag/v1.2.1) 查看全部附件与文件校验值。附件仅使用英文文件名，内容与原始中文文件完全一致。

## 主要功能

- **多维度采集**：裂缝位移、倾角、振动、温湿度，结合有效性判断、安装基线与连续超限确认。
- **现场预警**：Hi3861 端独立运行采集与分级声光告警。
- **手机端**：OpenHarmony / ArkTS 应用，提供实时数据、历史曲线、告警详情、统计和本地台账。
- **云端协同**：Node.js 后台与 Web 管理界面，支持多端事件同步、权限范围、接单与处置记录。
- **通知与催办**：APP / Web 通知及企业微信机器人超时催办。

## 仓库结构

```text
AppScope/              OpenHarmony 应用配置与公共资源
entry/src/main/ets/    ArkTS 页面、服务与数据存储
firmware/             Hi3861 固件、传感驱动、核心算法和构建脚本
cloud/                Node.js / SQLite 后台、Web、桥接器和部署脚本
docs/                 实现指南、通信协议、验证记录与答辩技术解析
tools/                固件核心和服务验证工具
hvigor/               OpenHarmony 构建配置
PROJECT-NOTES.md      原始 1.2.1 交付说明与历史记录
```

## 启动与构建

### 云端 / Web

安装 **Node.js 24 或更新的兼容版本**，在仓库根目录运行：

```powershell
.\cloud\start-local.ps1
```

浏览器打开 `http://127.0.0.1:8787`。首次生成的管理员凭据保存在本机 `cloud/data/local-access.txt`，该目录已从版本管理中排除。

后台测试：

```powershell
cd cloud
npm test
```

部署和设备转发配置见 [cloud/README.md](cloud/README.md)。桥接配置应从 `cloud/bridge.config.example.json` 复制为 `cloud/bridge.config.json`，再填入自己的服务地址和令牌。

### OpenHarmony 手机端

使用 DevEco Studio 打开仓库根目录，安装匹配的 OpenHarmony SDK。当前工程配置为 compile / target API 22、compatible API 12；同步依赖并配置设备签名后构建 `entry`。本机 SDK 路径、签名私钥和构建缓存不随仓库提供。

### Hi3861 固件

在 `firmware/board_config.h` 中设置自己的 Wi-Fi、设备控制令牌及硬件标定参数，准备匹配的 Hi3861 SDK 和工具链，再按 [固件说明](firmware/README.md) 与 [烧录指南](firmware/烧录指南.md) 构建烧录。

上传副本中的 Wi-Fi 和板端控制令牌已替换为占位值；原始工程保持原样。

## 项目文档

- [实现与操作指南](docs/实现与操作指南.md)
- [通信协议](docs/通信协议.md)
- [原始交付与验证索引](PROJECT-NOTES.md)
- [项目深度技术解析（HTML，下载后用浏览器打开）](docs/项目深度技术解析.html)
- [答辩追问与核心代码讲解（HTML）](docs/答辩追问与核心代码讲解.html)
- [主机验证工具](tools/README.md)

文档中的部署记录和实机验收记录对应原始交付时间；仓库上传不代表重新进行了硬件验收。开发工具安装目录、运行数据库、实际凭据与生成产物未纳入源码仓库。
