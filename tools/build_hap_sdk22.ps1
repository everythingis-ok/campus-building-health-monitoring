param(
  [string]$DevEcoRoot = 'D:\developers\DevEco Studio',
  [string]$SdkRoot = ''
)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
if (-not $SdkRoot) { $SdkRoot = Join-Path $DevEcoRoot 'sdk\default\openharmony' }
if (-not (Test-Path -LiteralPath (Join-Path $SdkRoot 'ets\oh-uni-package.json'))) { throw "API 22 SDK not found: $SdkRoot" }
$hvigor = Join-Path $DevEcoRoot 'tools\hvigor\bin\hvigorw.bat'
if (-not (Test-Path -LiteralPath $hvigor)) { throw "Hvigor not found: $hvigor" }

$sdkHome = Join-Path $project 'tmp\sdk'
New-Item -ItemType Directory -Force -Path $sdkHome | Out-Null
$sdk22 = Join-Path $sdkHome '22'
if (-not (Test-Path -LiteralPath $sdk22)) { New-Item -ItemType Junction -Path $sdk22 -Target $SdkRoot | Out-Null }
if (-not (Test-Path -LiteralPath (Join-Path $sdk22 'ets\oh-uni-package.json'))) { throw "Invalid SDK mapping: $sdk22" }

$localProperties = Join-Path $project 'local.properties'
$existing = if (Test-Path -LiteralPath $localProperties) { @(Get-Content -LiteralPath $localProperties -Encoding UTF8 | Where-Object { $_ -notmatch '^sdk\.dir=' }) } else { @() }
$sdkSetting = 'sdk.dir=' + $sdkHome.Replace('\', '/')
[System.IO.File]::WriteAllLines($localProperties, @($existing) + $sdkSetting, [System.Text.UTF8Encoding]::new($false))

$oldSdk = $env:OHOS_BASE_SDK_HOME
$oldNode = $env:NODE_HOME
$oldJava = $env:JAVA_HOME
$env:OHOS_BASE_SDK_HOME = $sdkHome
$env:NODE_HOME = Join-Path $DevEcoRoot 'tools\node'
$env:JAVA_HOME = Join-Path $DevEcoRoot 'jbr'
Push-Location -LiteralPath $project
try {
  & $hvigor --mode module -p product=default -p module=entry@default -p buildMode=debug assembleHap --no-daemon
  if ($LASTEXITCODE -ne 0) { throw 'API 22 HAP build failed' }
  $output = Join-Path $project 'output\mobile'
  New-Item -ItemType Directory -Force -Path $output | Out-Null
  $hap = Join-Path $output 'entry-default-unsigned.hap'
  Copy-Item -LiteralPath (Join-Path $project 'entry\build\default\outputs\default\entry-default-unsigned.hap') -Destination $hap -Force
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $hap).Hash.ToLowerInvariant()
  [System.IO.File]::WriteAllText((Join-Path $output 'SHA256.txt'), "$hash  entry-default-unsigned.hap`n", [System.Text.UTF8Encoding]::new($false))
  Write-Output "API 22 HAP built: $hap (unsigned)"
} finally {
  Pop-Location
  $env:OHOS_BASE_SDK_HOME = $oldSdk
  $env:NODE_HOME = $oldNode
  $env:JAVA_HOME = $oldJava
}
