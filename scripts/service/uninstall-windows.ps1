$ErrorActionPreference = 'SilentlyContinue'
Stop-ScheduledTask -TaskName 'AION Host'
Unregister-ScheduledTask -TaskName 'AION Host' -Confirm:$false
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'aion-host.cmd' -or $_.CommandLine -match 'src\\server.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Write-Host 'AION task removed. Your data folder was left in place.'
