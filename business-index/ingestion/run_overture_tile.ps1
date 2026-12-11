[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Destination,
    [Parameter(Mandatory)][string]$DuckDbPython,
    [Parameter(Mandatory)][ValidateCount(4, 4)][double[]]$BoundingBox,
    [Parameter(Mandatory)][ValidatePattern('^[A-Z]{2}$')][string]$StateCode,
    [Parameter(Mandatory)][string]$Region,
    [Parameter(Mandatory)][ValidateCount(1, 20)][string[]]$Locality
)

$ErrorActionPreference = 'Stop'
$interpreter = (Resolve-Path -LiteralPath $DuckDbPython).Path
$culture = [Globalization.CultureInfo]::InvariantCulture
$coordinates = @($BoundingBox | ForEach-Object { $_.ToString('R', $culture) })
$argsForAcquisition = @('-B', (Join-Path $PSScriptRoot 'acquire_overture.py'), $Destination,
    '--bbox') + $coordinates + @('--state-code', $StateCode, '--region', $Region)
foreach ($city in $Locality) { $argsForAcquisition += @('--locality', $city) }
& $interpreter @argsForAcquisition
if ($LASTEXITCODE -ne 0) { throw "Overture acquisition exited with code $LASTEXITCODE" }
