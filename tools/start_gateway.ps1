param(
    [string]$ConfigPath=(Join-Path $env:USERPROFILE '.building-monitor\BM-001\bridge.config.json'),
    [switch]$InstallAtLogon,
    [switch]$Status
)
$ErrorActionPreference='Stop'
$gatewayConfigPath=(Resolve-Path -LiteralPath $ConfigPath).Path
$gatewayDir=Split-Path -Parent $gatewayConfigPath
$workerPath=Join-Path $PSScriptRoot 'gateway_worker.ps1'
$powershellPath=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$workerArgs='-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "'+$workerPath+'" -ConfigPath "'+$gatewayConfigPath+'"'
if ($InstallAtLogon) {
    $shortcutPath=Join-Path ([Environment]::GetFolderPath('Startup')) 'BuildingMonitor-BM-001.lnk'
    $shortcut=(New-Object -ComObject WScript.Shell).CreateShortcut($shortcutPath)
    $shortcut.TargetPath=$powershellPath
    $shortcut.Arguments=$workerArgs
    $shortcut.WorkingDirectory=Split-Path -Parent $PSScriptRoot
    $shortcut.WindowStyle=7
    $shortcut.Description='Building Monitor hardware to HTTPS cloud gateway'
    $shortcut.Save()
    Write-Output "Logon startup installed: $shortcutPath"
}
if (-not $Status) {
    Start-Process -FilePath $powershellPath -ArgumentList $workerArgs -WindowStyle Hidden
    Write-Output 'Gateway supervisor started; duplicate starts are ignored.'
}
$statusPath=Join-Path $gatewayDir 'bridge-status.json'
if (Test-Path -LiteralPath $statusPath) {
    $gatewayStatus=Get-Content -Raw -LiteralPath $statusPath | ConvertFrom-Json
    $age=if ($gatewayStatus.lastAdvance) { [math]::Round(([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()-$gatewayStatus.lastAdvance)/1000,1) } else { $null }
    [pscustomobject]@{device=$gatewayStatus.deviceId;seq=$gatewayStatus.seq;lastSampleAgeSeconds=$age;queued=$gatewayStatus.queued;error=$gatewayStatus.error;processRunning=[bool](Get-Process -Id $gatewayStatus.pid -ErrorAction SilentlyContinue)}
}
