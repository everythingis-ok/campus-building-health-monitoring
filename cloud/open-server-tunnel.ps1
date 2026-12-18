param([Parameter(Mandatory=$true)][string]$KeyFile,[string]$Server='154.8.173.152',[string]$User='ubuntu',[int]$LocalPort=8788,[string]$EmulatorTarget='')
$ErrorActionPreference='Stop'
$sshTool = Join-Path $env:WINDIR 'System32\OpenSSH\ssh.exe'
if (-not (Test-Path -LiteralPath $sshTool)) { $sshTool = (Get-Command ssh -ErrorAction Stop).Source }
if ($EmulatorTarget) {
  $hdcTool = Join-Path $PSScriptRoot '..\tmp\sdk\22\toolchains\hdc.exe'
  if (-not (Test-Path -LiteralPath $hdcTool)) { throw '请先运行 tools/build_hap_sdk22.ps1 配置 SDK，或使用 DevEco 自带的 HDC 建立端口转发。' }
  & $hdcTool -t $EmulatorTarget rport "tcp:$LocalPort" "tcp:$LocalPort"
  if ($LASTEXITCODE -ne 0) { throw '模拟器端口转发失败' }
  Write-Host "模拟器 APP 云端地址：http://127.0.0.1:$LocalPort"
}
Write-Host "保持此窗口运行，在浏览器打开 http://127.0.0.1:$LocalPort 。结束时按 Ctrl+C。"
& $sshTool -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -N -L "127.0.0.1:${LocalPort}:127.0.0.1:8787" -i $KeyFile "$User@$Server"
