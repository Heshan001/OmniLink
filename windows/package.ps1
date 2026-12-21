param([Parameter(Mandatory=$true)][string] $OutputDirectory)
$ErrorActionPreference = "Stop"
$src = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $src
$out = (New-Item -Path $OutputDirectory -ItemType Directory -Force).FullName
$stage = Join-Path $out ('stage-' + [guid]::NewGuid().ToString('N'))
New-Item -Path $stage -ItemType Directory | Out-Null
$contents = @('android','ios','mobile','tests','tools','windows','web','vendor','.github','.gitignore','package.json','test.mjs','server.mjs','LICENSE','README.md','NOTICE','OmniLink.cmd')
foreach ($file in $contents){Copy-Item -LiteralPath (Join-Path $src $file) -Destination $stage -Recurse}
& tar.exe -a -cf (Join-Path $out 'OmniLink-source.zip') -C $stage .
if ($LASTEXITCODE -ne 0) {throw 'Source packaging failed'}
$runtime = New-Item -ItemType Directory -Path (Join-Path $stage 'runtime')
$build = New-Item -ItemType Directory -Path (Join-Path $stage 'build')
$node = (Get-Command node.exe).Source
Copy-Item -LiteralPath $node -Destination $runtime.FullName
$nodeLicense = Join-Path (Split-Path -Parent $node) 'LICENSE'
if (Test-Path $nodeLicense) {Copy-Item -LiteralPath $nodeLicense -Destination $runtime.FullName}
else {throw 'Place the matching Node.js LICENSE next to node.exe before packaging.'}
$compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $compiler /nologo /optimize+ /r:System.Web.Extensions.dll "/out:$build\Bridge.exe" windows\Bridge.cs
if ($LASTEXITCODE -ne 0) {throw 'Companion compilation failed'}
& $compiler /nologo /codepage:65001 /target:winexe /optimize+ /r:System.Drawing.dll /r:System.Windows.Forms.dll "/out:$build\Desk.exe" windows\Desk.cs windows\DeskShare.cs
if ($LASTEXITCODE -ne 0) {throw 'Desk Link compilation failed'}
& $compiler /nologo /optimize+ /r:System.IO.Compression.dll "/out:$build\Stage.exe" windows\Stage.cs
if ($LASTEXITCODE -ne 0) {throw 'Update helper compilation failed'}
$iconTool=Join-Path $out 'IconMaker.exe'
& $compiler /nologo /r:System.Drawing.dll "/out:$iconTool" windows\Icon.cs
if ($LASTEXITCODE -ne 0) {throw 'Icon compilation failed'}
& $iconTool "$build\OmniLink.ico"
if ($LASTEXITCODE -ne 0) {throw 'Icon generation failed'}
& $compiler /nologo /optimize+ /target:winexe /r:System.Drawing.dll /r:System.Windows.Forms.dll "/win32icon:$build\OmniLink.ico" "/out:$stage\OmniLink.exe" windows\Launcher.cs
if ($LASTEXITCODE -ne 0) {throw 'Launcher compilation failed'}
& tar.exe -a -cf (Join-Path $out 'OmniLink-Windows-x64.zip') -C $stage .
if ($LASTEXITCODE -ne 0) {throw 'Windows packaging failed'}
Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $out 'OmniLink-Windows-x64.zip'),(Join-Path $out 'OmniLink-source.zip') | Format-List
