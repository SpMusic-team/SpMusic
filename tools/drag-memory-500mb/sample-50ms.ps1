<#
  50 ms external per-PID memory sampler for drag-memory-500mb.
  Records WorkingSetPrivate (Task Manager "Memory" column), WorkingSet64, PrivateUsage,
  process role (app/browser/renderer/gpu/utility), monotonic time, intervalMs, and tickCostMs.
#>
param(
  [Parameter(Mandatory = $true)][int]$RootPid,
  [Parameter(Mandatory = $true)][string]$OutCsv,
  [ValidateRange(10, 60000)][int]$IntervalMs = 50,
  [ValidateRange(1, 86400)][int]$DurationSeconds = 600,
  [string]$StopFile,
  [switch]$SampleCpu,
  [string]$SeedPids = ''
)
$ErrorActionPreference = 'Stop'

if (-not ('Drag500Memory' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

public static class Drag500Memory
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct ProcessEntry
    {
        public uint Size, Usage, Id;
        public UIntPtr DefaultHeap;
        public uint ModuleId, ThreadCount, ParentId;
        public int BasePriority;
        public uint Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MemoryCounters
    {
        public uint Size, PageFaultCount;
        public UIntPtr PeakWorkingSet, WorkingSet, QuotaPeakPaged, QuotaPaged,
            QuotaPeakNonPaged, QuotaNonPaged, PagefileUsage, PeakPagefileUsage,
            PrivateUsage, PrivateWorkingSet;
        public ulong SharedCommit;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern SafeFileHandle CreateToolhelp32Snapshot(uint flags, uint processId);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool Process32First(SafeFileHandle snapshot, ref ProcessEntry entry);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool Process32Next(SafeFileHandle snapshot, ref ProcessEntry entry);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern SafeProcessHandle OpenProcess(uint access, bool inherit, int id);
    [DllImport("psapi.dll", SetLastError = true)]
    private static extern bool GetProcessMemoryInfo(SafeProcessHandle process, ref MemoryCounters counters, uint size);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetProcessTimes(SafeProcessHandle process, out long creation, out long exit, out long kernel, out long user);

    public static double CpuMs(int id)
    {
        long creation, exit, kernel, user;
        using (var process = OpenProcess(0x1000, false, id))
        {
            if (process.IsInvalid || !GetProcessTimes(process, out creation, out exit, out kernel, out user))
                throw new Win32Exception();
            return (kernel + user) / 10000.0;
        }
    }

    public static ProcessEntry[] Snapshot(int rootPid)
    {
        const uint SnapshotProcesses = 0x00000002;
        const int NoMoreFiles = 18;
        var entries = new List<ProcessEntry>();
        using (var snapshot = CreateToolhelp32Snapshot(SnapshotProcesses, 0))
        {
            if (snapshot.IsInvalid) throw new Win32Exception();
            var entry = new ProcessEntry { Size = (uint)Marshal.SizeOf(typeof(ProcessEntry)) };
            if (!Process32First(snapshot, ref entry)) throw new Win32Exception();
            // Filter before marshalling into PowerShell. The old loop boxed
            // every unrelated desktop process on every 50 ms tick.
            do {
                if (entry.Id == rootPid || string.Equals(entry.Name, "msedgewebview2.exe", StringComparison.OrdinalIgnoreCase))
                    entries.Add(entry);
            } while (Process32Next(snapshot, ref entry));
            var error = Marshal.GetLastWin32Error();
            if (error != NoMoreFiles) throw new Win32Exception(error);
        }
        return entries.ToArray();
    }

    public static bool TryMemory(int id, out MemoryCounters counters)
    {
        const uint QueryLimitedInformation = 0x1000;
        counters = new MemoryCounters { Size = (uint)Marshal.SizeOf(typeof(MemoryCounters)) };
        using (var process = OpenProcess(QueryLimitedInformation, false, id))
        {
            return !process.IsInvalid && GetProcessMemoryInfo(process, ref counters, counters.Size);
        }
    }
}
'@
}

$outDir = Split-Path -Parent $OutCsv
if ($outDir -and -not (Test-Path -LiteralPath $outDir)) { New-Item -ItemType Directory -Force -Path $outDir | Out-Null }
$tickCsv = [System.IO.Path]::ChangeExtension($OutCsv, '.ticks.csv')

$root = Get-Process -Id $RootPid -ErrorAction Stop
$rootStartUtc = $root.StartTime.ToUniversalTime()

$probe = [Drag500Memory+MemoryCounters]::new()
if (-not ([Drag500Memory]::TryMemory($PID, [ref]$probe) -and $probe.PrivateWorkingSet.ToUInt64() -gt 0)) {
  throw 'GetProcessMemoryInfo EX2 (PrivateWorkingSet) unavailable'
}

$roleMap = @{}
$writer = [System.IO.StreamWriter]::new($OutCsv, $false)
$writer.AutoFlush = $true
$tickWriter = [System.IO.StreamWriter]::new($tickCsv, $false)
$tickWriter.AutoFlush = $true
$clock = [System.Diagnostics.Stopwatch]::StartNew()
$tickIndex = 0
$lastTickMs = 0.0
$cpuWriter = $null
$nextCpuMs = 0
$header = 'monoMs,utcMs,pid,name,role,private_working_set,working_set,private_bytes,intervalMs,tickCostMs,tickIndex'
try {
  if ($SampleCpu) {
    $cpuWriter = [System.IO.StreamWriter]::new((Join-Path (Split-Path -Parent $OutCsv) 'cpu.csv'), $false)
    $cpuWriter.WriteLine('monoMs,utcMs,pid,name,role,cpuMs,tickIndex')
  }
  $writer.WriteLine($header)
  $tickWriter.WriteLine('tickIndex,monoMs,utcMs,intervalMs,tickCostMs,processCount,groupPrivateWorkingSetBytes,groupPrivateBytes')
  while ($clock.Elapsed.TotalSeconds -lt $DurationSeconds) {
    if ($StopFile -and (Test-Path -LiteralPath $StopFile)) { break }
    if ($root.HasExited) { break }
    $tickStartedMs = $clock.Elapsed.TotalMilliseconds
    $processes = @{}
    # A Windows parent PID can outlive its process and be reused by the
    # bench. Only follow links through this app and its WebView2 processes.
    foreach ($entry in [Drag500Memory]::Snapshot($RootPid)) {
      $processes[[int]$entry.Id] = $entry
    }
    if (-not $processes.ContainsKey($RootPid)) { break }

    $seedSet = @{ $RootPid = $true }
    if ($SeedPids) {
      foreach ($sp in ($SeedPids -split ',')) {
        $n = 0
        if ([int]::TryParse($sp.Trim(), [ref]$n) -and $processes.ContainsKey($n)) { $seedSet[$n] = $true }
      }
    }
    $owned = @()
    foreach ($entry in $processes.Values) {
      if ($seedSet.ContainsKey([int]$entry.Id)) { $owned += $entry; continue }
      $current = $entry
      for ($depth = 0; $depth -lt 32; $depth++) {
        $parentKey = [int]$current.ParentId
        if ($seedSet.ContainsKey($parentKey)) { $owned += $entry; break }
        if ($parentKey -eq [int]$current.Id) { break }
        if (-not $processes.ContainsKey($parentKey)) { break }
        $current = $processes[$parentKey]
      }
    }
    $liveIds = @{}
    foreach ($entry in $owned) { $liveIds[[int]$entry.Id] = $true }
    foreach ($tracked in @($roleMap.Keys)) { if (-not $liveIds.ContainsKey($tracked)) { $roleMap.Remove($tracked) } }

    $unknown = @($owned | Where-Object { $_.Id -ne $RootPid -and -not $roleMap.ContainsKey([int]$_.Id) })
    if ($unknown.Count -gt 0) {
      $filter = ($unknown | ForEach-Object { 'ProcessId = {0}' -f $_.Id }) -join ' OR '
      foreach ($proc in Get-CimInstance Win32_Process -Filter $filter -Property 'ProcessId', 'CommandLine', 'CreationDate' -ErrorAction SilentlyContinue) {
        if ($proc.CreationDate -and $proc.CreationDate.ToUniversalTime() -lt $rootStartUtc) {
          $roleMap[[int]$proc.ProcessId] = 'predates-root'
          continue
        }
        if ($null -eq $proc.CommandLine) { continue }
        $roleMap[[int]$proc.ProcessId] = switch -Regex ($proc.CommandLine) {
          '--type=gpu-process' { 'gpu'; break }
          '--type=renderer' { 'renderer'; break }
          '--type=utility' { 'utility'; break }
          '--type=crashpad-handler' { 'crashpad'; break }
          default { 'browser' }
        }
      }
    }

    $utcMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $monoMs = [int][math]::Round($tickStartedMs)
    $gapMs = if ($tickIndex -eq 0) { 0 } else { [int][math]::Round($tickStartedMs - $lastTickMs) }
    [uint64]$groupPws = 0
    [uint64]$groupPb = 0
    $tickRows = @()
    foreach ($entry in $owned) {
      $id = [int]$entry.Id
      if ($roleMap[$id] -eq 'predates-root') { continue }
      $role = if ($id -eq $RootPid) { 'app' } else { if ($roleMap.ContainsKey($id)) { $roleMap[$id] } else { 'unknown' } }
      [uint64]$pws = 0; [uint64]$ws = 0; [uint64]$pb = 0
      if (-not [Drag500Memory]::TryMemory($id, [ref]$probe)) { continue }
      $pws = $probe.PrivateWorkingSet.ToUInt64()
      $ws = $probe.WorkingSet.ToUInt64()
      $pb = $probe.PrivateUsage.ToUInt64()
      $groupPws += $pws
      $groupPb += $pb
      $tickRows += [pscustomobject]@{
        id = $id; name = [IO.Path]::GetFileNameWithoutExtension($entry.Name); role = $role
        pws = $pws; ws = $ws; pb = $pb
      }
    }
    if ($cpuWriter -and $monoMs -ge $nextCpuMs) {
      foreach ($r in $tickRows) {
        $cpu = [Drag500Memory]::CpuMs($r.id).ToString('F3', [Globalization.CultureInfo]::InvariantCulture)
        $cpuWriter.WriteLine(('{0},{1},{2},{3},{4},{5},{6}' -f $monoMs, $utcMs, $r.id, $r.name, $r.role, $cpu, $tickIndex))
      }
      $nextCpuMs += 250
    }
    $tickCostMs = [int][math]::Round($clock.Elapsed.TotalMilliseconds - $tickStartedMs)
    $lines = foreach ($r in $tickRows) {
      '{0},{1},{2},{3},{4},{5},{6},{7},{8},{9},{10}' -f $monoMs, $utcMs, $r.id, $r.name, $r.role, $r.pws, $r.ws, $r.pb, $gapMs, $tickCostMs, $tickIndex
    }
    if ($lines) { $writer.WriteLine(($lines -join [Environment]::NewLine)) }
    $tickWriter.WriteLine(('{0},{1},{2},{3},{4},{5},{6},{7}' -f $tickIndex, $monoMs, $utcMs, $gapMs, $tickCostMs, $tickRows.Count, $groupPws, $groupPb))
    $tickIndex++
    $lastTickMs = $tickStartedMs
    $wait = [int][math]::Floor($IntervalMs - ($clock.Elapsed.TotalMilliseconds - $tickStartedMs))
    if ($wait -gt 0) { Start-Sleep -Milliseconds $wait }
  }
}
finally {
  if ($cpuWriter) { $cpuWriter.Dispose() }
  $writer.Dispose(); $tickWriter.Dispose(); $root.Dispose()
  [pscustomobject]@{
    outCsv = $OutCsv; ticksCsv = $tickCsv; ticks = $tickIndex
    intervalMs = $IntervalMs; source = 'GetProcessMemoryInfo EX2 (WorkingSetPrivate)'
    rootPid = $RootPid; rootStartUtc = $rootStartUtc.ToString('o')
  } | ConvertTo-Json -Compress
}
