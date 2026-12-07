# Levanta solo el backend de ARCIBA en http://127.0.0.1:8010 (Ctrl+C lo cierra).
# El frontend va aparte: cd frontend; ng serve
# Con -SinRecarga no se reinicia solo al cambiar el codigo.
# Sin acentos a proposito: Windows PowerShell 5.1 los lee mal en archivos UTF-8 sin BOM.
param([switch]$SinRecarga)
$ErrorActionPreference = 'Stop'
$backend = $PSScriptRoot
$raiz = Split-Path $backend -Parent
$python = Join-Path $raiz '.venv\Scripts\python.exe'
$requisitos = Join-Path $backend 'requirements.txt'

if (Get-NetTCPConnection -LocalPort 8010 -State Listen -ErrorAction SilentlyContinue) {
    throw 'El puerto 8010 ya esta en uso. El backend ya esta abierto?'
}

if (-not (Test-Path $python)) {
    Write-Host '==> Creando el entorno de Python' -ForegroundColor Cyan
    python -m venv (Join-Path $raiz '.venv')
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo crear .venv. Esta instalado Python?' }
}

# Solo instala si cambio la lista de dependencias (la misma marca que usa iniciar.ps1).
$marca = Join-Path $raiz '.venv\requisitos.sha256'
$huella = (Get-FileHash $requisitos).Hash
if (-not (Test-Path $marca) -or (Get-Content $marca) -ne $huella) {
    Write-Host '==> Instalando dependencias de Python' -ForegroundColor Cyan
    & $python -m pip install -q --disable-pip-version-check -r $requisitos
    if ($LASTEXITCODE -ne 0) { throw 'Fallo la instalacion de Python.' }
    Set-Content $marca $huella
}

$argumentos = @('-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8010')
if (-not $SinRecarga) { $argumentos += @('--reload', '--reload-dir', (Join-Path $backend 'app')) }

Write-Host '==> Backend en http://127.0.0.1:8010 (Ctrl+C para cerrar)' -ForegroundColor Cyan
Push-Location $backend
try { & $python @argumentos } finally { Pop-Location }
