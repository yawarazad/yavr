# Install or update YAVR on Windows 10 and 11.
#   irm https://yavr.in/install.ps1 | iex
# Later, yavr update gets the newest version and yavr uninstall removes it.
# Everything goes into the folder .yavr of your account and needs no
# administrator. YAVR_HOME chooses another folder. -NoPath leaves Path alone.
param([switch]$Uninstall, [switch]$NoPath, [switch]$Update)

& {
  param([bool]$Uninstall, [bool]$NoPath, [bool]$Update)
  $ErrorActionPreference = 'Stop'
  # The progress display makes downloads many times slower in older versions.
  $ProgressPreference = 'SilentlyContinue'
  $version = '0.1.0-alpha.24'
  $site = if ($env:YAVR_SITE) { $env:YAVR_SITE } else { 'https://yawarazad.github.io/yavr' }
  $place = if ($env:YAVR_HOME) { $env:YAVR_HOME } else { Join-Path $env:USERPROFILE '.yavr' }
  if (-not [IO.Path]::IsPathRooted($place) -or $place.Contains(';')) { throw 'YAVR_HOME must be a full path without a semicolon.' }
  $place = [IO.Path]::GetFullPath($place).TrimEnd('\')
  $bin = Join-Path $place 'bin'
  function Write-Step([string]$name, [string]$fact) {
    Write-Host '  ok ' -ForegroundColor Green -NoNewline
    Write-Host ($name.PadRight(12) + $fact)
  }
  function Get-Size([string]$path) {
    $bytes = (Get-Item -LiteralPath $path).Length
    $by = [Globalization.CultureInfo]::InvariantCulture
    if ($bytes -lt 1e6) { ($bytes / 1e3).ToString('0', $by) + ' KB' } else { ($bytes / 1e6).ToString('0.0', $by) + ' MB' }
  }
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

  # Windows does not delete a program while it runs, such as the yavr that
  # started this script. Keep trying in the background until it has ended.
  function Remove-Later([string]$path) {
    $quoted = $path.Replace("'", "''")
    $later = "foreach (`$i in 1..120) { Remove-Item -LiteralPath '$quoted' -Recurse -Force -ErrorAction SilentlyContinue; if (-not (Test-Path -LiteralPath '$quoted')) { break }; Start-Sleep -Milliseconds 500 }"
    $code = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($later))
    Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -WorkingDirectory $env:SystemRoot -ArgumentList '-NoProfile', '-EncodedCommand', $code
  }
  # A running program may be renamed, though.
  function Clear-Program {
    $running = Join-Path $bin 'yavr.exe'
    if (-not (Test-Path -LiteralPath $running)) { return }
    $aside = $place + '-old-' + [guid]::NewGuid().ToString('N') + '.exe'
    Move-Item -LiteralPath $running -Destination $aside
    Remove-Item -LiteralPath $aside -Force -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $aside) { Remove-Later $aside }
  }

  if ($Uninstall) {
    if (-not (Test-Path -LiteralPath $place)) { throw "There is no YAVR in $place." }
    Write-Host 'Removing YAVR'
    Write-Host ''
    Clear-Program
    Remove-Item -LiteralPath $place -Recurse -Force
    Write-Step 'Files' $place
    if (-not $NoPath) { Edit-Path $false; Write-Step 'Path' 'your account' }
    # Programs that yavr --native kept. Their names are 32 digits.
    $cache = Join-Path $env:LOCALAPPDATA 'yavr'
    if (Test-Path -LiteralPath $cache) {
      Get-ChildItem -LiteralPath $cache -File | Where-Object { $_.Name -match '^[0-9a-f]{32}(\.new-[0-9]+)?\.(exe|c)$' } |
        Remove-Item -Force -ErrorAction SilentlyContinue
      if (-not (Get-ChildItem -LiteralPath $cache -Force | Select-Object -First 1)) {
        Remove-Item -LiteralPath $cache -Force
        Write-Step 'Cache' $cache
      }
    }
    $key = Join-Path $env:APPDATA 'yavr\android-key.txt'
    if (Test-Path -LiteralPath $key) {
      Write-Host ''
      Write-Host "Kept $key, the signing key of your apps."
      Write-Host 'Phones need it for updates. Delete it only if you share no apps.'
    }
    Write-Host ''
    Write-Host 'YAVR is gone. Your programs and saved data are untouched.'
    return
  }

  $before = if (Test-Path -LiteralPath $mark) { (Get-Content -LiteralPath $mark -Raw).Trim() }
  if ($Update -and $before -eq $version) { Write-Host "YAVR $version is the newest version."; return }
  if ($Update) { $NoPath = $true }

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
    if (-not $before) { Write-Host "Installing YAVR $version" }
    elseif ($before -eq $version) { Write-Host "Installing YAVR $version again" }
    else { Write-Host "Updating YAVR $before to $version" }
    Write-Host ''
    Write-Step 'System' "Windows $chip"
    foreach ($file in "$name.zip", "$name.zip.sha256") {
      Invoke-WebRequest -UseBasicParsing -Uri "$site/downloads/$file" -OutFile (Join-Path $work $file)
    }
    $zip = Join-Path $work "$name.zip"
    Write-Step 'Download' "$name.zip ($(Get-Size $zip))"
    $wanted = (Get-Content -LiteralPath "$zip.sha256" -Raw).Split(' ')[0]
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $wanted) { throw 'The download is damaged. Try again.' }
    Write-Step 'Checksum' "SHA-256 $($wanted.Substring(0, 12))...$($wanted.Substring(56, 8)) matches"
    Expand-Archive -LiteralPath $zip -DestinationPath $work
    $new = Join-Path $work 'yavr'
    New-Item -ItemType Directory -Path (Join-Path $new 'bin') | Out-Null
    Move-Item -LiteralPath (Join-Path $work "$name\yavr.exe") -Destination (Join-Path $new 'bin\yavr.exe')
    Move-Item -LiteralPath (Join-Path $work $name) -Destination (Join-Path $new 'examples')
    Set-Content -LiteralPath (Join-Path $new '.installed-by-yavr') -Value $version
    # Try it before touching what is there.
    $found = & (Join-Path $new 'bin\yavr.exe') --version
    if ($found -ne $version) { throw "This computer cannot run the download. $found" }
    Write-Step 'Test' "yavr --version prints $found"
    $old = Join-Path $work 'old'
    if (Test-Path -LiteralPath $place) {
      try { Move-Item -LiteralPath $place -Destination $old }
      catch {
        Clear-Program
        try { Move-Item -LiteralPath $place -Destination $old }
        catch {
          # Something else is open in the folder. Leave a working program.
          Copy-Item -LiteralPath (Join-Path $new 'bin\yavr.exe') -Destination (Join-Path $bin 'yavr.exe')
          throw "Close every program that uses YAVR, such as your editor, then try again. $_"
        }
      }
    }
    try { Move-Item -LiteralPath $new -Destination $place }
    catch {
      if (Test-Path -LiteralPath $old) { Move-Item -LiteralPath $old -Destination $place }
      throw
    }
  } finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $work) { Remove-Later $work }
  }

  $script = Join-Path $place 'examples\install.ps1'
  if (Test-Path -LiteralPath $script) { Move-Item -LiteralPath $script -Destination (Join-Path $place 'install.ps1') }
  $program = Join-Path $bin 'yavr.exe'
  Write-Step 'Program' "$program ($(Get-Size $program))"
  $examples = Join-Path $place 'examples'
  $count = @(Get-ChildItem -LiteralPath $examples -Recurse -Filter '*.yavr').Count
  Write-Step 'Examples' "$examples ($count programs)"
  if (-not $NoPath) {
    Edit-Path $true
    if (($env:Path -split ';') -notcontains $bin) { $env:Path = "$bin;$env:Path" }
    Write-Step 'Path' 'your account, and this window'
  }
  Write-Host ''
  if ($Update) {
    Write-Host 'YAVR is up to date.'
    Write-Host ''
    Write-Host 'What is new  https://yavr.in/releases.html' -ForegroundColor DarkGray
    return
  }
  if ($NoPath) { Write-Host "Add $bin to Path to find yavr from every folder." }
  else { Write-Host 'YAVR is ready.' }
  Write-Host ''
  foreach ($line in @(
      @('yavr new hello', 'Create a project'),
      @('yavr hello\main.yavr', 'Run it'),
      @('yavr help', 'See every command'))) {
    Write-Host ('  ' + $line[0].PadRight(23)) -NoNewline
    Write-Host $line[1] -ForegroundColor DarkGray
  }
  Write-Host ''
  Write-Host 'Guide   https://yavr.in/docs.html' -ForegroundColor DarkGray
  Write-Host 'Update  yavr update' -ForegroundColor DarkGray
  Write-Host 'Remove  yavr uninstall' -ForegroundColor DarkGray
} $Uninstall.IsPresent $NoPath.IsPresent $Update.IsPresent
