# Windows maintainer utility. Never commit, upload or distribute the signing directory.
param(
    [Parameter(Mandatory)] [string] $Unsigned,
    [Parameter(Mandatory)] [string] $Output,
    [Parameter(Mandatory)] [string] $PrivateDirectory,
    [Parameter(Mandatory)] [string] $JavaBin,
    [Parameter(Mandatory)] [string] $ApkSigner,
    [switch] $Initialize
)
$ErrorActionPreference = 'Stop'
$dir = [IO.Path]::GetFullPath($PrivateDirectory)
$repo = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot)).TrimEnd('\') + '\'
if (($dir + '\').StartsWith($repo,[StringComparison]::OrdinalIgnoreCase)) {throw 'Choose a private directory outside the source checkout.'}
$store = Join-Path $dir 'release.p12'
$pass = Join-Path $dir 'password.dpapi'
$pin = Join-Path $dir 'certificate.sha256'
if (Test-Path -LiteralPath $Output) {throw 'Use a fresh output path.'}
try {
    if ($Initialize) {
        if (Test-Path -LiteralPath $dir) {throw 'Refusing to overwrite the signing directory.'}
        New-Item -ItemType Directory -Path $dir | Out-Null
        $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        & icacls.exe $dir '/inheritance:r' '/grant:r' ("*" + $sid + ':(OI)(CI)F') | Out-Null
        if ($LASTEXITCODE) {throw 'Could not restrict key directory permissions.'}
        $bytes = [byte[]]::new(32)
        [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
        $env:OMNI_SIGNING_PASSWORD = [Convert]::ToBase64String($bytes)
        ConvertTo-SecureString $env:OMNI_SIGNING_PASSWORD -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $pass
        & (Join-Path $JavaBin 'keytool.exe') -genkeypair -alias omnilink -storetype PKCS12 -keystore $store -storepass:env OMNI_SIGNING_PASSWORD -keyalg RSA -keysize 3072 -validity 10950 -dname 'CN=OmniLink Android'
        if ($LASTEXITCODE) {throw 'Key generation failed.'}
    } else {
        if (!(Test-Path -LiteralPath $pin)) {throw 'Use the original signing directory.'}
        $env:OMNI_SIGNING_PASSWORD = Get-Content -LiteralPath $pass | ConvertTo-SecureString | ConvertFrom-SecureString -AsPlainText
    }
    $java = Join-Path $JavaBin 'java.exe'
    & $java -jar $ApkSigner sign --ks $store --ks-key-alias omnilink --ks-pass env:OMNI_SIGNING_PASSWORD --out $Output $Unsigned
    if ($LASTEXITCODE) {throw 'Signing failed.'}
    $report = & $java -jar $ApkSigner verify --verbose --print-certs $Output
    if ($LASTEXITCODE) {throw 'Signature verification failed.'}
    $fingerprint = ($report | Select-String 'certificate SHA-256 digest: ([0-9a-fA-F]{64})' | Select-Object -First 1).Matches[0].Groups[1].Value
    if ($fingerprint.Length -ne 64) {throw 'Cannot verify certificate.'}
    if ($Initialize) {Set-Content -LiteralPath $pin -Value $fingerprint}
    if ((Get-Content -LiteralPath $pin) -ne $fingerprint) {throw 'Unexpected signing certificate.'}
    Write-Output "Verified Android signing certificate $fingerprint"
} finally {
    $env:OMNI_SIGNING_PASSWORD = $null
}
