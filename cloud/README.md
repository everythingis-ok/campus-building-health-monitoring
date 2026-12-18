# 当前云端版本：1.2.1（API 22 APP 与即时群消息更新）

2026-11-05 19:54：现场 BM-001 网关现已实际运行，持续经公网 HTTPS 上传；APP 云端与网页实时数据验证通过。Windows 登录自启动与状态查询脚本为 `tools/start_gateway.ps1`，私有配置不放入工程。详情见 [预警详情与实时上云修复记录](../修复记录-预警详情与实时上云.md)。当前板端尚未标定，结构指标按实际状态显示待基线标定。

2026-11-05 公网部署已完成：Web、APP 和现场转发程序统一使用 **https://154.8.173.152**。服务器配置了 Let's Encrypt 受信任 IP 证书和 Caddy 自动续期，TCP 443 已放行。原有数据和账号保留；不再需要 SSH 通道。部署与验证详情见 [公网部署记录](../部署记录-公网IP与HTTPS.md)。下文关于“仅回环地址访问”“需要域名”的段落为此前状态及旧版操作说明。

企业微信新预警及超时催办现使用群机器人 Webhook。预警与紧急事件创建时发送，静默时段的普通预警延后发送；接单或指标恢复后，尚未发送的群消息会取消。完整设置见 [企业微信群机器人与服务器配置](企业微信与服务器配置.md)。下面的 1.2.0 / 1.1.0 描述保留作历史记录，其中“逐人自建应用消息”已暂停。

OpenHarmony APP 已使用本机 API 22 SDK 编译，首屏为云端登录；管理员、物业、后勤、保卫处和校领导按云端角色显示对应入口。预警及紧急通知在 APP 前台显示弹窗，并保留系统通知和云端收件箱。工程构建使用 `tools/build_hap.ps1`，会自动把 `local.properties` 指向项目内的 API 22 SDK 映射。HAP 未签名，安装前需配置设备签名。

当前服务器只监听 `127.0.0.1:8787`，管理员 Web 可通过 SSH 通道打开。没有域名或受信任的 HTTPS / 私有网络接入时，手机不能直接连接该公网服务器；可先让手机和本机云端服务处于同一局域网联调。APP 完全退出后，现有本地通知机制不能保证后台即时唤醒，重新打开后会补取消息。

本次新增完整分级推送、超时企业微信催办、认领人/终端同步、转派、实时监测、统计Excel导出、人员/台账/规则管理。先阅读 [企业微信与服务器配置](企业微信与服务器配置.md) 与 [交付说明](../交付说明-1.2.0.md)。

以下为1.1.0历史说明。特别是后勤推送最低等级已改为预警，校领导只收日汇总，APP前台同步已改为长轮询加1秒后备轮询；本次实际HAP构建SDK为22、兼容与目标为12。

---

# 校园建筑云端监测与协同

本目录提供可部署的 Node.js 服务、Web 管理页面、SQLite 统一数据库，以及现场 HTTP 转发程序。配套手机端是本工程的 OpenHarmony API 12 APP。当前版本通过普通 Wi-Fi 上云，不依赖 5G 或 IoTDA。可以部署到华为云 ECS；后续需要时再扩展 IoTDA 接入。

## 运行结构

```text
Hi3861 采集与独立声光报警
    ⇅ 局域网 HTTP（现有接口 + 新增裂缝命令）
现场转发程序 bridge.mjs（常开电脑或网关）
    ⇅ HTTPS 主动出站上传、查询命令、回传执行结果
云端服务 / SQLite / Web 管理页面
    ⇅ HTTPS
多台 OpenHarmony APP / 浏览器
```

云服务器不能直接访问手机热点里的 `10.x.x.x` 地址。现场转发程序必须运行在能访问开发板的同一局域网，不能只把它放到 ECS 上。云端、现场转发程序均须持续运行；关闭现场电脑后，云端设备状态会变为离线，开发板仍继续本地监测。

## 本机启动

要求 Node.js 22.17+，推荐 Node.js 24 LTS。服务使用 Node 内置 SQLite，无第三方运行时依赖，无需 npm install。Node 22 部分版本会显示内置 SQLite 的 ExperimentalWarning；当前使用 API 已通过本机测试。

