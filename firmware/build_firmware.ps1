param(
  [string]$SdkRoot = 'D:\hi3861SDK',
  [string]$ToolsRoot = '',
  [switch]$InstallOnly,
  [switch]$FullSensors
)
$ErrorActionPreference = 'Stop'
$taskProject = Split-Path -Parent $PSScriptRoot
if (-not $ToolsRoot) { $ToolsRoot = Join-Path (Split-Path -Parent $taskProject) 'app\DevTools_Hi3861V100_v1.0' }
$taskSource = Join-Path $SdkRoot 'src'
$taskGn = Join-Path $taskSource 'applications\sample\wifi-iot\app\BUILD.gn'
$taskDestination = Join-Path (Split-Path -Parent $taskGn) 'building_monitor'
$taskPython = Join-Path $ToolsRoot 'thirdparty\python38\python.exe'
if (-not (Test-Path -LiteralPath $taskGn)) { throw "Not the supported Hi3861 SDK: $taskGn" }
if (-not (Test-Path -LiteralPath $taskPython)) { throw "Missing toolchain Python: $taskPython" }
$taskOutput = Join-Path $taskProject 'output\firmware'
New-Item -ItemType Directory -Force -Path $taskOutput,$taskDestination | Out-Null
$taskOriginal = [System.IO.File]::ReadAllBytes($taskGn)
$taskOriginalConfig = Join-Path $taskSource 'ohos_config.json'
$taskConfigBytes = if (Test-Path -LiteralPath $taskOriginalConfig) { [System.IO.File]::ReadAllBytes($taskOriginalConfig) } else { $null }
$taskBackup = Join-Path $taskOutput 'sdk-app-BUILD.gn.original'
[System.IO.File]::WriteAllBytes($taskBackup, $taskOriginal)
foreach ($taskName in @('hi3861_main.c','monitor_core.c','monitor_core.h','bm_mpu_init.h','bm_register_read.h','board_config.h','BUILD.gn')) {
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot $taskName) -Destination (Join-Path $taskDestination $taskName) -Force
}
if ($FullSensors) {
  $taskUsedConfigPath = Join-Path $taskDestination 'board_config.h'
  $taskUsedConfig = [System.IO.File]::ReadAllText($taskUsedConfigPath)
  foreach ($taskSensor in @('BM_ENABLE_CRACK','BM_ENABLE_TILT','BM_ENABLE_VIB')) {
    $taskUsedConfig = [regex]::Replace($taskUsedConfig, "(#define\s+$taskSensor\s+)0", '${1}1')
  }
  [System.IO.File]::WriteAllText($taskUsedConfigPath, $taskUsedConfig, [System.Text.UTF8Encoding]::new($false))
}
Copy-Item -LiteralPath (Join-Path $taskDestination 'board_config.h') -Destination (Join-Path $taskOutput 'board_config.used.h') -Force
$taskFeature = @'
import("//build/lite/config/component/lite_component.gni")
lite_component("app") {
  features = [ "building_monitor:building_monitor" ]
}
'@
[System.IO.File]::WriteAllText($taskGn, $taskFeature, [System.Text.UTF8Encoding]::new($false))
if ($InstallOnly) {
  Write-Output "Installed application at $taskDestination"
  Write-Output "DevEco Device Tool can now build the SDK. Previous BUILD.gn: $taskBackup"
  exit 0
}
$taskOldPath = $env:Path
$taskStaged = @()
try {
  # This SDK whole-archives every .a remaining in ohos/libs. Quarantine old
  # sample applications while linking; otherwise their SYS_RUN also executes.
  $taskBuilt = Join-Path $taskSource 'out\hispark_pegasus\wifiiot_hispark_pegasus'
  $taskObjectRoot = Join-Path $taskBuilt 'obj'
  $taskNames = @()
  if (Test-Path -LiteralPath $taskObjectRoot) {
    foreach ($taskNinja in (Get-ChildItem -LiteralPath $taskObjectRoot -Filter '*.ninja' -Recurse)) {
      if ($taskNinja.FullName -match '\\vendor\\.*\\demo\\|\\applications\\sample\\wifi-iot\\app\\' -and
          $taskNinja.FullName -notmatch '\\building_monitor\\') {
        $taskMatch = [regex]::Match([System.IO.File]::ReadAllText($taskNinja.FullName), 'target_output_name = (lib[^\s]+)')
        if ($taskMatch.Success) { $taskNames += $taskMatch.Groups[1].Value + '.a' }
      }
    }
  }
  $taskLibRoots = @((Join-Path $taskBuilt 'libs'), (Join-Path $taskSource 'device\hisilicon\hispark_pegasus\sdk_liteos\ohos\libs'))
  foreach ($taskLibRoot in $taskLibRoots) {
    foreach ($taskName in ($taskNames | Select-Object -Unique)) {
      $taskArchive = Join-Path $taskLibRoot $taskName
      if (Test-Path -LiteralPath $taskArchive) {
        $taskSaved = Join-Path $taskOutput ('staged-' + $taskStaged.Count + '-' + $taskName)
        Move-Item -LiteralPath $taskArchive -Destination $taskSaved -Force
        $taskStaged += @{ Original = $taskArchive; Saved = $taskSaved }
      }
    }
  }
  $env:Path = "$ToolsRoot\thirdparty\python38;$ToolsRoot\thirdparty\python38\Scripts;$ToolsRoot\hcc_riscv32_win\bin;$ToolsRoot\thirdparty\Git\bin;$env:Path"
  Push-Location -LiteralPath $taskSource
  try {
    & $taskPython -m hb build -p wifiiot_hispark_pegasus@hisilicon -c gcc 2>&1 | Tee-Object -FilePath (Join-Path $taskOutput 'build.log')
    if ($LASTEXITCODE -ne 0) { throw "hb build failed with exit $LASTEXITCODE" }
    $taskBuilt = Join-Path $taskSource 'out\hispark_pegasus\wifiiot_hispark_pegasus'
    foreach ($taskName in @('Hi3861_wifiiot_app_allinone.bin','Hi3861_wifiiot_app.out','Hi3861_wifiiot_app.map')) {
      $taskFile = Join-Path $taskBuilt $taskName
      if (-not (Test-Path -LiteralPath $taskFile)) { throw "Missing build output: $taskFile" }
      Copy-Item -LiteralPath $taskFile -Destination (Join-Path $taskOutput $taskName) -Force
    }
    Get-FileHash -LiteralPath (Join-Path $taskOutput 'Hi3861_wifiiot_app_allinone.bin') -Algorithm SHA256 |
      Format-List | Out-File -LiteralPath (Join-Path $taskOutput 'SHA256.txt') -Encoding utf8
    Write-Output "Firmware built successfully: $taskOutput"
  } finally { Pop-Location }
} finally {
  # The original app feature is restored below. Do not leave this application's
  # archive in SDK directories where a later example build would auto-link it.
  foreach ($taskLibRoot in $taskLibRoots) {
    $taskOwnArchive = Join-Path $taskLibRoot 'libbuilding_monitor.a'
    if (Test-Path -LiteralPath $taskOwnArchive) { Remove-Item -LiteralPath $taskOwnArchive -Force }
  }
  foreach ($taskArchive in $taskStaged) {
    if (Test-Path -LiteralPath $taskArchive.Saved) {
      Move-Item -LiteralPath $taskArchive.Saved -Destination $taskArchive.Original -Force
    }
  }
  [System.IO.File]::WriteAllBytes($taskGn, $taskOriginal)
  if ($null -ne $taskConfigBytes) { [System.IO.File]::WriteAllBytes($taskOriginalConfig, $taskConfigBytes) }
  $env:Path = $taskOldPath
}
