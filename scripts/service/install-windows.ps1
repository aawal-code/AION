# Installs AION as a scheduled task that runs as SYSTEM at boot: starts before anyone logs in,
# keeps running when you log out or switch Windows accounts. Run from an elevated PowerShell.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\service\install-windows.ps1 [-Priority 50] [-Name "Home PC"]
param([int]$Priority = 50, [string]$Name = $env:COMPUTERNAME, [string]$PublicUrl = "")
$ErrorActionPreference = 'Stop'
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run this from an elevated (Administrator) PowerShell.' }
$app = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$node = (Get-Command node -ErrorAction Stop).Source
if ([int](& $node -p 'process.versions.node.split(".")[0]') -lt 22) { throw 'Node.js 22 or newer is required (https://nodejs.org).' }
New-Item -ItemType Directory -Force -Path (Join-Path $app 'data') | Out-Null
$cmd = Join-Path $app 'data\aion-host.cmd'
@"
@echo off
cd /d "$app"
set AION_BIND_HOST=tailscale
set AION_NODE_PRIORITY=$Priority
set AION_NODE_NAME=$Name
set AION_PUBLIC_URL=$PublicUrl
:loop
"$node" src\server.js >> data\aion.log 2>&1
timeout /t 3 /nobreak >nul
goto loop
"@ | Set-Content -Encoding ASCII $cmd
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$cmd`""
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName 'AION Host' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName 'AION Host'
Start-Sleep -Seconds 3
Write-Host 'AION is installed as a boot-time task (SYSTEM) and running.'
$f = Join-Path $app 'data\owner-login-url.txt'
if (Test-Path $f) { Write-Host 'Owner login link (this PC only, 10 minutes):'; Get-Content $f }
