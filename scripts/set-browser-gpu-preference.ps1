<#
Sets the Windows per-app GPU preference ("High performance" / dedicated GPU) for installed
browsers by writing to HKCU\Software\Microsoft\DirectX\UserGpuPreferences -- the same registry
location that Settings > System > Display > Graphics writes to. User-scope only, fully reversible.

Usage:
  pwsh -File scripts/set-browser-gpu-preference.ps1            # apply to all detected browsers
  pwsh -File scripts/set-browser-gpu-preference.ps1 -WhatIf     # preview only, no changes
  pwsh -File scripts/set-browser-gpu-preference.ps1 -Revert     # remove the preference entries this script manages
#>

[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [switch]$Revert
)

$RegPath = "HKCU:\Software\Microsoft\DirectX\UserGpuPreferences"

function Show-DetectedGpus {
  Write-Host "Detected GPUs:" -ForegroundColor Cyan
  Get-CimInstance Win32_VideoController | ForEach-Object {
    $kind = if ($_.Name -match 'NVIDIA|AMD|Radeon|GeForce') { 'likely dedicated' }
            elseif ($_.Name -match 'Intel|Microsoft Basic') { 'likely integrated' }
            else { 'unknown' }
    Write-Host ("  - {0}  [{1}]" -f $_.Name, $kind)
  }
  Write-Host ""
}

# exe name -> list of candidate install locations (globs)
$Browsers = @{
  "chrome.exe"  = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
                     "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
                     "$env:LocalAppData\Google\Chrome\Application\chrome.exe")
  "msedge.exe"  = @("$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
                     "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe")
  "firefox.exe" = @("$env:ProgramFiles\Mozilla Firefox\firefox.exe",
                     "${env:ProgramFiles(x86)}\Mozilla Firefox\firefox.exe")
  "brave.exe"   = @("$env:ProgramFiles\BraveSoftware\Brave-Browser\Application\brave.exe",
                     "${env:ProgramFiles(x86)}\BraveSoftware\Brave-Browser\Application\brave.exe",
                     "$env:LocalAppData\BraveSoftware\Brave-Browser\Application\brave.exe")
  "vivaldi.exe" = @("$env:ProgramFiles\Vivaldi\Application\vivaldi.exe",
                     "${env:ProgramFiles(x86)}\Vivaldi\Application\vivaldi.exe",
                     "$env:LocalAppData\Vivaldi\Application\vivaldi.exe")
  "opera.exe"   = @("$env:LocalAppData\Programs\Opera\opera.exe",
                     "${env:ProgramFiles}\Opera\opera.exe",
                     "${env:ProgramFiles(x86)}\Opera\opera.exe")
}

Show-DetectedGpus

if (-not (Test-Path $RegPath)) {
  New-Item -Path $RegPath -Force | Out-Null
}

$applied = @()
$missing = @()

foreach ($exe in $Browsers.Keys) {
  $found = $Browsers[$exe] | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
  if (-not $found) {
    $missing += $exe
    continue
  }

  if ($Revert) {
    if (Get-ItemProperty -Path $RegPath -Name $found -ErrorAction SilentlyContinue) {
      Remove-ItemProperty -Path $RegPath -Name $found -WhatIf:$WhatIfPreference
      $applied += $found
    }
  } else {
    # GpuPreference=2 = High performance (dedicated GPU); 1 = power saving; 0 = system default
    Set-ItemProperty -Path $RegPath -Name $found -Value "GpuPreference=2;" -WhatIf:$WhatIfPreference
    $applied += $found
  }
}

if ($Revert) {
  Write-Host "Removed GPU preference for:" -ForegroundColor Yellow
} else {
  Write-Host "Set 'High performance' (dedicated GPU) preference for:" -ForegroundColor Green
}
$applied | ForEach-Object { Write-Host "  - $_" }

if ($missing.Count -gt 0) {
  Write-Host "`nNot found / not installed, skipped:" -ForegroundColor DarkGray
  $missing | ForEach-Object { Write-Host "  - $_" }
}

Write-Host "`nRestart the browser(s) for the change to take effect."
