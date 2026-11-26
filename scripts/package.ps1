# Builds dist/job-auto-apply-v<version>.zip for the GitHub Releases page.
#   - manifest.json sits at the zip root (what "Load unpacked" needs after unzipping)
#   - entry paths use forward slashes
#   - dev-only files (docs, scripts, .github, README, git data) are left out
# Usage (from any folder):  powershell -ExecutionPolicy Bypass -File scripts\package.ps1
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$manifest = Get-Content (Join-Path $root 'manifest.json') -Raw | ConvertFrom-Json
$version = $manifest.version

$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null
$zipPath = Join-Path $dist "job-auto-apply-v$version.zip"
if (Test-Path $zipPath) { Remove-Item $zipPath }

$excludeTop  = @('.git', '.github', 'docs', 'scripts', 'dist', 'node_modules')
$excludeFile = @('.gitignore', 'README.md')

$files = Get-ChildItem $root -Recurse -File | Where-Object {
    $rel = $_.FullName.Substring($root.Length + 1)
    $top = ($rel -split '[\\/]')[0]
    ($excludeTop -notcontains $top) -and ($excludeFile -notcontains $_.Name) -and ($_.Name -notlike '__*')
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open($zipPath, 'Create')
try {
    foreach ($f in $files) {
        $entry = $f.FullName.Substring($root.Length + 1).Replace('\', '/')
        [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f.FullName, $entry, 'Optimal')
    }
}
finally { $zip.Dispose() }

$size = [math]::Round((Get-Item $zipPath).Length / 1KB)
Write-Host "Built $zipPath ($size KB, $($files.Count) files)"
