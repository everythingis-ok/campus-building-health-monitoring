param(
  [string]$DevEcoRoot = 'D:\developers\DevEco Studio',
  [string]$SdkRoot = ''
)
& (Join-Path $PSScriptRoot 'build_hap_sdk22.ps1') -DevEcoRoot $DevEcoRoot -SdkRoot $SdkRoot
