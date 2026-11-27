# 一键注册 AGY Monitor 采集器 Windows 开机静默自启（无需管理员权限）
param(
  [string]$ServerUrl = "http://127.0.0.1:3845",
  [string]$DeviceToken = "agy_local_default_dev_token",
  [int]$IntervalSec = 180
)

$ErrorActionPreference = "Stop"
$ConfigDir = Join-Path $env:USERPROFILE ".agy-monitor"
New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null

$ConfigPath = Join-Path $ConfigDir "config.json"
@{
  serverUrl = $ServerUrl
  deviceToken = $DeviceToken
  intervalSec = $IntervalSec
} | ConvertTo-Json | Set-Content -Encoding UTF8 $ConfigPath

$ProjectRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$VbsPath = Join-Path $ConfigDir "run-hidden.vbs"
$VbsContent = @"
Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "$ProjectRoot"
WshShell.Run "cmd /c set NODE_USE_ENV_PROXY=1 && npm run collect:daemon", 0, False
"@
Set-Content -Encoding ASCII $VbsPath $VbsContent

$StartupDir = [Environment]::GetFolderPath("Startup")
$ShortcutPath = Join-Path $StartupDir "AGY-Monitor-Collector.lnk"
$Shell = New-Object -ComObject WScript.Shell
$Shortcut = $Shell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = "wscript.exe"
$Shortcut.Arguments = "`"$VbsPath`""
$Shortcut.WorkingDirectory = $ProjectRoot
$Shortcut.Save()

Write-Host "[OK] 已写入配置: $ConfigPath" -ForegroundColor Green
Write-Host "[OK] 已注册开机静默自启: $ShortcutPath" -ForegroundColor Green
Write-Host "现在可以直接双击该快捷方式，或运行 'npm run collect:daemon' 立即启动采集。"
