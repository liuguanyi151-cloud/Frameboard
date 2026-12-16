param([string]$BenchmarkDirectory='test-output/benchmark')
$ErrorActionPreference='Stop'
$benchmarkRoot=Join-Path (Split-Path -Parent $PSScriptRoot) $BenchmarkDirectory
$rootProcessId=[int](Get-Content -LiteralPath (Join-Path $benchmarkRoot 'pid.txt'))
$samples=[System.Collections.Generic.List[object]]::new()
$deadline=(Get-Date).AddMinutes(3)
while((Get-Date) -lt $deadline -and -not (Test-Path -LiteralPath (Join-Path $benchmarkRoot 'done.txt'))){
  $all=Get-CimInstance Win32_Process
  $ids=[System.Collections.Generic.HashSet[int]]::new()
  [void]$ids.Add($rootProcessId)
  do { $added=$false; foreach($item in $all){if($ids.Contains([int]$item.ParentProcessId) -and -not $ids.Contains([int]$item.ProcessId)){[void]$ids.Add([int]$item.ProcessId);$added=$true}} } while($added)
  $processes=Get-Process -Id @($ids) -ErrorAction SilentlyContinue
  $samples.Add([pscustomobject]@{time=(Get-Date).ToString('o');rssMiB=($processes | Measure-Object WorkingSet64 -Sum).Sum/1MB;processes=@($processes | Select-Object Id,ProcessName,WorkingSet64)})
  Start-Sleep -Milliseconds 300
}
$samples | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $benchmarkRoot 'process-tree-memory.json')
$samples | Measure-Object rssMiB -Maximum | Select-Object Maximum,Count
