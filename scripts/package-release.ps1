$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$packageName = "booking-bot-starter-kit-v1.0"
$releaseDirectory = Join-Path $repoRoot "release"
$archivePath = Join-Path $releaseDirectory "$packageName.zip"
$stagingDirectory = Join-Path ([System.IO.Path]::GetTempPath()) ("bookingbot-release-" + [Guid]::NewGuid().ToString("N"))
$packageRoot = Join-Path $stagingDirectory $packageName
$sourceArchivePath = Join-Path $stagingDirectory "source.zip"

$requiredFiles = @(
  ".dockerignore",
  ".env.example",
  ".gitignore",
  "Dockerfile",
  "README.md",
  "README.en.md",
  "docker-compose.yml",
  "docs/DEPLOYMENT.md",
  "docs/DEPLOYMENT.en.md",
  "drizzle/0000_init.sql",
  "drizzle/0001_exclusion.sql",
  "package-lock.json",
  "package.json",
  "src",
  "tests"
)

$excludedPathPattern = '(^|/)(\.git|node_modules|\.next|backups|release|uploads|\.neon)(/|$)|(^|/)tsconfig\.tsbuildinfo$'
$archive = $null
$sourceArchive = $null

try {
  $commit = (& git -C $repoRoot rev-parse --verify "HEAD^{commit}").Trim()
  if ($LASTEXITCODE -ne 0 -or -not $commit) {
    throw "Unable to resolve the current Git commit."
  }

  New-Item -ItemType Directory -Path $packageRoot -Force | Out-Null
  & git -C $repoRoot archive --format=zip "--output=$sourceArchivePath" $commit
  if ($LASTEXITCODE -ne 0) {
    throw "Unable to create a source archive from commit $commit."
  }

  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $sourceArchive = [System.IO.Compression.ZipFile]::OpenRead($sourceArchivePath)
  foreach ($entry in $sourceArchive.Entries) {
    $relativePath = $entry.FullName.Replace("\", "/").TrimStart("/")
    if (-not $relativePath) { continue }
    if ($relativePath -eq ".vscode" -or $relativePath.StartsWith(".vscode/")) { continue }
    if ($relativePath -eq "scripts/package-release.ps1") { continue }
    if ($relativePath -match '(^|/)\.env(\.|$)' -and $relativePath -ne ".env.example") {
      throw "Refusing to package environment file: $relativePath"
    }
    if ($relativePath -match $excludedPathPattern) {
      throw "Refusing to package local data or build output: $relativePath"
    }
    if ($relativePath.Split("/") -contains "..") {
      throw "Invalid path in Git archive: $relativePath"
    }

    $destinationPath = Join-Path $packageRoot ($relativePath.Replace("/", [System.IO.Path]::DirectorySeparatorChar.ToString()))
    if ($entry.FullName.EndsWith("/")) {
      New-Item -ItemType Directory -Path $destinationPath -Force | Out-Null
      continue
    }

    New-Item -ItemType Directory -Path (Split-Path -Parent $destinationPath) -Force | Out-Null
    $inputStream = $entry.Open()
    $outputStream = [System.IO.File]::Create($destinationPath)
    try {
      $inputStream.CopyTo($outputStream)
    }
    finally {
      $outputStream.Dispose()
      $inputStream.Dispose()
    }
  }
  $sourceArchive.Dispose()
  $sourceArchive = $null

  foreach ($requiredFile in $requiredFiles) {
    if (-not (Test-Path -LiteralPath (Join-Path $packageRoot $requiredFile))) {
      throw "Required release file is missing: $requiredFile"
    }
  }

  New-Item -ItemType Directory -Path $releaseDirectory -Force | Out-Null
  if (Test-Path -LiteralPath $archivePath) {
    Remove-Item -LiteralPath $archivePath -Force
  }
  [System.IO.Compression.ZipFile]::CreateFromDirectory(
    $packageRoot,
    $archivePath,
    [System.IO.Compression.CompressionLevel]::Optimal,
    $true
  )

  $archive = [System.IO.Compression.ZipFile]::OpenRead($archivePath)
  $entryNames = @($archive.Entries | ForEach-Object { $_.FullName.Replace("\", "/") })
  $requiredEntries = @(
    "$packageName/README.md",
    "$packageName/README.en.md",
    "$packageName/.env.example",
    "$packageName/package-lock.json",
    "$packageName/docs/DEPLOYMENT.md",
    "$packageName/docs/DEPLOYMENT.en.md",
    "$packageName/drizzle/0001_exclusion.sql"
  )
  foreach ($requiredEntry in $requiredEntries) {
    if ($entryNames -notcontains $requiredEntry) {
      throw "Release archive is missing required file: $requiredEntry"
    }
  }

  $leakedEnvironmentFiles = @($entryNames | Where-Object {
    $_ -match '(^|/)\.env(\.|$)' -and $_ -notmatch '(^|/)\.env\.example$'
  })
  $forbiddenFiles = @($entryNames | Where-Object {
    $_ -match $excludedPathPattern -or $_ -match '(^|/)\.vscode(/|$)|(^|/)scripts/package-release\.ps1$'
  })
  if ($leakedEnvironmentFiles.Count -or $forbiddenFiles.Count) {
    throw "Release archive contains excluded local data or packaging files."
  }

  Write-Output "Created $archivePath"
  Write-Output "Source commit: $commit"
  Write-Output ("Files: {0}; size: {1:N0} KB" -f $entryNames.Count, ((Get-Item -LiteralPath $archivePath).Length / 1KB))
}
finally {
  if ($archive) { $archive.Dispose() }
  if ($sourceArchive) { $sourceArchive.Dispose() }
  if (Test-Path -LiteralPath $stagingDirectory) {
    Remove-Item -LiteralPath $stagingDirectory -Recurse -Force
  }
}
