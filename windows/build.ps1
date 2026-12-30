$ErrorActionPreference='Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
New-Item -ItemType Directory -Force -Path build | Out-Null
& $compiler /nologo /target:exe /optimize+ /r:System.Web.Extensions.dll /out:build\Bridge.exe windows\Bridge.cs
if ($LASTEXITCODE -ne 0) { throw 'Windows companion compilation failed' }
& $compiler /nologo /codepage:65001 /target:winexe /optimize+ /r:System.Drawing.dll /r:System.Windows.Forms.dll "/out:build\Desk.exe" windows\Desk.cs windows\DeskShare.cs
if ($LASTEXITCODE -ne 0) {throw 'Desk Link compilation failed'}
& $compiler /nologo /optimize+ /r:System.IO.Compression.dll /out:build\Stage.exe windows\Stage.cs
if ($LASTEXITCODE -ne 0) {throw 'Update helper compilation failed'}
& $compiler /nologo /codepage:65001 /target:exe /main:DeskDropTest /r:System.Drawing.dll /r:System.Windows.Forms.dll /out:build\DeskDropTest.exe windows\Desk.cs windows\DeskShare.cs tests\DeskDrop.cs
if ($LASTEXITCODE -ne 0) {throw 'Desk Link drop test compilation failed'}
& .\build\DeskDropTest.exe
if ($LASTEXITCODE -ne 0) {throw 'Desk Link drop test failed'}
