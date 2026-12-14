param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:APPDATA 'nousquest-chrome'
$name = 'ai.nousquest.desktop'
$key = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$name"
if ($Uninstall) {
    if (Test-Path $key) { Remove-Item -LiteralPath $key }
    foreach ($file in @('enabled', 'desktop-managed', 'desktop.json', 'nousquest-chrome-host.exe', "$name.json")) {
        $path = Join-Path $root $file
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path }
    }
    Write-Host 'Chrome connector removed. Restart nousquest.'
    exit
}
$source = Join-Path $PSScriptRoot 'nousquest-chrome-host.exe'
if (!(Test-Path -LiteralPath $source -PathType Leaf)) { throw "Missing connector executable beside this script: $source" }
New-Item -ItemType Directory -Force -Path $root | Out-Null
$exe = Join-Path $root 'nousquest-chrome-host.exe'
Copy-Item -LiteralPath $source -Destination $exe -Force
$manifest = Join-Path $root "$name.json"
$json = @{
    name = $name
    description = 'nousquest Chrome connector'
    path = $exe
    type = 'stdio'
    allowed_origins = @('chrome-extension://cjfldfdnnbiegdoecpknfjjeaclbcemh/')
} | ConvertTo-Json
[IO.File]::WriteAllText($manifest, $json, [Text.UTF8Encoding]::new($false))
New-Item -Path $key -Force | Out-Null
Set-Item -Path $key -Value $manifest
$managed = Join-Path $root 'desktop-managed'
if (Test-Path -LiteralPath $managed) { Remove-Item -LiteralPath $managed }
New-Item -ItemType File -Force -Path (Join-Path $root 'enabled') | Out-Null
Write-Host 'Connector registered. Restart nousquest, then load the extension folder in chrome://extensions.'
