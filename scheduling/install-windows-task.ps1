# Registers a Windows scheduled task that rebuilds the dashboard every hour.
# Usage: powershell -ExecutionPolicy Bypass -File scheduling\install-windows-task.ps1 [-Minutes 60] [-Rerun] [-Uninstall]
param([int]$Minutes = 60, [switch]$Rerun, [switch]$Uninstall, [string]$TaskName = 'PrDashboard')

if ($Uninstall) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false; exit }

$root = Split-Path $PSScriptRoot -Parent
$node = (Get-Command node -ErrorAction Stop).Source
$extra = if ($Rerun) { ' --rerun' } else { '' }
$command = "& '$node' '$root\pr-dashboard.js' --config '$root\config.json'$extra *> '$root\out\last-run.log'"

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory $root `
    -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command `"$command`""
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes $Minutes)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 15)

New-Item -ItemType Directory -Force "$root\out" | Out-Null
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Host "Registered '$TaskName': every $Minutes min. Dashboard: $root\out\dashboard.html"
