; Instalador de Control Tributario (Inno Setup 6). Lo compila build_app.ps1.
; Sale dist\ControlTributario-Setup.exe: un solo archivo para llevar a otra PC.
; - por usuario, sin pedir administrador (AppData\Local\Programs\ControlTributario),
; - ícono en el Escritorio y en el menú Inicio,
; - los datos (Documentos\Control Tributario) no se tocan al instalar ni al desinstalar.

; build_app.ps1 pasa /DVersion= con el número del archivo VERSION.
#define Nombre "Control Tributario"
#ifndef Version
  #define Version "dev"
#endif
#define Exe "ControlTributario.exe"

[Setup]
; AppId fijo: con él una versión nueva se instala encima de la vieja.
AppId={{B4D0E7A2-58C3-4F16-9A7E-2C61F3D98B05}
AppName={#Nombre}
AppVersion={#Version}
DefaultDirName={localappdata}\Programs\ControlTributario
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=ControlTributario-Setup
SetupIconFile=..\assets\icono.ico
UninstallDisplayIcon={app}\{#Exe}
Compression=lzma2/ultra64
LZMAUseSeparateProcess=yes
LZMADictionarySize=262144
LZMANumFastBytes=273
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
; Si la app está abierta, el instalador pide cerrarla.
CloseApplications=yes
WizardStyle=modern

[Languages]
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"

[Tasks]
Name: "escritorio"; Description: "Crear un ícono en el Escritorio"; GroupDescription: "Accesos directos:"

[Files]
Source: "..\dist\ControlTributario\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[InstallDelete]
; Instalación limpia: que no queden archivos de una versión vieja.
Type: filesandordirs; Name: "{app}\_internal"

[Icons]
Name: "{autoprograms}\{#Nombre}"; Filename: "{app}\{#Exe}"
Name: "{autodesktop}\{#Nombre}"; Filename: "{app}\{#Exe}"; Tasks: escritorio

[Run]
; Sin «skipifsilent»: al actualizar desde la app (instalación silenciosa) se vuelve a abrir sola.
Filename: "{app}\{#Exe}"; Description: "Abrir {#Nombre}"; Flags: nowait postinstall
