param(
  [Parameter(Mandatory=$true)][string] $WindowsZip,
  [Parameter(Mandatory=$true)][string] $OutputDirectory,
  [string] $Compiler = 'makensis.exe'
)
$ErrorActionPreference = 'Stop'
$archive = (Resolve-Path -LiteralPath $WindowsZip).Path
$out = (New-Item -ItemType Directory -Force -Path $OutputDirectory).FullName
$payload = (New-Item -ItemType Directory -Path (Join-Path $out ('payload-' + [guid]::NewGuid().ToString('N')))).FullName
& tar.exe -xf $archive -C $payload
if ($LASTEXITCODE -ne 0) {throw 'Could not extract Windows package'}
$info = Get-Content -Raw -LiteralPath (Join-Path $payload 'package.json') | ConvertFrom-Json
if ($info.name -ne 'omnilink-local' -or $info.version -notmatch '^\d+\.\d+\.\d+$') {throw 'Unexpected package'}
foreach ($name in @('OmniLink.exe','runtime\node.exe','build\Desk.exe','build\Bridge.exe','build\Stage.exe','server.mjs')) {
  if (-not (Test-Path -LiteralPath (Join-Path $payload $name) -PathType Leaf)){throw "Missing $name"}
}
# Only remove files we ship. Leave unrelated files and the user library alone.
$entries = Get-ChildItem -LiteralPath $payload -Force -Recurse | Sort-Object FullName -Descending
$manifest = foreach ($entry in $entries) {
  $relative = $entry.FullName.Substring($payload.Length + 1)
  if ($relative -notmatch '^[a-zA-Z0-9._/\\ -]+$') {throw "Unexpected file name $relative"}
  if ($entry.PSIsContainer) {'RMDir "$INSTDIR\' + $relative + '"'}
  else {'Delete "$INSTDIR\' + $relative + '"'}
}
$manifest | Set-Content -LiteralPath (Join-Path $out 'RemovePayload.nsh') -Encoding ASCII
& $Compiler /V2 "/DPAYLOAD=$payload" "/DOUTPUT=$out" "/DVERSION=$($info.version)" (Join-Path $PSScriptRoot 'setup.nsi')
if ($LASTEXITCODE -ne 0) {throw 'Setup compilation failed'}
Get-FileHash -LiteralPath (Join-Path $out 'OmniLink-Setup-x64.exe')
