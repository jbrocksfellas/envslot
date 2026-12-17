# Install the envslot CLI from GitHub Releases on Windows.
#   irm https://raw.githubusercontent.com/jbrocksfellas/envslot/main/scripts/install.ps1 | iex
# $env:ENVSLOT_VERSION = "v0.2.0" picks a version, $env:ENVSLOT_INSTALL_DIR picks the directory.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$repo = "jbrocksfellas/envslot"

$arch = switch ($env:PROCESSOR_ARCHITECTURE) {
  "AMD64" { "amd64" }
  "ARM64" { "arm64" }
  default { throw "envslot: unsupported CPU $env:PROCESSOR_ARCHITECTURE" }
}

$tag = $env:ENVSLOT_VERSION
if (-not $tag) {
  $tag = (Invoke-RestMethod "https://api.github.com/repos/$repo/releases/latest").tag_name
}
if (-not $tag.StartsWith("v")) { $tag = "v$tag" }
$version = $tag.Substring(1)

$archive = "envslot_${version}_windows_${arch}.zip"
$base = "https://github.com/$repo/releases/download/$tag"
$tmp = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null

try {
  Write-Host "Downloading envslot $version for windows/$arch"
  Invoke-WebRequest "$base/$archive" -OutFile "$tmp\$archive"
  Invoke-WebRequest "$base/checksums.txt" -OutFile "$tmp\checksums.txt"

  $line = Get-Content "$tmp\checksums.txt" | Where-Object { ($_ -split "\s+")[1] -eq $archive }
  if (-not $line) { throw "envslot: $archive is missing from checksums.txt" }
  $expected = ($line -split "\s+")[0]
  $actual = (Get-FileHash "$tmp\$archive" -Algorithm SHA256).Hash.ToLower()
  if ($expected -ne $actual) { throw "envslot: checksum mismatch for $archive" }

  $dir = $env:ENVSLOT_INSTALL_DIR
  if (-not $dir) { $dir = Join-Path $env:LOCALAPPDATA "Programs\envslot" }
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  Expand-Archive "$tmp\$archive" -DestinationPath $tmp -Force
  Copy-Item "$tmp\envslot.exe" "$dir\envslot.exe" -Force
} finally {
  Remove-Item -Recurse -Force $tmp
}

$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (($userPath -split ";") -notcontains $dir) {
  [Environment]::SetEnvironmentVariable("Path", "$userPath;$dir", "User")
  $env:Path = "$env:Path;$dir"
  Write-Host "Added $dir to your PATH. Open a new terminal to use it everywhere."
}

Write-Host "Installed $(& "$dir\envslot.exe" --version) to $dir\envslot.exe"
