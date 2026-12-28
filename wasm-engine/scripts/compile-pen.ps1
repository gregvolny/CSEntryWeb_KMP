# Compiles a CSPro data entry application (.ent) into the file that the web engine runs (.pen).
#
# The web engine, like CSEntry for Android, runs compiled applications only. The compiler is part of
# CSPro for Windows, so this script needs a CSPro of the engine's version installed on Windows:
#
#   powershell -File scripts\compile-pen.ps1 -Application tests\fixtures\web-checks\WebChecks.ent
#
# CSEntry opens no window to compile. When it cannot compile the application it shows a message and
# waits; this script prints the message and stops the CSEntry that it started.
param(
    [Parameter(Mandatory = $true)][string]$Application,
    # where to write the compiled application (the default is beside the .ent)
    [string]$Pen,
    # the CSEntry.exe to use (the default is the newest one in Program Files)
    [string]$CSEntry,
    [int]$TimeoutSeconds = 60
)

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class PenCompilerWindows
{
    delegate bool EnumProc(IntPtr window, IntPtr parameter);

    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr parameter);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc callback, IntPtr parameter);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int count);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr wParam, StringBuilder lParam, uint flags, uint timeout, out IntPtr result);

    const uint WM_GETTEXT = 0x000D;
    const uint SMTO_ABORTIFHUNG = 0x0002;

    static string TextOf(IntPtr window)
    {
        StringBuilder text = new StringBuilder(16384);
        IntPtr result;
        SendMessageTimeout(window, WM_GETTEXT, (IntPtr)text.Capacity, text, SMTO_ABORTIFHUNG, 1000, out result);
        return text.ToString().Trim();
    }

    // what each dialog of the process says: its title and the text of its controls
    public static List<string> DialogTexts(int processId)
    {
        List<string> texts = new List<string>();

        EnumWindows((window, parameter) =>
        {
            uint owner;
            GetWindowThreadProcessId(window, out owner);
            if (owner != (uint)processId) return true;

            StringBuilder className = new StringBuilder(256);
            GetClassName(window, className, className.Capacity);
            if (className.ToString() != "#32770") return true;

            List<string> parts = new List<string>();
            string title = TextOf(window);
            if (title.Length > 0) parts.Add(title);

            EnumChildWindows(window, (child, unused) =>
            {
                string text = TextOf(child);
                if (text.Length > 0) parts.Add(text);
                return true;
            }, IntPtr.Zero);

            if (parts.Count > 0) texts.Add(string.Join("\n", parts));
            return true;
        }, IntPtr.Zero);

        return texts;
    }
}
'@

$applicationPath = (Resolve-Path -LiteralPath $Application).Path

if (-not $Pen) {
    $penPath = [System.IO.Path]::ChangeExtension($applicationPath, '.pen')
} elseif ([System.IO.Path]::IsPathRooted($Pen)) {
    $penPath = $Pen
} else {
    $penPath = Join-Path (Get-Location).Path $Pen
}

if (-not $CSEntry) {
    $installed = @(Get-ChildItem -Path (Join-Path $env:ProgramFiles 'CSPro *\CSEntry.exe'), (Join-Path ${env:ProgramFiles(x86)} 'CSPro *\CSEntry.exe') -ErrorAction SilentlyContinue |
                     Sort-Object { [version]$_.VersionInfo.FileVersion } -Descending)
    if ($installed.Count -eq 0) { throw 'CSEntry.exe was not found in Program Files. Install CSPro, or give its place with -CSEntry.' }
    $CSEntry = $installed[0].FullName
}

Write-Host "Compiling $applicationPath"
Write-Host "with      $CSEntry ($((Get-Item -LiteralPath $CSEntry).VersionInfo.FileVersion))"

if (Test-Path -LiteralPath $penPath) { Remove-Item -LiteralPath $penPath -Force }

$info = New-Object System.Diagnostics.ProcessStartInfo
$info.FileName = $CSEntry
$info.Arguments = '"{0}" /pen /binaryName "{1}"' -f $applicationPath, $penPath
$info.WorkingDirectory = Split-Path -Parent $applicationPath
$info.UseShellExecute = $false

$process = [System.Diagnostics.Process]::Start($info)
$deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
$ended = $false
$said = @()

while (-not $ended -and [DateTime]::UtcNow -lt $deadline) {
    $ended = $process.WaitForExit(500)
    if ($ended) { break }

    $said = @([PenCompilerWindows]::DialogTexts($process.Id))
    if ($said.Count -gt 0) { break }
}

if (-not $ended) {
    try { $process.Kill() } catch { }
    $process.WaitForExit(15000) | Out-Null
}

# a compiled application that was started but not finished is of no use
if ((Test-Path -LiteralPath $penPath) -and ((Get-Item -LiteralPath $penPath).Length -eq 0)) { Remove-Item -LiteralPath $penPath -Force }

# CSEntry lists the errors of the logic in a file beside the application
$errorList = "$applicationPath.err"

if ($said.Count -gt 0) {
    Write-Host 'CSEntry did not compile the application. It said:' -ForegroundColor Red
    $said | ForEach-Object { Write-Host $_ }

    if (Test-Path -LiteralPath $errorList) {
        Write-Host ''
        Get-Content -LiteralPath $errorList -Encoding UTF8 | Where-Object { $_ -match '^(ERROR|WARNING)' } | ForEach-Object { Write-Host $_ }
        Remove-Item -LiteralPath $errorList -Force
    }

    exit 1
}

if (-not $ended) {
    Write-Host "CSEntry did not end within $TimeoutSeconds seconds and was stopped." -ForegroundColor Red
    exit 1
}

if (-not (Test-Path -LiteralPath $penPath)) {
    Write-Host 'CSEntry ended without writing the compiled application.' -ForegroundColor Red
    exit 1
}

Write-Host ("Wrote     {0} ({1} bytes)" -f $penPath, (Get-Item -LiteralPath $penPath).Length)
