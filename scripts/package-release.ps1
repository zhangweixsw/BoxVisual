param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$Documentation,
    [Parameter(Mandatory)][string]$Destination
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$config = Get-Content -Raw -Encoding UTF8 (Join-Path $root 'src-tauri/tauri.conf.json') | ConvertFrom-Json
$version = $config.version
$installerPath = (Resolve-Path -LiteralPath $Installer).Path
$signature = (Get-Content -Raw -LiteralPath ($installerPath + '.sig')).Trim()
if (-not $signature) { throw 'Installer signature is empty.' }
if ((Get-Item -LiteralPath $installerPath).VersionInfo.FileVersion -notmatch "^$([regex]::Escape($version))(\.|$)") {
    throw 'Installer file version differs from the release version.'
}

$release = New-Item -ItemType Directory -Path $Destination
$prefix = "BoxVisual-v$version-Windows-x64"
$setupName = "$prefix-setup.exe"
$setup = Join-Path $release.FullName $setupName
Copy-Item -LiteralPath $installerPath -Destination $setup
Copy-Item -LiteralPath ($installerPath + '.sig') -Destination ($setup + '.sig')
$sha256 = (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant()
$zip = Join-Path $release.FullName "$prefix.zip"
$packageFiles = @($setup, (Join-Path $root 'LICENSE'))
$packageFiles += Get-ChildItem -LiteralPath $Documentation -File -Filter '*.md' | Select-Object -ExpandProperty FullName
Compress-Archive -LiteralPath $packageFiles -DestinationPath $zip
$zipSha = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
@("$sha256  $setupName", "$zipSha  $prefix.zip") |
    Set-Content -Encoding ascii (Join-Path $release.FullName 'SHA256SUMS.txt')

[ordered]@{
    version = $version
    platforms = @{
        'windows-x86_64' = [ordered]@{
            url = "https://github.com/zhangweixsw/BoxVisual/releases/download/v$version/$setupName"
            signature = $signature
            sha256 = $sha256
            size = (Get-Item -LiteralPath $setup).Length
        }
    }
} | ConvertTo-Json -Depth 6 | Set-Content -Encoding ascii (Join-Path $release.FullName 'latest.json')
