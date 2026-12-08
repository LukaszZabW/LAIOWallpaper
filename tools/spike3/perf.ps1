param([string]$Baker, [string]$Out, [string]$Id = '3771397959', [int]$W = 3840, [int]$H = 2160, [int]$Frames = 1800, [string]$Tag = 'perf')
# Runs one OWE cost render (every frame drawn, tiny readback) and samples the wpe-render process once per second:
# GPU 3D utilisation, dedicated VRAM, working set, private bytes, CPU. Prints the run summary and the derived
# GPU milliseconds per frame (= GPU busy share x wall time / frames), comparable with a real-time renderer's
# GPU% / fps.
$run = Join-Path $PSScriptRoot 'run.py'
$p = Start-Process python -ArgumentList '-I', "`"$run`"", '--baker', "`"$Baker`"", '--out', "`"$Out`"", '--tag', $Tag, '--w', $W, '--h', $H, '--frames', $Frames, '--stride', 1, '--sample', '--no-images', '--props', '"{\"camerashake\": false}"', $Id -PassThru -NoNewWindow -RedirectStandardOutput "$Out\$Tag.stdout.txt"
$rows = @(); $t0 = Get-Date
while (-not $p.HasExited) {
  $r = Get-Process wpe-render -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($r) {
    $c = Get-Counter -Counter '\GPU Engine(*engtype_3D)\Utilization Percentage', '\GPU Process Memory(*)\Dedicated Usage' -ErrorAction SilentlyContinue
    $gpu = 0; $vram = 0
    foreach ($s in $c.CounterSamples) { if ($s.InstanceName -match "pid_$($r.Id)_") { if ($s.Path -like '*utilization percentage') { $gpu += $s.CookedValue } else { $vram += $s.CookedValue } } }
    $r.Refresh()
    $rows += [pscustomobject]@{ gpu = $gpu; vramMB = $vram / 1MB; wsMB = $r.WorkingSet64 / 1MB; privMB = $r.PrivateMemorySize64 / 1MB; cpuS = $r.TotalProcessorTime.TotalSeconds }
  } else { Start-Sleep -Milliseconds 100 }
}
$res = Get-Content "$Out\results.jsonl" -Tail 1 | ConvertFrom-Json
$busy = if ($rows.Count) { ($rows | Measure-Object gpu -Average).Average } else { 0 }
$fps = $Frames / $res.wall_s
"{0} {1}x{2}: {3} frames in {4} s = {5:N0} fps offline | samples {6} | GPU3D avg {7:N1}% | VRAM max {8:N0} MB | WS max {9:N0} MB | private max {10:N0} MB" -f $Id, $W, $H, $Frames, $res.wall_s, $fps, $rows.Count, $busy, ($rows | Measure-Object vramMB -Maximum).Maximum, ($rows | Measure-Object wsMB -Maximum).Maximum, ($rows | Measure-Object privMB -Maximum).Maximum
"  derived GPU time per frame: {0:N2} ms  => at 30 fps {1:N1}% GPU, at 60 fps {2:N1}% GPU" -f ($busy / 100 * 1000 / $fps), ($busy / 100 * 1000 / $fps * 30 / 10), ($busy / 100 * 1000 / $fps * 60 / 10)
