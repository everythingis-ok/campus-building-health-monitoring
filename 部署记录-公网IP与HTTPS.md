# 真实服务器部署与公网 HTTPS

部署日期：2026-11-05，北京时间约 19:10–19:17。源码：`D:\work\projects\BuildingMonitor1.2.1`，后台版本 1.2.1。

## 可直接使用的地址

Web 管理后台与 APP 云端地址统一为 **https://154.8.173.152**。无需域名，无需电脑 SSH 通道。使用服务器原有账号和密码；本次没有重置账号密码。

HTTP 80 自动返回 308 跳转到 HTTPS。腾讯云轻量服务器实例防火墙的 TCP 443 已由用户放行，随后从本机外网访问 HTTPS 健康接口和首页均成功。8787 仍只监听服务器回环地址，Caddy 管理接口也只监听回环地址。

APP 已默认填写真实服务器 HTTPS 地址；已有安装若保存过其他地址，可在登录页手动替换。新 HAP 已重新编译并覆盖安装到当前 API 22 模拟器，原有 APP 本地数据保留。

## 运行结构

```text
APP / Web 浏览器 / 现场转发程序
    ↓ 公网 HTTPS，TCP 443
Caddy 2.11.9（公网 IP 证书、自动续期）
    ↓ HTTP 127.0.0.1:8787
Node.js 24 后台，systemd building-monitor
    ↓
/var/lib/building-monitor/monitor.db
```

后台代码位于 `/opt/building-monitor`；配置 `/etc/building-monitor/server.env`；Caddy 配置 `/etc/caddy/Caddyfile`；证书与自动续期状态保存在 `/var/lib/caddy`，由 caddy 系统用户管理。

`building-monitor`、`caddy` 两个 systemd 服务均为 **active、enabled**，配置了故障自动重启。原有企业微信 Webhook 配置保留；部署验证没有发送企业微信消息。

新增公开访问配置：

```dotenv
BM_PUBLIC_ORIGIN=https://154.8.173.152
BM_SECURE_COOKIE=1
```

后台维持 `BM_HOST=127.0.0.1`、`BM_PORT=8787`。已配置安全 Cookie 与来源检查，Web 应使用上述 HTTPS 地址登录。

## 公网 IP 证书

使用 Let's Encrypt 的 `shortlived` 配置签发受信任 IP 证书，证书 SAN 包含 `IP Address:154.8.173.152`，签发者为 Let's Encrypt YE2。首次签发使用 HTTP-01 完成所有权验证。Caddy 持续运行时自动续期，80/443 应保持可达。

首次证书有效期为 2026-11-05 18:12:06 至 2026-11-12 10:12:05（北京时间）；证书本身为短期证书，后续由 Caddy 自动换发。无需向 APP 安装自签名根证书，也没有关闭证书验证。

Caddy 明确配置 `default_sni` 为服务器 IP，兼容连接 IP 时不发送 TLS SNI 的客户端。

## 代码、数据库与备份

正式部署前在本机与服务器分别执行云端测试，均 **11/11 通过**。Caddy 官方二进制完成官方 SHA512 校验。服务器部署后的 12 个后台运行文件逐个核对 SHA256，与本机发布清单一致。

更新前备份目录：

`/var/lib/building-monitor/backups/public-deploy-20261105-191013/`

- `service-code.tar.gz`：更新前后台代码。
- `server.env`：更新前服务器配置，含凭证，限制 root 访问。
- `building-monitor.service`：更新前 systemd 服务配置。
- `monitor-before.db`：SQLite 在线一致备份。
- `counts-before.json`：部署前记录数量。

部署后逐项比较 `users`、`buildings`、`devices`、`samples`、`alerts`、`actions`、`audit`、`notifications`、`deliveries`、`settings`、`mobile_imports`，全部与部署前一致。认证验证产生的临时会话在验证后退出。

| 数据 | 当前数量 |
|---|---:|
| 账号 | 4 |
| 建筑 | 11 |
| 设备 | 1，BM-001，当前离线 |
| 采样 | 1,883 |
| 告警 | 154 |
| 处置记录 | 4 |
| 审计记录 | 34 |
| 通知 / 企业微信投递任务 | 0 / 0 |

## 实际验证

1. 从这台 Windows 电脑直接访问公网 HTTPS 首页：HTTP 200，页面包含校园建筑监测内容；TLS 使用系统信任验证，没有跳过证书检查。
2. 外网 `/api/health` 返回 `{"ok":true}`；HTTP 自动跳转 HTTPS。
3. 通过公网 HTTPS 以服务器原有 admin 账号认证成功，返回带 Secure、HttpOnly 的 Cookie；错误来源请求返回 403，未登录数据请求返回 401。
4. 认证后读取 4 个账号、11 栋楼、1 台设备、154 条告警、统计总数 154、500 条历史采样（接口单次上限），归档事件保留 2 条原始处置记录。
5. API 22 模拟器中的真实 APP 默认显示 `https://154.8.173.152`。用明确不存在的探测账号发起一次原生 HTTP 登录请求，界面收到服务端“账号或密码错误”，验证了 APP 到公网服务器的 HTTPS 连接和 API 响应。探测输入已通过重启 APP 清除，没有创建测试账号。
6. `tools/verify_cloud.cjs` 手机服务联调通过；API 22 ArkTS 编译及 HAP 打包通过，新包覆盖安装成功。

新版 HAP：`output/mobile/entry-default-unsigned.hap`。

模拟器最终登录页截图：`output/mobile/login-public-20261105.jpeg`。

SHA256：`0639b73580cfda1707fbd8f2de39d8cc68fe8de71deba41b0e3baea399b9354e`。

## 维护与复现

部署配置保存在 `cloud/Caddyfile.ip`、`cloud/caddy-ip.service`、`cloud/deploy-public-ip.sh`。部署脚本要求事先校验 Caddy 二进制、在暂存目录运行测试，自动备份旧代码/配置/数据库，再安装服务。证书就绪后设置上述公开 Origin 和 Secure Cookie 变量并重启后台。

部署后验证工具为 `tools/verify_deployed_https.mjs`。它从环境变量读取管理员密码，不输出密码、Cookie 或会话令牌；`BM_VERIFY_ROUTE=127.0.0.1` 可在防火墙放行前通过服务器内部路由核对同一公网证书，最终正式验证已使用公网路由。

```bash
sudo systemctl status building-monitor caddy
sudo journalctl -u building-monitor -u caddy -n 50 --no-pager
curl -fsS https://154.8.173.152/api/health
```

实时采样仍需现场常开电脑/网关能访问开发板，并运行 `cloud/bridge.mjs`。桥接配置的 `cloudUrl` 使用 `https://154.8.173.152`，设备网关凭证仍使用上一轮迁移保存的独立凭证；不能用板端 HTTP 控制密钥代替。当前设备离线状态如实保留，部署不会制造实时采样。
