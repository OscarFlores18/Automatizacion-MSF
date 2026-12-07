# ARCIBA · Materiales San Fernando

Página web local que revisa los TXT de percepciones, retenciones y notas de crédito,
corrige la identificación de los contribuyentes y genera los archivos para e-ARCIBA (AGIP).

## Levantarla

Hace falta Python (probado con 3.13) y Node. Se prenden por separado, cada uno en su terminal.

Backend (la primera vez crea `.venv` e instala lo necesario; se reinicia solo al cambiar el código):

```powershell
cd backend; .\levantar.ps1
```

Frontend:

```powershell
cd frontend; ng serve
```

Abre <http://localhost:4220>; cada uno se cierra con Ctrl+C. `.\iniciar.ps1` sigue estando
para prender las dos cosas juntas. Solo se puede entrar desde esta PC.

No tiene login: en **Cuenta de AGIP** se cargan el CUIT y la clave fiscal que va a usar el bot
para entrar a e-ARCIBA. La clave queda en el Administrador de credenciales de Windows
(no en `backend/datos/`) y la página nunca la devuelve.

## Uso

1. Crear el período y cargar los TXT **en formato AGIP** (226 caracteres por línea para
   percepciones/retenciones, 119 para notas de crédito). En `ejemplos/` hay dos inventados.
2. Completar los contribuyentes que falten.
3. Decidir qué hacer con las notas de crédito no encontradas.
4. Descargar el Excel de revisión y generar los TXT.

Para que una NC encuentre su comprobante de un mes anterior, ese mes tiene que estar cargado.

## Reglas

| Situación IB | N.º de inscripción que se escribe |
|---|---|
| 1 Local | Los 10 dígitos, con un cero adelante |
| 1 Local que en AGIP figura como RS | El CUIT |
| 2 Convenio Multilateral | El CUIT |
| 4 No inscripto | Once ceros |

- Si el número de inscripción empieza con 900, es Convenio Multilateral aunque el TXT diga 1.

- Lo que una persona verifica reemplaza siempre lo que diga el TXT.
- Una NC se cruza solo si coinciden operación, tipo, letra y número de comprobante, CUIT, norma y fecha.
  Nunca por importe.
- Con errores o NC sin decidir no se genera el TXT.
- El Excel es para mirar: cambiarlo no cambia el TXT.

Diseños de AGIP implementados (vigentes desde enero de 2022):
[percepciones/retenciones](https://imagenes.agip.gob.ar/filemanager/source/Agentes/De%20Recaudacion/Ingresos%20brutos/RP.PDF) y
[notas de crédito](https://imagenes.agip.gob.ar/filemanager/source/Agentes/De%20Recaudacion/Ingresos%20brutos/NC.PDF).

## Falta

- Leer el TXT del libro mayor: se necesita un archivo real para conocer su formato.
- Compensar notas de crédito que se anulan entre sí: falta la regla contable.
- Confirmar la cuenta del importe a pagar.
- Controlar los dos dígitos verificadores del número local: AGIP no publica el cálculo en el diseño.
- Comparar el resultado con un mes ya presentado.

## Datos

Todo queda en `backend/datos/` (fuera de git): la base `arciba.db`, los `originales/` y las
`salidas/<período>/<fecha y hora>/`. Para hacer una copia de seguridad, cerrar la app y copiar esa carpeta.

## Pruebas

```powershell
cd backend; ..\.venv\Scripts\python.exe -m pytest
```