在项目根目录的 PowerShell 执行：

```powershell
& '.\BuildingMonitor1.0\cloud\start-local.ps1'
```

管理页面：`http://127.0.0.1:8787`。首次生成的本地管理员账号和密码保存在 `cloud/data/local-access.txt`。已有数据库再次启动不会重置管理员密码。不要将该文件、数据库或 `bridge.config.json` 提交到公共仓库。

让局域网内的手机参与联调时，改用：

```powershell
& '.\BuildingMonitor1.0\cloud\start-local.ps1' -Lan
```

手机云端地址填写这台电脑实际的 IPv4 地址，例如 `http://10.156.171.146:8787`，不要填写 `127.0.0.1`。电脑、手机应网络互通，并允许该端口通过防火墙。这里只是本地 HTTP 联调，公网部署使用 HTTPS。

## 登记设备并连接真实开发板

1. 管理员登录 Web → **接入与人员** → 登记设备，例如 `BM-001 / 3号教学楼 / 2层`。
2. 保存页面仅返回一次的 `gatewayToken`。每个设备使用独立凭证；它不是板端 `X-BM-Token`。
3. 复制 `bridge.config.example.json` 为 `bridge.config.json`，填写云端地址、设备编号、gatewayToken、开发板当前 URL 和板端控制密钥。
4. 在现场电脑运行：

```powershell
node '.\BuildingMonitor1.0\cloud\bridge.mjs' '.\BuildingMonitor1.0\cloud\bridge.config.json'
```

本机服务测试可把 cloudUrl 设为 `http://127.0.0.1:8787`。如果转发程序访问的是另一台局域网机器的 HTTP 服务，仅在联调时设置 `$env:BM_ALLOW_HTTP='1'`；正式公网不使用此设置。

转发程序每约2秒读取开发板。断云期间，已读取的数据先原子写入本地 `data/spool/<设备编号>`，恢复后补传；旧缓存不会覆盖当前在线状态或执行旧事件命令。缓存中的现场接收时间用于恢复采样时间。损坏缓存隔离为 `.invalid`，不阻塞后续批次。磁盘缓存不自动丢弃，需监控磁盘空间。若现场转发程序也停止，能恢复的范围受开发板原有60帧 RAM 缓存限制，缺口不会生成虚假数据。

开发板 DHCP 地址改变后需要更新 bridge.config.json 的 boardUrl。云端 APP 和 Web 地址不随开发板 IP 变化。

## 手机操作与多终端通知

1. Web 管理员在 **接入与人员** 创建物业、后勤、保卫处账号，设置负责建筑。全部建筑填 `*`，多个建筑用逗号分隔。
2. 每台 OpenHarmony 手机安装新版 APP，从首页进入 **云端协同**，填写同一云端地址、各自账号和密码。
3. 点击 **开启系统通知** 并完成授权。新告警同步出现在统一预警、云端收件箱；点击系统通知可打开对应云端告警。
4. 物业和后勤接收负责范围内全部级别；保卫处默认接收紧急级别通知。保卫处为只读角色。建筑权限由服务端检查。
5. 所有手机查询同一份云端事件与处置记录。每台终端保存独立通知游标，一台查看消息不会消耗其他手机的消息。重新登录后仍能查看最近100条云端收件箱记录。

**OpenHarmony 通知能力边界：**这里实现的是云端持久收件箱、APP约3秒同步，以及 notificationManager 本地系统通知。APP前台运行时可实时同步；进入后台后能否继续执行取决于设备发行版的进程管理。没有申请不匹配用途的后台保活任务。APP被杀死、进程挂起后，不能保证唤醒、锁屏即时推送，重新打开会补取消息。若验收要求“APP完全退出仍实时送达”，还需该 OpenHarmony 发行版厂商的系统推送服务或独立短信通道，此项未伪装为已完成。当前云端接口可供后续推送适配器使用。

本地局域网页面的历史台账仍属于手机本地库；多端共同接单、处置应在 **云端协同** 页面进行。它不会把各手机历史数据自动合并上传为云端历史。切换账号后不会复用上一个账号的数据或通知游标。

