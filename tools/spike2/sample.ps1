param([string]$Mode, [int]$Seconds = 20, [string]$Out)
# Mode 'wv2' = msedgewebview2 processes of the spike2 user-data folder; 'we' = wallpaper32.exe
function Get-TargetPids {
  if ($Mode -eq 'wv2') { (Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*spike2*udf*' }).ProcessId }
  else { (Get-Process wallpaper32 -ErrorAction SilentlyContinue).Id }
}
$rows = @()
for ($i = 0; $i -lt $Seconds; $i++) {
  $pids = @(Get-TargetPids)
  $c = Get-Counter -Counter '\GPU Engine(*engtype_3D)\Utilization Percentage', '\GPU Process Memory(*)\Dedicated Usage' -ErrorAction SilentlyContinue
  $gpu = 0; $vram = 0
  foreach ($s in $c.CounterSamples) {
    if ($s.InstanceName -match 'pid_(\d+)_') { if ($pids -contains [int]$Matches[1]) { if ($s.Path -like '*utilization percentage') { $gpu += $s.CookedValue } else { $vram += $s.CookedValue } } }
  }
  $ws = 0; $priv = 0; $cpu = 0
  foreach ($p in $pids) { $pr = Get-Process -Id $p -ErrorAction SilentlyContinue; if ($pr) { $ws += $pr.WorkingSet64; $priv += $pr.PrivateMemorySize64; $cpu += $pr.TotalProcessorTime.TotalSeconds } }
  $rows += [pscustomobject]@{ t = $i; procs = $pids.Count; gpu3d = [math]::Round($gpu, 1); vramMB = [math]::Round($vram / 1MB); wsMB = [math]::Round($ws / 1MB); privMB = [math]::Round($priv / 1MB); cpuS = [math]::Round($cpu, 2) }
}
$rows | Export-Csv -NoTypeInformation $Out
$n = $rows.Count; $cpuPct = if ($n -gt 1) { [math]::Round(100 * ($rows[-1].cpuS - $rows[0].cpuS) / ($n - 1) / [Environment]::ProcessorCount, 1) } else { 0 }
"{0}: procs {1}, GPU3D avg {2}% (max {3}), VRAM {4} MB, WS {5} MB, private {6} MB, CPU {7}% of machine" -f $Mode, ($rows | Measure-Object procs -Maximum).Maximum, [math]::Round(($rows | Measure-Object gpu3d -Average).Average, 1), ($rows | Measure-Object gpu3d -Maximum).Maximum, [math]::Round(($rows | Measure-Object vramMB -Average).Average), [math]::Round(($rows | Measure-Object wsMB -Average).Average), [math]::Round(($rows | Measure-Object privMB -Average).Average), $cpuPct
