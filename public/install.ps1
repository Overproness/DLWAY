# Installs DLWAY Desktop on Windows.
#
#   irm https://dlway.org/install.ps1 | iex
#
# It downloads the newest Windows installer from dlway.org (which sends you on to the file on GitHub) and runs it. The
# installer puts DLWAY in your user folder, so no administrator rights are needed.
#
# Source: https://github.com/Overproness/DLWAY (public/install.ps1). Free for non-commercial use.
$ErrorActionPreference = 'Stop'

function Install-Dlway {
    $base = if ($env:DLWAY_BASE) { $env:DLWAY_BASE } else { 'https://dlway.org' }
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'DLWAY needs 64-bit Windows.' }

    $installer = Join-Path ([IO.Path]::GetTempPath()) ("dlway-setup-" + [Guid]::NewGuid().ToString('N') + '.exe')
    Write-Host 'Downloading DLWAY...'
    $previous = $ProgressPreference
    $ProgressPreference = 'SilentlyContinue' # the progress bar makes Invoke-WebRequest many times slower
    try {
        Invoke-WebRequest -Uri "$base/api/downloads/windows" -OutFile $installer -UseBasicParsing
    } finally {
        $ProgressPreference = $previous
    }
    if (-not (Test-Path $installer) -or (Get-Item $installer).Length -eq 0) { throw "The download failed. Download it from $base/download" }

    if ($env:DLWAY_DRY_RUN) {
        Write-Host "+ $installer /S"
    } else {
        Write-Host 'Installing...'
        $process = Start-Process -FilePath $installer -ArgumentList '/S' -Wait -PassThru
        if ($process.ExitCode -ne 0) { throw "The installer ended with code $($process.ExitCode)." }
    }
    Remove-Item $installer -Force -ErrorAction SilentlyContinue
    Write-Host ''
    Write-Host 'DLWAY is installed. Start it from the Start menu.'
}

Install-Dlway
