#ifndef AppIdentity
  #define AppIdentity "SpeedMesh.Desktop"
#endif
#ifndef AppDisplayName
  #define AppDisplayName "speedМЭШ"
#endif
#ifndef InstallerName
  #define InstallerName "SpeedMesh-Setup"
#endif
#define AppVersion GetVersionNumbersString(AddBackslash(PublishDir) + "SpeedMesh.exe")

[Setup]
AppId={#AppIdentity}
AppName={#AppDisplayName}
AppVersion={#AppVersion}
AppPublisher=speedМЭШ
DefaultDirName={localappdata}\Programs\SpeedMesh
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
CloseApplications=yes
RestartApplications=no
UninstallDisplayName={#AppDisplayName}
UninstallDisplayIcon={app}\SpeedMesh.exe
SetupIconFile=..\icons\speedmesh.ico
VersionInfoDescription=Установщик {#AppDisplayName}
VersionInfoProductName={#AppDisplayName}
VersionInfoVersion={#AppVersion}
WizardStyle=modern
Compression=lzma2/fast
SolidCompression=yes
OutputDir=dist
OutputBaseFilename={#InstallerName}

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"

[Tasks]
Name: "desktopicon"; Description: "Создать ярлык на рабочем столе"

[Files]
Source: "{#PublishDir}\SpeedMesh.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#WebViewBootstrapper}"; DestName: "MicrosoftEdgeWebview2Setup.exe"; Flags: dontcopy

[Icons]
Name: "{userprograms}\{#AppDisplayName}"; Filename: "{app}\SpeedMesh.exe"; WorkingDir: "{app}"; IconFilename: "{app}\SpeedMesh.exe"
Name: "{userdesktop}\{#AppDisplayName}"; Filename: "{app}\SpeedMesh.exe"; WorkingDir: "{app}"; IconFilename: "{app}\SpeedMesh.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\SpeedMesh.exe"; Description: "Запустить {#AppDisplayName}"; Flags: nowait postinstall skipifsilent

[Code]
const
  WebViewClient = 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  Bootstrapper = 'MicrosoftEdgeWebview2Setup.exe';

function HasWebViewAt(Root: Integer): Boolean;
var
  Version: String;
begin
  Result := RegQueryStringValue(Root, WebViewClient, 'pv', Version) and
    (Trim(Version) <> '') and (Trim(Version) <> '0.0.0.0');
end;

function HasWebView(): Boolean;
begin
  Result := HasWebViewAt(HKCU) or HasWebViewAt(HKLM32);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ExitCode: Integer;
begin
  if HasWebView() then begin
    Log('Microsoft Edge WebView2 Runtime is already installed.');
    Exit;
  end;

  Log('Installing Microsoft Edge WebView2 Runtime.');
  ExtractTemporaryFile(Bootstrapper);
  if Exec(AddBackslash(ExpandConstant('{tmp}')) + Bootstrapper, '/silent /install', '',
    SW_HIDE, ewWaitUntilTerminated, ExitCode) then
    Log(Format('WebView2 bootstrapper exit code: %d', [ExitCode]));
  if not HasWebView() then
    Result := 'Не удалось установить Microsoft Edge WebView2 Runtime. Проверьте подключение к интернету и повторите установку.';
end;
