# 主机验证复现

2026-11-04 新增云端版本的完整构建、测试与部署命令见 [cloud/README.md](../cloud/README.md)。本工程当前目录为 `BuildingMonitor1.0`；下方早期示例中的 `BuildingMonitor` 应替换为该目录。核心测试需增加 `-DBM_ENABLE_CRACK=1 -DBM_ENABLE_TILT=1 -DBM_ENABLE_VIB=1` 以验证完整硬件配置。`check_services.cjs` 现使用本机完整 OpenHarmony API12 声明，可通过 `BM_OHOS_API_DIR` 指定 `ets/api` 目录。

这些工具验证固件核心逻辑及手机服务的数据库行为，不打包进HAP，也不向真实开发板发送数据。它们不能代替ArkTS/ArkUI编译、烧录和实物精度验收。

以下命令均在工作目录 `D:\work\projects\Campus Building Health Monitoring` 的PowerShell执行。

## 1. 固件核心C测试

需要GCC，当前机器的MinGW位置如下：

```powershell
New-Item -ItemType Directory -Force '.\BuildingMonitor\tmp' | Out-Null
& 'C:\Program Files\mingw64\bin\gcc.exe' -std=c99 -Wall -Wextra -Werror `
  -IBuildingMonitor\firmware `
  BuildingMonitor\tools\test_core.c BuildingMonitor\firmware\monitor_core.c `
  -lm -o BuildingMonitor\tmp\test_core.exe
if ($LASTEXITCODE -ne 0) { throw 'C compile failed' }
& '.\BuildingMonitor\tmp\test_core.exe'
```

测试真实 `monitor_core.c`：阈值边界、负方向位移、独立连续确认、升级、恢复、失效打断计数、基线、SHT20 CRC、角度跨界、atan2各象限及多维联合。不链接硬件驱动。

## 2. 手机服务 + SQLite集成测试

需要Node24（或支持内置 `node:sqlite` 的Node版本）和TypeScript5.6.3。测试将读取真实的 `entry/src/main/ets/service/*.ets`，去掉TS类型后执行，用Node内置SQLite实现RDB适配。数据库位于 `tmp/host/monitor-test.db`，每次测试会重建**这个测试数据库**，不触碰手机数据。

```powershell
Set-Location '.\BuildingMonitor\tools'
npm.cmd ci
node .\verify.cjs
Set-Location '..\..'
```

已经安装依赖时直接运行：

```powershell
& 'C:\Users\seora\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe' `
  '.\BuildingMonitor\tools\verify.cjs'
```

覆盖：协议拒绝、设备地址校验、真实SQL建表/保存/查询、补传去重、事件状态转换和必填项、快照与历史安装位置、重新打开数据库后的处置与游标持久化、真实统计、基线隔离、采样保留策略、写队列顺序以及失败后恢复。

此测试不调用OpenHarmony网络栈，不会自动与开发板建立连接。

## 3. 服务层TS接口类型检查

`check_services.cjs`把服务文件复制到 `tmp/typecheck` 以TypeScript检查，对照OpenHarmony 5.0（API12发行版）的HTTP/RDB声明；UIAbilityContext用了最小声明shim，`skipLibCheck=true`。**不检查ArkTS语言限制、ArkUI语法、EntryAbility或HAP打包。**

首次运行若没有声明文件，在网络可用时下载官方版本：

```powershell
$taskSdkDecl = '.\BuildingMonitor\tmp\sdk'
New-Item -ItemType Directory -Force $taskSdkDecl | Out-Null
$taskApiBase = 'https://raw.githubusercontent.com/openharmony/interface_sdk-js/OpenHarmony-5.0.0-Release/api'
foreach ($taskName in @('@ohos.net.http.d.ts','@ohos.data.relationalStore.d.ts','@ohos.base.d.ts')) {
  Invoke-WebRequest -Uri "$taskApiBase/$taskName" -OutFile (Join-Path $taskSdkDecl $taskName)
}
node '.\BuildingMonitor\tools\check_services.cjs'
```

当前工作目录已经有这些声明，可直接用上面的node命令。声明保存在被忽略的tmp下，换机器需重下。主机检查通过后，仍需在DevEco Studio用真正的OpenHarmony SDK构建手机应用。

## 4. 真正的板端构建

```powershell
& '.\BuildingMonitor\firmware\build_firmware.ps1'
```

这一步使用实际Hi3861交叉工具链编译、链接并打包，不是主机模拟。构建日志、map和镜像收集在 `BuildingMonitor/output/firmware`。后续下载/上电/测量需要实物，见 [详细指南](../docs/实现与操作指南.md)。
