<#
  Builds the TASK-O-TRON home-screen widget APK with the bare Android SDK tools (no Gradle).

  Needs a JDK and the Android SDK with "platforms;android-35" and "build-tools;35.0.0" — by default
  looked for under %LOCALAPPDATA%\Android (see README.md). The server address is not in git: pass
  -ServerUrl once, or put  serverUrl=https://...  in local.properties next to this script.

  Output: build\taskotron-widget.apk, also published with a version.json to release\, where the
  server offers it to installed widgets as an update (GET /api/widget/app, /api/widget/app.apk).
#>
param([string]$ServerUrl)

$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$out = Join-Path $here 'build'

$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$jdk = if ($env:JAVA_HOME) { $env:JAVA_HOME } else {
    (Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Android') -Directory -Filter 'jdk-*' |
        Sort-Object Name -Descending | Select-Object -First 1).FullName
}
$bt = Join-Path $sdk 'build-tools\35.0.0'
$androidJar = Join-Path $sdk 'platforms\android-35\android.jar'
foreach ($p in @($jdk, $bt, $androidJar)) {
    if (-not $p -or -not (Test-Path $p)) { throw "Missing build tool: $p (see README.md)" }
}
$env:JAVA_HOME = $jdk
$env:PATH = "$jdk\bin;$env:PATH"

# The server address: from -ServerUrl (and remembered), else from local.properties.
$props = Join-Path $here 'local.properties'
if ($ServerUrl) {
    Set-Content -Path $props -Value "serverUrl=$ServerUrl" -Encoding ascii
} elseif (Test-Path $props) {
    $line = Get-Content $props | Where-Object { $_ -match '^\s*serverUrl\s*=' } | Select-Object -First 1
    if ($line) { $ServerUrl = ($line -split '=', 2)[1].Trim() }
}
if (-not $ServerUrl) { throw 'No server address: run  .\build.ps1 -ServerUrl https://<your-pc>.<tailnet>.ts.net' }
$ServerUrl = $ServerUrl.TrimEnd('/')

function Invoke-Tool {
    param([string]$Exe, [string[]]$ToolArgs)
    & $Exe @ToolArgs
    if ($LASTEXITCODE -ne 0) { throw "$(Split-Path $Exe -Leaf) failed ($LASTEXITCODE)" }
}

if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory -Force "$out\gen-res\values", "$out\gen", "$out\classes", "$out\dex" | Out-Null

$escaped = [Security.SecurityElement]::Escape($ServerUrl)
Set-Content -Path "$out\gen-res\values\config.xml" -Encoding utf8 -Value @"
<?xml version="1.0" encoding="utf-8"?>
<resources><string name="server_url" translatable="false">$escaped</string></resources>
"@

Write-Host 'Compiling resources...'
Invoke-Tool "$bt\aapt2.exe" @('compile', '--dir', "$here\res", '-o', "$out\res.zip")
Invoke-Tool "$bt\aapt2.exe" @('compile', '--dir', "$out\gen-res", '-o', "$out\gen-res.zip")
Invoke-Tool "$bt\aapt2.exe" @('link', '-o', "$out\unsigned.apk", '-I', $androidJar,
    '--manifest', "$here\AndroidManifest.xml", '--java', "$out\gen",
    '--min-sdk-version', '31', '--target-sdk-version', '35',
    "$out\res.zip", "$out\gen-res.zip")

Write-Host 'Compiling Java...'
$sources = @(Get-ChildItem "$here\src", "$out\gen" -Recurse -Filter '*.java' | ForEach-Object { $_.FullName })
Invoke-Tool 'javac' (@('--release', '11', '-nowarn', '-classpath', $androidJar, '-d', "$out\classes") + $sources)
Invoke-Tool 'jar' @('cf', "$out\classes.jar", '-C', "$out\classes", '.')
Invoke-Tool "$bt\d8.bat" @('--release', '--min-api', '31', '--lib', $androidJar, '--output', "$out\dex", "$out\classes.jar")

Write-Host 'Packaging...'
Push-Location "$out\dex"
try { Invoke-Tool "$bt\aapt.exe" @('add', "$out\unsigned.apk", 'classes.dex') | Out-Null } finally { Pop-Location }
Invoke-Tool "$bt\zipalign.exe" @('-f', '-p', '4', "$out\unsigned.apk", "$out\aligned.apk")

# One signing key per machine, kept outside the repo: an update must be signed with the same key.
$keystore = Join-Path $env:USERPROFILE '.android\taskotron-widget.jks'
if (-not (Test-Path $keystore)) {
    New-Item -ItemType Directory -Force (Split-Path $keystore) | Out-Null
    Invoke-Tool 'keytool' @('-genkeypair', '-keystore', $keystore, '-alias', 'widget', '-keyalg', 'RSA',
        '-keysize', '2048', '-validity', '10000', '-storepass', 'android', '-keypass', 'android',
        '-dname', 'CN=TASK-O-TRON Widget')
}
$apk = "$out\taskotron-widget.apk"
Invoke-Tool "$bt\apksigner.bat" @('sign', '--ks', $keystore, '--ks-pass', 'pass:android',
    '--key-pass', 'pass:android', '--out', $apk, "$out\aligned.apk")
Invoke-Tool "$bt\apksigner.bat" @('verify', $apk)

# Publish for the widget's self-update: the APK first, then the version that announces it.
$manifest = [xml](Get-Content "$here\AndroidManifest.xml" -Raw)
$ns = 'http://schemas.android.com/apk/res/android'
$code = [int]$manifest.manifest.GetAttribute('versionCode', $ns)
$name = $manifest.manifest.GetAttribute('versionName', $ns)
$release = Join-Path $here 'release'
New-Item -ItemType Directory -Force $release | Out-Null
Copy-Item $apk (Join-Path $release 'taskotron-widget.apk') -Force
Set-Content -Path (Join-Path $release 'version.json') -Encoding ascii -NoNewline -Value (
    @{ versionCode = $code; versionName = $name } | ConvertTo-Json -Compress)

Write-Host "Built $apk (version $name, code $code) for $ServerUrl"
