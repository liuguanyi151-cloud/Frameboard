$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
$destination=Join-Path $projectRoot 'release/Frameboard-1.0.27-source.zip'
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
$output=[System.IO.File]::Open($destination,[System.IO.FileMode]::Create)
$archive=[System.IO.Compression.ZipArchive]::new($output,[System.IO.Compression.ZipArchiveMode]::Create)
try {
  $include=@('src','desktop','scripts','tests','docs','resources/sources','resources/brand.svg','resources/icon.ico','resources/icon.png','resources/ffmpeg.zip','fixtures/中文 素材/Big Buck Bunny 4K 已移动.mp4','package.json','package-lock.json','tsconfig.json','vite.config.mjs','index.html','README.md','.gitignore')
  foreach($relative in $include){
    $target=Join-Path $projectRoot $relative
    $files=if(Test-Path -LiteralPath $target -PathType Container){Get-ChildItem -LiteralPath $target -Recurse -File}else{Get-Item -LiteralPath $target}
    foreach($file in $files){
      $entryName=$file.FullName.Substring($projectRoot.Length+1).Replace('\','/')
      if($entryName -like 'docs/ui-prototype/*' -or $entryName -match '^docs/(concept|screenshots(?!-1\.0\.27)|.*1\.0\.(?:[0-9]|1[0-9]|2[0-6])(?:[./-]))'){continue}
      [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$file.FullName,$entryName,[System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
  }
} finally {$archive.Dispose();$output.Dispose()}
Get-Item -LiteralPath $destination | Select-Object FullName,Length