## 手动结束本次裂缝报警

入口有三处：本地 **设备与标定**、本地裂缝 **告警详情**、云端裂缝告警详情；Web 也可下发。云端操作需填写原因并经确认。

- 目标绑定 `设备 + bootId + calibrationId + 裂缝eventSeq`，不接受针对旧启动、旧基线或旧事件的命令。
- 结束本次裂缝事件的声光提示，保持真实读数、风险等级和历史事件。不会重新标定，不会永久关闭裂缝检测。
- 持续同一事件不再因裂缝单项触发声光；等级升级、恢复后再次超限会重新报警。
- 倾角、振动、温湿度、联合预警、设备故障等独立告警仍生效，共用蜂鸣器可能仍发声。
- 云端命令有效期30秒，离线设备不能创建新命令。重复点击复用待执行命令。HTTP 202只是接受；现场转发程序读取设备已应用的遥测状态后才回报成功。
- “结束声光提示”“指标恢复”“人工处置归档”分别记录。物理恢复不由按钮伪造。

固件新增接口（需要 `X-BM-Token`）：

```http
POST /api/v1/crack-alarm/end?boot=<16位bootId>&baseline=<标定序号>&event=<裂缝事件序号>
```

新版遥测增加 `crackAlarmEnded` 和 `crackEndedEventSeq`。旧固件仍可上传数据，但下发结束命令会返回404，必须烧录新版固件才能控制。

## 构建固件与 APP

本项目所有实现和输出均在 **BuildingMonitor1.0**，不要与旧 BuildingMonitor 目录的产物混用。

```powershell
# 当前实物已接齐三个外部传感器时使用；仅覆盖SDK构建副本，源默认开关保留。
& '.\BuildingMonitor1.0\firmware\build_firmware.ps1' -FullSensors

# 真正的OpenHarmony API12 ArkTS构建
& '.\BuildingMonitor1.0\tools\build_hap.ps1'
```

固件：`output/firmware/Hi3861_wifiiot_app_allinone.bin`，随附 `board_config.used.h` 与 SHA256；网络为 test，控制密钥见实际配置。默认硬件构建不加 -FullSensors 时沿用 board_config.h 的传感器开关。

手机：`output/mobile/entry-default-unsigned.hap`，随附 SHA256。本次已通过真正 ArkTS/ArkUI 编译和打包；因为工程未配置设备签名，交付的是**未签名包**，安装前需使用对应设备的签名配置或开发调试流程。

OpenHarmony API12 的设备类型使用 `default`，此前 `phone` 会导致官方SDK系统能力检查失败。本次同步修正原有 `Device.id` 与组件方法冲突及两处 ArkTS 不允许任意类型重抛的问题。API12通知类型声明仍引用旧枚举，因此源码使用兼容枚举，实际发送与授权调用使用 notificationManager。

## 部署到华为云 ECS

推荐一台 Linux ECS 起步，安装 Docker Engine 和 Compose Plugin。把本 cloud 目录上传到服务器，数据库使用持久 Docker 卷，不在临时容器层保存。

1. 准备域名，例如 `monitor.example.com`，A记录指向 ECS 公网地址。使用中国大陆节点时按所选接入方式完成域名备案。
2. ECS安全组开放80/443用于HTTPS，按实际管理方式配置SSH访问。8787不需要开放公网。
3. 在 cloud 目录创建 `.env`（不要提交）：

```dotenv
BM_DOMAIN=monitor.example.com
BM_ADMIN_PASSWORD=替换成至少12位的独立初始密码
```

4. 执行：

```bash
docker compose up -d --build
docker compose logs --tail=50 app
```

Caddy自动申请并续期HTTPS证书，代理到内部8787端口。Web和APP均使用 `https://monitor.example.com`；现场转发程序 cloudUrl 也填写这个地址。`BM_PUBLIC_ORIGIN` 与安全 Cookie 已由 Compose 配置。

5. 登录 admin，登记设备与人员，配置现场转发程序，然后进行实机验收。

