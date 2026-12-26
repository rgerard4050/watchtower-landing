$ErrorActionPreference='Stop'
$taskName='Sentinel Business Index - Marion evidence refresh'
if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {throw 'Existing task found. Inspect it before changing anything.'}
$python=(python -c 'import sys;print(sys.executable)').Trim()
$action=New-ScheduledTaskAction -Execute $python -WorkingDirectory $PSScriptRoot -Argument '-B run.py cycle --limit 15'
$trigger=New-ScheduledTaskTrigger -Daily -At '08:20'
$settings=New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 45)
$principal=New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'Private Business Index only. Approved hosts and local evidence feeds. No publication or paid APIs.'
Get-ScheduledTaskInfo -TaskName $taskName | Select-Object NextRunTime,LastTaskResult
