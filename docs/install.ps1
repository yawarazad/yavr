# Install or update YAVR on Windows 10 and 11.
#   irm https://yawarazad.github.io/yavr/install.ps1 | iex
# Remove it again with
#   & ([scriptblock]::Create((irm https://yawarazad.github.io/yavr/install.ps1))) -Uninstall
# Everything goes into the folder .yavr of your account and needs no
# administrator. YAVR_HOME chooses another folder. -NoPath leaves Path alone.
param([switch]$Uninstall, [switch]$NoPath)

& {
  param([bool]$Uninstall, [bool]$NoPath)
  $ErrorActionPreference = 'Stop'
  # The progress display makes downloads many times slower in older versions.
  $ProgressPreference = 'SilentlyContinue'
  $version = '0.1.0-alpha.23'
  $site = if ($env:YAVR_SITE) { $env:YAVR_SITE } else { 'https://yawarazad.github.io/yavr' }
  $place = if ($env:YAVR_HOME) { $env:YAVR_HOME } else { Join-Path $env:USERPROFILE '.yavr' }
  if (-not [IO.Path]::IsPathRooted($place) -or $place.Contains(';')) { throw 'YAVR_HOME must be a full path without a semicolon.' }
  $place = [IO.Path]::GetFullPath($place).TrimEnd('\')
  $bin = Join-Path $place 'bin'
  # Only a folder that this script made is ever replaced or removed.
  $mark = Join-Path $place '.installed-by-yavr'
  if ((Test-Path -LiteralPath $place) -and -not (Test-Path -LiteralPath $mark) -and
      (Get-ChildItem -LiteralPath $place -Force | Select-Object -First 1)) {
    throw "$place holds something else. Move it away or set YAVR_HOME."
  }

  # Read Path without filling in its variables, so that they stay as they are.
  function Edit-Path([bool]$add) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
    try {
      $now = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
      $kind = if ($key.GetValueNames() -contains 'Path') { $key.GetValueKind('Path') } else { 'ExpandString' }
      $words = @($now.Split(';') | Where-Object { $_ -and $_.TrimEnd('\') -ne $bin })
      if ($add) { $words = @($bin) + $words }
      $next = $words -join ';'
      if ($next -eq $now) { return }
      $key.SetValue('Path', $next, $kind)
    } finally { $key.Close() }
    # Setting any variable this way tells open programs that Path changed.
    [Environment]::SetEnvironmentVariable('YAVR_INSTALLER', '1', 'User')
    [Environment]::SetEnvironmentVariable('YAVR_INSTALLER', $null, 'User')
  }

  if ($Uninstall) {
    if (-not (Test-Path -LiteralPath $place)) { throw "There is no YAVR in $place." }
    Remove-Item -LiteralPath $place -Recurse -Force
    if (-not $NoPath) { Edit-Path $false }
    Write-Host "Removed YAVR from $place. Your programs and saved data are untouched."
    return
  }

  # A 32-bit or emulated PowerShell names the real processor in the second one.
  $chips = "$env:PROCESSOR_ARCHITECTURE $env:PROCESSOR_ARCHITEW6432"
  $chip = if ($chips -match 'ARM64') { 'aarch64' } elseif ($chips -match 'AMD64') { 'x86_64' } else { throw 'YAVR needs a 64-bit Windows.' }
  $name = "yavr-$version-windows-$chip"
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072
  $parent = Split-Path -Parent $place
  New-Item -ItemType Directory -Force -Path $parent | Out-Null
  $work = Join-Path $parent ('.yavr-new-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $work | Out-Null
  try {
    Write-Host "Downloading YAVR $version for Windows $chip"
    foreach ($file in "$name.zip", "$name.zip.sha256") {
      Invoke-WebRequest -UseBasicParsing -Uri "$site/downloads/$file" -OutFile (Join-Path $work $file)
    }
    $zip = Join-Path $work "$name.zip"
    $wanted = (Get-Content -LiteralPath "$zip.sha256" -Raw).Split(' ')[0]
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $wanted) { throw 'The download is damaged. Try again.' }
    Expand-Archive -LiteralPath $zip -DestinationPath $work
    $new = Join-Path $work 'yavr'
    New-Item -ItemType Directory -Path (Join-Path $new 'bin') | Out-Null
    Move-Item -LiteralPath (Join-Path $work "$name\yavr.exe") -Destination (Join-Path $new 'bin\yavr.exe')
    Move-Item -LiteralPath (Join-Path $work $name) -Destination (Join-Path $new 'examples')
    Set-Content -LiteralPath (Join-Path $new '.installed-by-yavr') -Value $version
    # Try it before touching what is there.
    $found = & (Join-Path $new 'bin\yavr.exe') --version
    if ($found -ne $version) { throw "This computer cannot run the download. $found" }
    $old = Join-Path $work 'old'
    if (Test-Path -LiteralPath $place) {
      try { Move-Item -LiteralPath $place -Destination $old }
      catch { throw "Close every program that uses YAVR, such as your editor, then try again. $_" }
    }
    try { Move-Item -LiteralPath $new -Destination $place }
    catch {
      if (Test-Path -LiteralPath $old) { Move-Item -LiteralPath $old -Destination $place }
      throw
    }
  } finally { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }

  Write-Host "Installed YAVR in $place"
  if ($NoPath) { Write-Host "Add $bin to Path to find yavr from every folder." }
  else {
    Edit-Path $true
    if (($env:Path -split ';') -notcontains $bin) { $env:Path = "$bin;$env:Path" }
  }
  Write-Host ''
  Write-Host 'Now try'
  Write-Host ''
  Write-Host '  yavr new hello'
  Write-Host '  yavr hello\main.yavr'
  Write-Host ''
  Write-Host "Examples are in $place\examples and the guide is at $site/docs.html"
} $Uninstall.IsPresent $NoPath.IsPresent
