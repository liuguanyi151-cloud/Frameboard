$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$archive = Join-Path $projectRoot 'resources/ffmpeg.zip'
$expected = '4e2837040919c282046c72abe06b5b5b399ad6bd595b838165c578bb56fd296e'
if (-not (Test-Path -LiteralPath $archive)) {
    $url = 'https://github.com/liuguanyi151-cloud/Frameboard/releases/download/v1.0.41/ffmpeg.zip'
    $temp = "$archive.$([guid]::NewGuid()).part"
    try {
        Invoke-WebRequest -Uri $url -OutFile $temp -UseBasicParsing
        if ((Get-FileHash -LiteralPath $temp -Algorithm SHA256).Hash -ne $expected) {
            throw 'FFmpeg 校验失败。请重新下载固定版本。'
        }
        Move-Item -LiteralPath $temp -Destination $archive
    } finally {
        Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue
    }
}
$actual = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLower()
$stableExpected = '8bb18e29b002851b5c2cc765e575162ee1636263f7d900f79f62409d106138c9'
if ($actual -ne $expected -and $actual -ne $stableExpected) { throw 'FFmpeg 校验失败。请使用交付归档 resources/ffmpeg.zip，禁止静默采用新版本。' }
$mediaRoot = Join-Path $projectRoot 'resources/media'
Expand-Archive -LiteralPath $archive -DestinationPath $mediaRoot -Force
$stableFolder = Join-Path $mediaRoot 'ffmpeg-n8.1.2-52-g5a03dfa0f6-win64-lgpl-shared-8.1'
$normalizedFolder = Join-Path $mediaRoot 'ffmpeg-n8.1-latest-win64-lgpl-shared-8.1'
if ((Test-Path -LiteralPath $stableFolder) -and -not (Test-Path -LiteralPath $normalizedFolder)) {
    $resolvedStable = (Resolve-Path -LiteralPath $stableFolder).Path
    if (-not $resolvedStable.StartsWith((Resolve-Path -LiteralPath $mediaRoot).Path + '\')) { throw '媒体组件路径越界' }
    Rename-Item -LiteralPath $resolvedStable -NewName 'ffmpeg-n8.1-latest-win64-lgpl-shared-8.1'
}
Write-Output '随包媒体组件已准备完毕。'
