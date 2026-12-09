# Arma ARCIBA como app de prueba de Windows: dist\ARCIBA-prueba\ARCIBA-prueba.exe
#   1. Compila Angular (produccion).
#   2. Instala pywebview y PyInstaller en .venv (solo si cambio la lista).
#   3. Empaqueta desktop.py con PyInstaller, con la pagina adentro.
# La app guarda sus datos en Documentos\ARCIBA-prueba, aparte de los de la pagina.
# Para otra PC: copiar la carpeta dist\ARCIBA-prueba entera.
# Sin acentos a proposito: Windows PowerShell 5.1 los lee mal en archivos UTF-8 sin BOM.
$ErrorActionPreference = 'Stop'
$raiz = $PSScriptRoot
Set-Location $raiz
$nombre = 'ARCIBA-prueba'

function Paso($texto) { Write-Host "`n==> $texto" -ForegroundColor Cyan }

# Con la app abierta Windows no deja reemplazar sus archivos.
if (Get-Process $nombre -ErrorAction SilentlyContinue) {
    throw 'La app de prueba esta abierta: cerrala y volve a correr este script.'
}

$python = Join-Path $raiz '.venv\Scripts\python.exe'
if (-not (Test-Path $python)) {
    Paso 'Creando el entorno de Python'
    python -m venv (Join-Path $raiz '.venv')
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo crear .venv. Esta instalado Python?' }
}

Paso '1/3 Compilando la pagina (Angular)'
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

Paso '2/3 Verificando pywebview y PyInstaller'
$requisitos = Join-Path $raiz 'backend\requirements-desktop.txt'
$marca = Join-Path $raiz '.venv\requisitos-desktop.sha256'
$huella = (Get-FileHash $requisitos).Hash
if (-not (Test-Path $marca) -or (Get-Content $marca) -ne $huella) {
    & $python -m pip install -q --disable-pip-version-check -r $requisitos
    if ($LASTEXITCODE -ne 0) { throw 'Fallo la instalacion de pywebview / PyInstaller.' }
    Set-Content $marca $huella
}

Paso '3/3 Empaquetando con PyInstaller'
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

$exe = Join-Path $raiz "dist\$nombre\$nombre.exe"
if (-not (Test-Path $exe)) { throw "No se genero $exe" }
Write-Host "`nListo: $exe" -ForegroundColor Green
Write-Host "Los datos de la app de prueba quedan en $(Join-Path $HOME 'Documents\ARCIBA-prueba')."
