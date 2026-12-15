# Arma Control Tributario como app de Windows: dist\ControlTributario\ControlTributario.exe
# y el instalador dist\ControlTributario-Setup.exe (si esta Inno Setup 6).
#   1. Compila Angular (produccion).
#   2. Instala pywebview y PyInstaller en .venv (solo si cambio la lista).
#   3. Empaqueta desktop.py con PyInstaller, con la pagina adentro.
#   4. Arma el instalador.
#   5. La primera vez copia backend\datos a Documentos\Control Tributario, para que la app
#      arranque con lo ya cargado. Si la app ya tiene datos, no los toca. Con -SinDatos no copia.
# Para otra PC: llevar solo el instalador.
# Sin acentos a proposito: Windows PowerShell 5.1 los lee mal en archivos UTF-8 sin BOM.
param([switch]$SinDatos)
$ErrorActionPreference = 'Stop'
$raiz = $PSScriptRoot
Set-Location $raiz
$nombre = 'ControlTributario'

# El numero sale de VERSION. La fecha del armado va adentro del .exe, para distinguir dos
# instaladores del mismo numero (se ve al pasar el mouse por la version).
$version = (Get-Content (Join-Path $raiz 'VERSION') -Raw).Trim()
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw "VERSION tiene que ser como 1.0.0 y dice '$version'." }
$setup = Join-Path $raiz 'dist\ControlTributario-Setup.exe'
$compilacion = Join-Path $raiz 'backend\app\_compilacion.py'

function Paso($texto) { Write-Host "`n==> $texto" -ForegroundColor Cyan }

# Con la app abierta Windows no deja reemplazar sus archivos.
if (Get-Process $nombre -ErrorAction SilentlyContinue) {
    throw 'Control Tributario esta abierto: cerrala y volve a correr este script.'
}

$python = Join-Path $raiz '.venv\Scripts\python.exe'
if (-not (Test-Path $python)) {
    Paso 'Creando el entorno de Python'
    python -m venv (Join-Path $raiz '.venv')
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo crear .venv. Esta instalado Python?' }
}

Paso '1/5 Compilando la pagina (Angular)'
Push-Location (Join-Path $raiz 'frontend')
try {
    if (-not (Test-Path 'node_modules')) {
        npm ci --no-fund --no-audit
        if ($LASTEXITCODE -ne 0) { throw 'Fallo npm ci. Esta instalado Node?' }
    }
    npx ng build --configuration production
    if ($LASTEXITCODE -ne 0) { throw 'Fallo ng build.' }
} finally {
    Pop-Location
}
$pagina = Join-Path $raiz 'frontend\dist\arciba\browser'
if (-not (Test-Path (Join-Path $pagina 'index.html'))) { throw "No esta la pagina compilada en $pagina" }

Paso '2/5 Verificando pywebview y PyInstaller'
$requisitos = Join-Path $raiz 'backend\requirements-desktop.txt'
$marca = Join-Path $raiz '.venv\requisitos-desktop.sha256'
$huella = (Get-FileHash $requisitos).Hash
if (-not (Test-Path $marca) -or (Get-Content $marca) -ne $huella) {
    & $python -m pip install -q --disable-pip-version-check -r $requisitos
    if ($LASTEXITCODE -ne 0) { throw 'Fallo la instalacion de pywebview / PyInstaller.' }
    Set-Content $marca $huella
}

Paso '3/5 Empaquetando con PyInstaller'
$compilado = Get-Date -Format 'dd/MM/yyyy HH:mm'
[IO.File]::WriteAllText($compilacion, "VERSION = '$version'`nCOMPILADO = '$compilado'`n", (New-Object Text.UTF8Encoding $false))
try {
& $python -m PyInstaller desktop.py `
    --noconfirm --clean --onedir --noconsole `
    --name $nombre `
    --distpath (Join-Path $raiz 'dist') `
    --workpath (Join-Path $raiz 'build') `
    --specpath (Join-Path $raiz 'build') `
    --paths (Join-Path $raiz 'backend') `
    --add-data "$pagina;frontend" `
    --collect-submodules app `
    --collect-submodules uvicorn --collect-all playwright `
    --hidden-import keyring.backends.Windows `
    --exclude-module pytest `
    --icon (Join-Path $raiz 'assets\icono.ico')
if ($LASTEXITCODE -ne 0) { throw 'Fallo PyInstaller.' }
} finally { Remove-Item $compilacion -Force -ErrorAction SilentlyContinue }

$exe = Join-Path $raiz "dist\$nombre\$nombre.exe"
if (-not (Test-Path $exe)) { throw "No se genero $exe" }

Paso '4/5 Armando el instalador'
$iscc = @(
    (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'),
    (Join-Path $env:ProgramFiles 'Inno Setup 6\ISCC.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe')
) | Where-Object { Test-Path $_ } | Select-Object -First 1
# Uno viejo no puede pasar por el de esta version.
if (Test-Path $setup) { Remove-Item $setup -Force }
if ($iscc) {
    & $iscc /Q "/DVersion=$version" (Join-Path $raiz 'installer\ControlTributario.iss')
    if ($LASTEXITCODE -ne 0) { throw 'Fallo Inno Setup.' }
    $listo = $setup
} else {
    Write-Host 'No esta Inno Setup 6: queda la carpeta sin instalador.' -ForegroundColor Yellow
    $listo = $exe
}

Paso '5/5 Datos de la app'
$origen = Join-Path $raiz 'backend\datos'
$destino = Join-Path $HOME 'Documents\Control Tributario\datos'
if (Test-Path $destino) {
    Write-Host "La app ya tiene sus datos en $destino : no se tocan."
} elseif ($SinDatos -or -not (Test-Path (Join-Path $origen 'arciba.db'))) {
    Write-Host 'La app arranca vacia.'
} else {
    # Sin el perfil de Chrome de los bots: se crea solo al primer uso.
    robocopy $origen $destino /E /XD (Join-Path $origen 'navegador') /XF 'arciba.db*' /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw 'No se pudieron copiar los datos.' }
    # La base se copia con sqlite: sale entera aunque el backend este abierto.
    & $python -c "import sqlite3,sys; a=sqlite3.connect(sys.argv[1]); b=sqlite3.connect(sys.argv[2]); a.backup(b); b.close(); a.close()" (Join-Path $origen 'arciba.db') (Join-Path $destino 'arciba.db')
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo copiar la base.' }
    Write-Host "Se copio lo ya cargado a $destino"
}
Write-Host "`nListo: $listo (version $version)" -ForegroundColor Green
if (Test-Path $setup) {
    Write-Host "`nPara publicarla, con los cambios ya subidos a develop, abrir esta pagina, arrastrar el instalador y Publish release:"
    Write-Host "https://github.com/OscarFlores18/Automatizacion-MSF/releases/new?tag=v$version&target=develop&title=Control%20Tributario%20$version"
}
