import { execFile } from 'node:child_process';
import path from 'node:path';

/**
 * Unity handles requests from the app only while its window is active: a minimised or background editor
 * keeps them waiting. This finds the editor that has the project open and brings it to the front.
 * The project path is passed in an environment variable, never inside the script text.
 */
const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -Name W -Namespace BaekhoUnity -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h,int c); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h); [DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr h);'
$want = [System.IO.Path]::GetFullPath($env:BAEKHO_UNITY_PROJECT).TrimEnd('\\').ToLowerInvariant()
foreach ($p in Get-CimInstance Win32_Process -Filter "Name='Unity.exe'") {
  $line = [string]$p.CommandLine
  if ($line -match '(?i)-batchmode') { continue }
  if ($line -notmatch '(?i)-projectpath\\s+("([^"]+)"|(\\S+))') { continue }
  $path = if ($matches[2]) { $matches[2] } else { $matches[3] }
  try { $path = [System.IO.Path]::GetFullPath($path).TrimEnd('\\').ToLowerInvariant() } catch { continue }
  if ($path -ne $want) { continue }
  $h = (Get-Process -Id $p.ProcessId).MainWindowHandle
  if ($h -eq 0) { continue }
  if ([BaekhoUnity.W]::IsIconic($h)) { [BaekhoUnity.W]::ShowWindow($h, 9) | Out-Null }
  [BaekhoUnity.W]::SetForegroundWindow($h) | Out-Null
  'found'; exit 0
}
'missing'
`;

export function bringUnityToFront(projectPath: string): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT],
      { windowsHide: true, timeout: 15_000, env: { ...process.env, BAEKHO_UNITY_PROJECT: path.resolve(projectPath) } },
      (error, stdout) => resolve(!error && String(stdout).includes('found')));
  });
}
