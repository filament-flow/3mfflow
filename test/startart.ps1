# Prüft unter Windows, wie das Fenster nach dem Start aussieht: tray (unsichtbar), minimized, window.
param([string]$Exe, [string]$Config, [string]$Arg, [string]$Proc, [string]$Base)
$ErrorActionPreference = 'Stop'
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class Win {
  delegate bool CB(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(CB c, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  public static string State(int[] pids) {
    var r = "tray"; var set = new HashSet<int>(pids);
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); var c = new StringBuilder(99); GetClassName(h, c, 99);
      if (set.Contains((int)p) && c.ToString() == "Chrome_WidgetWin_1" && IsWindowVisible(h)) {
        var t = new StringBuilder(200); GetWindowText(h, t, 200);
        if (t.Length > 0) r = IsIconic(h) ? "minimized" : IsZoomed(h) ? "window-max" : "window"; }
      return true; }, IntPtr.Zero);
    return r; }
}
"@
function Stop-App { Get-Process $Proc -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep 2 }
function State { [Win]::State(@(Get-Process $Proc | ForEach-Object Id)) }
function Check($was, $soll) { $ist = State; Write-Host "$was -> $ist (soll $soll)"; if ($ist -ne $soll) { throw "$was : $ist statt $soll" } }
New-Item -ItemType Directory -Force (Split-Path $Config) | Out-Null
$max = $Base -match '"maximized":\s*true'
$offen = if ($max) { 'window-max' } else { 'window' }
foreach ($m in 'tray', 'minimized', 'window') {
  Stop-App
  $c = $Base | ConvertFrom-Json; $c | Add-Member startMode $m -Force
  [IO.File]::WriteAllText($Config, ($c | ConvertTo-Json -Depth 5))
  Start-Process $Exe -ArgumentList $Arg; Start-Sleep 10
  Check "Windows-Start, $m" $(if ($m -eq 'window') { $offen } else { $m })
  Start-Process $Exe -ArgumentList $Arg; Start-Sleep 5
  Check "zweiter Autostart, $m" $(if ($m -eq 'window') { $offen } else { $m })
  Start-Process $Exe; Start-Sleep 5
  Check "danach Doppelklick, $m" $offen
}
Stop-App
$run = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$e = @($run.PSObject.Properties | Where-Object { $_.Value -like "*$Proc.exe*" })
$e | ForEach-Object { Write-Host "Autostart-Eintrag: $($_.Name) = $($_.Value)" }
if ($e.Count -ne 1 -or $e[0].Value -notlike "*$Arg*") { throw 'Autostart-Eintrag falsch oder doppelt' }
Write-Host 'Startart ok'
