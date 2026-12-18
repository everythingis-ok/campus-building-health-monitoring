param([Parameter(Mandatory=$true)][string]$ConfigPath)
$ErrorActionPreference='Stop'
$gatewayConfigPath=(Resolve-Path -LiteralPath $ConfigPath).Path
$gatewayDir=Split-Path -Parent $gatewayConfigPath
$gatewayConfig=Get-Content -Raw -LiteralPath $gatewayConfigPath | ConvertFrom-Json
$gatewayMutex=[Threading.Mutex]::new($false,('Local\BuildingMonitorGateway-'+$gatewayConfig.deviceId))
if (-not $gatewayMutex.WaitOne(0)) { exit 0 }
$bridgePath=Join-Path (Split-Path -Parent $PSScriptRoot) 'cloud\bridge.mjs'
$nodePath=(Get-Command node.exe -ErrorAction Stop).Source
try {
    while ($true) {
        foreach ($logName in @('bridge.log','bridge-error.log')) {
            $logPath=Join-Path $gatewayDir $logName
            if (Test-Path -LiteralPath $logPath) { Move-Item -LiteralPath $logPath -Destination ($logPath+'.previous') -Force }
        }
        $gatewayProcess=Start-Process -FilePath $nodePath -ArgumentList @(('"'+$bridgePath+'"'),('"'+$gatewayConfigPath+'"')) -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $gatewayDir 'bridge.log') -RedirectStandardError (Join-Path $gatewayDir 'bridge-error.log')
        @{supervisorPid=$PID;bridgePid=$gatewayProcess.Id;startedAt=(Get-Date).ToUniversalTime().ToString('o')} | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $gatewayDir 'process.json')
        $gatewayProcess.WaitForExit()
        Start-Sleep -Seconds 5
    }
} finally {
    if ($gatewayProcess -and -not $gatewayProcess.HasExited) { $gatewayProcess.Kill() }
    $gatewayMutex.ReleaseMutex()
    $gatewayMutex.Dispose()
}
