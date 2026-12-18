param([switch]$Lan, [int]$Port = 8787)
$ErrorActionPreference = 'Stop'
$taskCloudData = Join-Path $PSScriptRoot 'data'
New-Item -ItemType Directory -Force -Path $taskCloudData | Out-Null
$taskCloudAccess = Join-Path $taskCloudData 'local-access.txt'
if (-not $env:BM_ADMIN_PASSWORD) {
  if (Test-Path -LiteralPath $taskCloudAccess) {
    $env:BM_ADMIN_PASSWORD = Get-Content -LiteralPath $taskCloudAccess | Select-Object -Last 1
  } else {
    $env:BM_ADMIN_PASSWORD = [guid]::NewGuid().ToString('N')
    [System.IO.File]::WriteAllLines($taskCloudAccess, @("http://127.0.0.1:$Port", 'admin', $env:BM_ADMIN_PASSWORD))
  }
}
$env:BM_HOST = if ($Lan) { '0.0.0.0' } else { '127.0.0.1' }
$env:BM_PORT = $Port.ToString()
Write-Output "本机管理页面：http://127.0.0.1:$Port"
Write-Output "首次创建的管理员凭证：$taskCloudAccess"
if ($Lan) { Write-Output '局域网手机请使用这台电脑的实际 IPv4 地址；并确认防火墙允许该端口。' }
$taskNode = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $taskNode) { $taskNode = Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe' }
if (-not (Test-Path -LiteralPath $taskNode)) { throw '请先安装 Node.js 24 LTS，或将 node.exe 加入 PATH。' }
if ([int](& $taskNode -p 'process.versions.node.split(".")[0]') -lt 24) { throw '此版本需要 Node.js 24 LTS。' }
& $taskNode (Join-Path $PSScriptRoot 'server.mjs')
