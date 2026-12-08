param([string]$Mode, [int]$Seconds = 20, [string]$Out)
# Samples GPU 3D utilisation, dedicated VRAM, working set, private bytes and CPU once per second for a process set.
#   host = DeskHost.exe plus the msedgewebview2.exe processes using its user-data folder (path contains spike1 and udf)
#   we   = wallpaper32.exe plus its webwallpaper64.exe (CEF) processes
function Get-TargetPids {
  if ($Mode -eq 'host') {
    @((Get-Process DeskHost -ErrorAction SilentlyContinue).Id) +
    @((Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*spike1*udf*' }).ProcessId)
  } else {
    @((Get-Process wallpaper32, webwallpaper64 -ErrorAction SilentlyContinue).Id)
  }
}
$rows = @()
for ($i = 0; $i -lt $Seconds; $i++) {
  $pids = @(Get-TargetPids | Where-Object { $_ })
  $c = Get-Counter -Counter '\GPU Engine(*engtype_3D)\Utilization Percentage', '\GPU Process Memory(*)\Dedicated Usage' -ErrorAction SilentlyContinue
  $gpu = 0; $vram = 0
  foreach ($s in $c.CounterSamples) {
    if ($s.InstanceName -match 'pid_(\d+)_') { if ($pids -contains [int]$Matches[1]) { if ($s.Path -like '*utilization percentage') { $gpu += $s.CookedValue } else { $vram += $s.CookedValue } } }
  }
  $ws = 0; $priv = 0; $cpu = 0
  foreach ($p in $pids) { $pr = Get-Process -Id $p -ErrorAction SilentlyContinue; if ($pr) { $ws += $pr.WorkingSet64; $priv += $pr.PrivateMemorySize64; $cpu += $pr.TotalProcessorTime.TotalSeconds } }
  $rows += [pscustomobject]@{ t = $i; procs = $pids.Count; gpu3d = [math]::Round($gpu, 1); vramMB = [math]::Round($vram / 1MB); wsMB = [math]::Round($ws / 1MB); privMB = [math]::Round($priv / 1MB); cpuS = [math]::Round($cpu, 2) }
}
if ($Out) { $rows | Export-Csv -NoTypeInformation $Out }
$n = $rows.Count; $cpuPct = if ($n -gt 1) { [math]::Round(100 * ($rows[-1].cpuS - $rows[0].cpuS) / ($n - 1) / [Environment]::ProcessorCount, 1) } else { 0 }
"{0}: procs {1}, GPU3D avg {2}% (max {3}), VRAM {4} MB, WS {5} MB, private {6} MB, CPU {7}% of machine" -f $Mode, ($rows | Measure-Object procs -Maximum).Maximum, [math]::Round(($rows | Measure-Object gpu3d -Average).Average, 1), ($rows | Measure-Object gpu3d -Maximum).Maximum, [math]::Round(($rows | Measure-Object vramMB -Average).Average), [math]::Round(($rows | Measure-Object wsMB -Average).Average), [math]::Round(($rows | Measure-Object privMB -Average).Average), $cpuPct
