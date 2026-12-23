# Installs the newest build into an existing Vencord installation. Afterwards Vencord updates itself from this repo.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$files = "patcher.js", "preload.js", "renderer.js", "renderer.css"
$dist = Join-Path $env:APPDATA "Vencord\dist"
if (-not (Test-Path "$dist\patcher.js")) { throw "Vencord ist nicht installiert: $dist" }

$release = Invoke-RestMethod "https://api.github.com/repos/Maxamax1/vencord-oneko-travel/releases/latest"
$temp = Join-Path ([IO.Path]::GetTempPath()) ("vencord-" + [guid]::NewGuid())
$backup = Join-Path $env:APPDATA ("Vencord\dist-backup-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
New-Item -ItemType Directory $temp, $backup | Out-Null
try {
    # Download everything first, so a failure never leaves a half replaced installation
    foreach ($file in $files) {
        $asset = $release.assets | Where-Object name -eq $file
        if (-not $asset) { throw "$file fehlt im Release" }
        Invoke-WebRequest $asset.browser_download_url -OutFile "$temp\$file" -UseBasicParsing
    }
    Copy-Item "$dist\*" $backup
    foreach ($file in $files) { Copy-Item "$temp\$file" "$dist\$file" -Force }
} finally {
    Remove-Item $temp -Recurse -Force
}
Write-Host "$($release.name) installiert. Backup: $backup"
Write-Host "Jetzt alle Discord-Clients komplett beenden und neu starten."
