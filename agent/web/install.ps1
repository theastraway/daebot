# Daebot terminal installer for Windows (PowerShell 5.1 or 7).
#
#   irm https://daebot.live/install.ps1 | iex
#
# Downloads the standalone daebot.exe for this computer from download.m-i-n-d.ai, checks its sha256 against the release manifest,
# installs it in %LOCALAPPDATA%\Daebot\bin, adds that folder to your user PATH (no admin), and records the install in
# %USERPROFILE%\.daebot\cli-install.json (the Daebot desktop app reads that and leaves this command alone).
# Then type `daebot`: the first run signs you in with MIND, picks a model and where your chats live.
#
# Options (environment): DAEBOT_CLI_MANIFEST=<url> another manifest (testing), DAEBOT_HOME=<dir> another Daebot home.

& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

  function Fail($msg) { Write-Host "daebot install: $msg" -ForegroundColor Red; throw "daebot install failed" }

  $manifest = if ($env:DAEBOT_CLI_MANIFEST) { $env:DAEBOT_CLI_MANIFEST } else { 'https://download.m-i-n-d.ai/download/daebot/cli/latest.json' }
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'arm64' } else { 'x64' }
  $key = "windows-$arch"
  $binDir = Join-Path $env:LOCALAPPDATA 'Daebot\bin'
  $target = Join-Path $binDir 'daebot.exe'
  $home_ = if ($env:DAEBOT_HOME) { $env:DAEBOT_HOME } else { Join-Path $env:USERPROFILE '.daebot' }

  Write-Host ''
  Write-Host "Installing Daebot ($key)"

  try { $m = Invoke-RestMethod -Uri $manifest -UseBasicParsing -Headers @{ 'Cache-Control' = 'no-cache' } }
  catch { Fail 'could not reach the download server. Check your connection and try again.' }
  $f = $m.files.$key
  if (-not $f) { Fail "there is no Daebot terminal build for $key yet." }
  if ($m.version -notmatch '^\d+\.\d+\.\d+$' -or $f.url -notmatch '^https://' -or $f.sha256 -notmatch '^[0-9a-fA-F]{64}$') { Fail 'the release list is not readable. Try again in a moment.' }

  Write-Host "Downloading Daebot $($m.version)..." -ForegroundColor DarkGray
  New-Item -ItemType Directory -Force -Path $binDir | Out-Null
  $new = Join-Path $binDir ("daebot.download.$PID.exe")
  try { Invoke-WebRequest -Uri $f.url -OutFile $new -UseBasicParsing } catch { Fail 'the download failed. Try again in a moment.' }
  $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $new).Hash.ToLower()
  if ($got -ne $f.sha256.ToLower()) { Remove-Item -Force $new; Fail "the download did not match its checksum. Nothing was installed." }
  $ran = (& $new --version 2>$null | Out-String).Trim()
  if ($ran -ne $m.version) { Remove-Item -Force $new; Fail "the downloaded build did not start on this computer (it said: $ran). Nothing was installed." }

  # A running daebot.exe cannot be overwritten, but it can be renamed out of the way.
  if (Test-Path -LiteralPath $target) {
    $old = "$target.old"
    Remove-Item -Force -LiteralPath $old -ErrorAction SilentlyContinue
    Move-Item -Force -LiteralPath $target -Destination $old
  }
  Move-Item -Force -LiteralPath $new -Destination $target

  New-Item -ItemType Directory -Force -Path $home_ | Out-Null
  $rec = [ordered]@{ v = 1; path = $target; version = $m.version; installedAt = [int64]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()); from = 'install.ps1' }
  [IO.File]::WriteAllText((Join-Path $home_ 'cli-install.json'), ($rec | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))

  # User PATH (HKCU\Environment), read and written raw so %VARIABLES% in it stay variables. No admin.
  $k = Get-Item -LiteralPath 'HKCU:\Environment'
  $p = $k.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
  if (-not $p) { $p = '' }
  $parts = @($p.Split(';') | Where-Object { $_ -ne '' })
  $newTerminal = $false
  if (-not ($parts | Where-Object { $_.TrimEnd('\') -ieq $binDir.TrimEnd('\') })) {
    Set-ItemProperty -LiteralPath 'HKCU:\Environment' -Name 'Path' -Type ExpandString -Value (($parts + $binDir) -join ';')
    # Broadcast the change so new terminals see it.
    [Environment]::SetEnvironmentVariable('DAEBOT_PATH_REFRESH', '1', 'User'); [Environment]::SetEnvironmentVariable('DAEBOT_PATH_REFRESH', $null, 'User')
    Write-Host "Added $binDir to your PATH." -ForegroundColor DarkGray
    $newTerminal = $true
  }
  if (-not (($env:Path -split ';') | Where-Object { $_.TrimEnd('\') -ieq $binDir.TrimEnd('\') })) { $env:Path = "$env:Path;$binDir" }

  Write-Host ''
  Write-Host "Daebot $($m.version) installed at $target" -ForegroundColor Green
  if ($newTerminal) { Write-Host 'New terminal windows find it too (this one already does).' }
  Write-Host ''
  Write-Host 'Type daebot to start.'
  Write-Host ''
}
