param(
    [string]$Dotnet = 'dotnet',
    [string]$InnoCompiler = '',
    [string]$WebViewBootstrapper = '',
    [string]$Version = ''
)

$ErrorActionPreference = 'Stop'

if (!$InnoCompiler) {
    $command = Get-Command ISCC.exe -ErrorAction SilentlyContinue
    if ($command) { $InnoCompiler = $command.Source }
    else { $InnoCompiler = Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6/ISCC.exe' }
}
if (!(Test-Path -LiteralPath $InnoCompiler -PathType Leaf)) {
    throw 'Укажите путь к компилятору Inno Setup через -InnoCompiler.'
}

$staging = Join-Path $PSScriptRoot 'obj/installer'
$publish = Join-Path $staging 'publish'
New-Item -ItemType Directory -Path $staging -Force | Out-Null

if (!$WebViewBootstrapper) {
    $WebViewBootstrapper = Join-Path $staging 'MicrosoftEdgeWebview2Setup.exe'
    if (!(Test-Path -LiteralPath $WebViewBootstrapper -PathType Leaf)) {
        Invoke-WebRequest -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $WebViewBootstrapper -TimeoutSec 60
    }
}
$WebViewBootstrapper = (Resolve-Path -LiteralPath $WebViewBootstrapper).Path
$signature = Get-AuthenticodeSignature -LiteralPath $WebViewBootstrapper
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.GetNameInfo('SimpleName', $false) -ne 'Microsoft Corporation') {
    throw 'Не удалось проверить цифровую подпись установщика WebView2.'
}

$versionArgument = @()
if ($Version) { $versionArgument += "-p:Version=$Version" }
& $Dotnet publish (Join-Path $PSScriptRoot 'SpeedMesh.csproj') -c Release -o $publish --nologo @versionArgument
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& $InnoCompiler "/DPublishDir=$publish" "/DWebViewBootstrapper=$WebViewBootstrapper" (Join-Path $PSScriptRoot 'SpeedMesh.iss')
exit $LASTEXITCODE
