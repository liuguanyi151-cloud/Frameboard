[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)] [string] $Installer,
    [Parameter(Mandatory = $true)] [string] $ExpectedAsar
)

$ErrorActionPreference = 'Stop'
$setup = Get-Item -LiteralPath $Installer
if ($setup.Name -notmatch '^Frameboard-(\d+\.\d+\.\d+)-x64-setup\.exe$') {
    throw 'Select a Frameboard Windows x64 setup executable.'
}
$version = $Matches[1]
$asarHash = (Get-FileHash -LiteralPath $ExpectedAsar -Algorithm SHA256).Hash
$checksums = Join-Path $setup.DirectoryName "SHA256SUMS-$version.txt"
if (Test-Path -LiteralPath $checksums) {
    $setupEntry = '^([a-f0-9]{64})\s+\*?' + [regex]::Escape($setup.Name) + '$'
    $entry = Select-String -LiteralPath $checksums -Pattern $setupEntry
    if (@($entry).Count -ne 1 -or $entry.Matches[0].Groups[1].Value -ne (Get-FileHash -LiteralPath $setup.FullName -Algorithm SHA256).Hash) {
        throw "Installer checksum verification failed for $($setup.Name)."
    }
}

# Electron Builder uses the same app GUID for all releases of this application.
$appGuid = '2287f0a1-aece-5a95-8472-c4963f6ada20'
$uninstallKey = "Software\Microsoft\Windows\CurrentVersion\Uninstall\$appGuid"
$registered = @(
    Get-ItemProperty -LiteralPath "HKCU:\$uninstallKey", "HKLM:\$uninstallKey", "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\$appGuid" -ErrorAction SilentlyContinue
)
if ($registered | Where-Object { [version]$_.DisplayVersion -gt [version]$version }) {
    throw "A newer Frameboard version is already installed. Setup $version was skipped."
}

$packagePath = Join-Path $PSScriptRoot '..\package.json'
$package = Get-Content -LiteralPath $packagePath -Raw -Encoding UTF8 | ConvertFrom-Json
$productName = $package.build.productName
$running = @(Get-Process -Name $productName -ErrorAction SilentlyContinue)
foreach ($app in $running) {
    if ($app.MainWindowHandle -ne 0) {
        [void]$app.CloseMainWindow()
    }
}
if ($running.Count -gt 0) {
    Wait-Process -InputObject $running -Timeout 10 -ErrorAction SilentlyContinue
}
if (Get-Process -Name $productName -ErrorAction SilentlyContinue) {
    throw 'Frameboard is still running. Save any changes, close the app, and retry the update.'
}

$installScope = if ($registered | Where-Object { $_.PSPath -match 'HKEY_CURRENT_USER' }) {
    '/currentuser'
} elseif ($registered.Count -gt 0) {
    '/allusers'
} else {
    '/currentuser'
}
$result = Start-Process -FilePath $setup.FullName -ArgumentList '/S', $installScope -PassThru -Wait -WindowStyle Hidden
if ($result.ExitCode -ne 0) {
    throw "Frameboard setup exited with code $($result.ExitCode)."
}

$hive = if ($installScope -eq '/currentuser') { 'HKCU:' } else { 'HKLM:' }
$registration = Get-ItemProperty -LiteralPath "$hive\$uninstallKey"
$location = (Get-ItemProperty -LiteralPath "$hive\Software\$appGuid").InstallLocation
$appPath = Join-Path $location "$productName.exe"
$installedAsar = Join-Path $location 'resources\app.asar'
if ($registration.DisplayVersion -ne $version -or -not (Test-Path -LiteralPath $appPath -PathType Leaf) -or (Get-FileHash -LiteralPath $installedAsar -Algorithm SHA256).Hash -ne $asarHash) {
    throw "Could not verify the installed Frameboard $version files."
}

[pscustomobject]@{
    Version = $registration.DisplayVersion
    Application = $appPath
    AppAsarSHA256 = $asarHash
}