持久卷 `monitor-data` 包含 SQLite 数据库、WAL日志和凭证相关数据。备份时先停止 app 容器或使用 SQLite在线备份方法，不能只拷贝正在写入的 monitor.db 而遗漏 WAL。初版适合单实例服务，不应把多个容器副本同时指向同一SQLite文件。采样默认保留7天；事件、处置、通知不自动删除。

本次用户选择交付可部署版本；没有创建ECS、配置实际域名或产生云资源费用，也没有假设公网地址已经可用。

## 验证与验收

```powershell
node '.\BuildingMonitor1.0\cloud\test\server.test.mjs' # 也可用下方统一测试命令
node --test BuildingMonitor1.0/cloud/test/*.test.mjs
node '.\BuildingMonitor1.0\tools\verify.cjs'
node '.\BuildingMonitor1.0\tools\check_services.cjs'
node '.\BuildingMonitor1.0\tools\verify_cloud.cjs'
```

浏览器验收脚本 `cloud/test/web-smoke.mjs` 使用额外的 Playwright，仅为测试依赖，不随服务部署。配置 `BM_PLAYWRIGHT_MODULE` 指向本机 Playwright 的 index.js 后执行。脚本使用独立内存数据库与明确命名的测试建筑，不污染实际服务数据；截图输出至 `tmp/web-smoke`。

`tools/verify_cloud.cjs` 执行真实 Cloud*.ets 服务源码，并连接真实HTTP/SQLite服务；仅将 Preferences、系统通知与 WantAgent替换为主机适配器，验证两台独立终端的通知游标、共享处置、命令待确认、通知跳转目标、重开补取与退出隔离。这不代表系统通知已经在实物手机上验收。原 `tools/verify.cjs` 需使用支持其SQLite适配API的Node24运行。

主机C测试应启用完整传感器配置：

```powershell
& 'C:\Program Files\mingw64\bin\gcc.exe' -std=c99 -Wall -Wextra -Werror `
  -DBM_ENABLE_CRACK=1 -DBM_ENABLE_TILT=1 -DBM_ENABLE_VIB=1 `
  '-IBuildingMonitor1.0/firmware' BuildingMonitor1.0/tools/test_core.c `
  BuildingMonitor1.0/firmware/monitor_core.c -lm -o BuildingMonitor1.0/tmp/test_core_cloud.exe
& '.\BuildingMonitor1.0\tmp\test_core_cloud.exe'
```

最后的实机验收需要新版固件烧录、签名APP安装和至少两台OpenHarmony手机：触发裂缝→两台收到同一事件→一台接单另一台看到更新→结束本次提示→设备确认→升级重新报警→恢复后再次超限重新报警；另测其他指标仍能报警、断云补传和APP重开补取消息。主机集成测试与Web自动化不等于这些实机步骤已通过。

## 主要 API

除登录与健康检查外，APP使用 `Authorization: Bearer <session>`；Web使用HttpOnly会话Cookie。会话12小时有效。转发程序使用独立设备凭证及 `X-Device-Id`，不能访问用户管理接口。

| 接口 | 用途 |
|---|---|
| POST /api/auth/login | 登录并创建独立会话 |
| GET /api/auth/me、POST /api/auth/logout | 查询当前人员、撤销当前会话 |
| GET /api/devices、GET /api/summary | 负责区域设备及完整事件汇总 |
| POST /api/devices、GET/POST /api/users | 管理员登记设备及人员 |
| GET /api/devices/:id/samples?since=... | 最近7天内最多500条测量，默认最近1小时 |
| GET /api/alerts?status=...&limit=100&offset=0 | 分页查询统一事件，单页最多200条 |
| GET /api/alerts/:id | 快照、处置、设备命令状态 |
| POST /api/alerts/:id/actions | 带version并发保护的接单/处置 |
| POST /api/alerts/:id/end-crack | 申请结束指定裂缝事件提示 |
| GET /api/notifications?after=0 | 按终端游标增量获取消息 |
| GET /api/notifications?recent=1 | 最近100条持久收件箱 |
| GET /api/stream | Web实时刷新信号，不携带跨建筑业务数据 |
| POST /api/gateway/exchange | 设备凭证鉴权的遥测上传及命令查询 |
| POST /api/gateway/commands/:id/result | 上报执行结果，成功需要遥测佐证 |
