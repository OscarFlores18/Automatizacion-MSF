# ARCIBA · Materiales San Fernando

Página web local que revisa las percepciones, retenciones y notas de crédito del mes,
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

No tiene login. En **Configuración** se cargan las credenciales con las que entran los bots
(AGIP / e-ARCIBA, ARBA y ARCA) y la pausa entre consultas a AGIP. AGIP entra con la cuenta
miBA: CUIL o correo electrónico y contraseña. SAP no lleva credencial: el TXT llega por mail y se carga en el período. Las claves quedan en el
Administrador de credenciales de Windows (no en `backend/datos/`, ni en los logs) y la página
nunca las devuelve: solo dice si están cargadas.

## Bots

Manejan el Chrome instalado en la PC (Playwright, `pip install -r backend/requirements.txt`), con
la ventana visible y un perfil propio en `datos/navegador` (la sesión de miBA dura entre una corrida
y otra). Con `ARCIBA_BOT_OCULTO=1` corren sin ventana. Corren en segundo plano, uno a la vez, con
avance, registro y botón para cancelar.

Reglas fijas (`backend/app/bots/`):
- **Nunca** presentan, confirman, envían, firman, rectifican ni pagan: todos los clics pasan por
  `seguro.clic`, que se niega a tocar esos botones y frena.
- Si el sitio pide un captcha o un código, frenan y te piden que lo resuelvas en la ventana
  (esperan 5 minutos).
- Si algo sale mal, no reintentan solos: anotan el error y frenan.
- La clave sale del Administrador de credenciales; nunca se anota en el registro.

La cuenta miBA es de una persona: en Configuración, **Representa a** elige la empresa por la que operan
(por defecto Materiales San Fernando; las opciones son las de la cuenta, las lee el bot al entrar).

Lo que hay hoy (los dos **solo leen**):
- **Probar ingreso**: entra con la cuenta miBA, elige la empresa, guarda captura y HTML de la
  pantalla en `datos/bots/<fecha y hora>/` y cierra.
- **Consultar e-ARCIBA**: entra, abre e-Arciba y lee la lista de DDJJ (estado, fecha de
  presentación, operaciones, notas de crédito, importe a pagar) sin hacer clic en nada adentro.
  Queda en `datos/earciba.json` (sin CUIT ni datos del firmante). Cada período muestra
  **En e-ARCIBA**: lo presentado contra lo que calcula la página, con la diferencia.

Lo que falta:
- **Importar en e-ARCIBA**: para mapear la pantalla hace falta una DDJJ en borrador («Nueva DDJJ»),
  y eso cambia la cuenta en AGIP: se hace solo con el OK explícito. Ojo: en e-ARCIBA el botón que
  sube el TXT dice «Enviar» (no es presentar); el freno lo bloquea y habrá que permitir solo ese.
- **Consulta de la situación de cada CUIT**: falta ver en qué servicio de AGIP está.

## App de escritorio (Control Tributario)

La misma página en una ventana de Windows, sin terminales ni navegador.

```powershell
.\build_app.ps1
```

Arma `dist\ControlTributario-Setup.exe` (con Inno Setup 6) y la carpeta `dist\ControlTributario`.
Desde el código, sin armar el .exe: `cd frontend; npx ng build`, y después
`.venv\Scripts\python desktop.py`.

- **Instalar o actualizar:** doble clic en el instalador. No pide administrador y deja el ícono en
  el Escritorio y en el menú Inicio. Una versión nueva se instala encima de la anterior.
- **Datos:** quedan en `Documentos\Control Tributario` y no se tocan al actualizar ni al desinstalar.
  La primera vez, `build_app.ps1` copia ahí lo cargado en `backend\datos`; desde entonces van
  por separado: lo que se carga en la app no aparece en la versión de desarrollo, ni al revés.
- **Credenciales:** son las del Administrador de credenciales de Windows, las mismas que usa la
  versión de desarrollo en esta PC.

### Publicar una versión

Como en Control de Facturas, con los releases de GitHub:

1. Subir el número de `VERSION` (por ejemplo, de `1.0.0` a `1.0.1`), commitear y subir a `develop`.
2. `.\build_app.ps1`. Al terminar muestra el enlace para crear el release ya completo.
3. Abrir el enlace, arrastrar `dist\ControlTributario-Setup.exe`, escribir qué cambió y **Publish release**.

Al abrirse, la app busca el último release. Si es más nuevo, muestra arriba «↑ Versión X»; con
**Actualizar ahora** lo baja, comprueba que sea el publicado (SHA-256), lo instala encima y se vuelve
a abrir. No actualiza mientras trabaja un bot. El archivo tiene que llamarse exactamente
`ControlTributario-Setup.exe` y el release no puede quedar como borrador ni como «pre-release».
El repositorio es público: cualquiera puede bajar el instalador, que no lleva datos ni credenciales.

### En otra PC

Se lleva solo `ControlTributario-Setup.exe`: no hace falta Python ni Node. Hacen falta:

1. Google Chrome, para los bots.
2. WebView2, que ya viene con Windows 10 y 11. Si la ventana queda en blanco, instalar
   «Microsoft Edge WebView2 Runtime» desde la página de Microsoft.
3. Cargar las credenciales en la app: no viajan con el instalador.

Si Windows muestra «Windows protegió su PC» (pasa con los .exe sin firma): **Más información** →
**Ejecutar de todas formas**.

## Uso

La página (Control Tributario, antes ARCIBA Control) tiene una barra lateral con las secciones y, arriba, el **período en
uso** (lo usan Conciliación, Validaciones, Hallazgos y Automatización), el estado del sistema y la
ayuda «?».

| Sección | Para qué |
| --- | --- |
| Nueva ejecución | Cargar los archivos del mes, ver el resumen e iniciar |
| Conciliación | Las NC contra su comprobante original; decidir incluir o excluir |
| Validaciones | Cada control del sistema con su resultado y el detalle |
| Automatización | Etapas, registro, bots de AGIP (solo leen), comparación con e-ARCIBA y capturas |
| Hallazgos | Errores y avisos con la acción sugerida; **Descargar hallazgos en Excel** |
| Historial | Todas las ejecuciones; cada una con sus archivos, evidencias y registro |
| Configuración | Credenciales, preferencias de automatización, navegador y permisos |

En **Nueva ejecución**:

1. Soltar el **TXT de SAP** (percepciones y retenciones juntas, 226 caracteres por línea) y, si
   llegó, el **TXT de notas de crédito** (119 caracteres). Si mandaron Excel, se tilda «Las
   percepciones o retenciones vinieron en Excel» (uno de percepciones y otro de retenciones). El
   **Excel del mayor contable** figura como «Próximamente»: falta un ejemplo real. En `ejemplos/` hay dos TXT inventados.
2. El mes sale de las fechas del archivo. Si trae fechas de varios meses, o el elegido no coincide,
   avisa: decide la persona. No hace falta crear el período antes: se crea solo.
3. **Iniciar ejecución** (con un resumen antes). Corre en segundo plano, de a una, se puede
   cancelar y queda en el Historial. Las etapas se siguen en **Automatización**:
   1. **Lectura de archivos**.
   2. **Conciliación de notas de crédito**, contra los comprobantes de todos los meses cargados.
   3. **Clasificación de contribuyentes** (situación e inscripción).
   4. **Generación y control del TXT**: genera el Excel de hallazgos y los TXT, y vuelve a leer los
      TXT como los leería AGIP para comparar línea por línea, campo por campo y el total.
   5. **Comparación con e-ARCIBA**: con la cuenta de AGIP cargada, el bot lee la DDJJ del mes
      (solo lee) y compara operaciones e importe.
   6. **Importación y presentación**: detenida siempre. Importar crea un borrador en e-ARCIBA y
      necesita autorización; presentar lo hace siempre una persona.

La ejecución **se detiene donde falta una decisión** y termina «con pendientes»: NC sin decidir (no
hay regla aprobada), CUIT sin situación (la consulta automática a AGIP todavía no está), errores en
los datos o diferencias con e-ARCIBA. Se resuelven en Conciliación, Contribuyentes o en SAP (ver
Hallazgos) y se vuelve a ejecutar.
Si e-ARCIBA falla, no reintenta: muestra el error y sigue con lo demás ya hecho.

Para que una NC encuentre su comprobante de un mes anterior, ese mes tiene que estar cargado.
Las NC cuyo comprobante es de otro mes llevan la marca **Otro mes**: cómo tratarlas (neutralizarlas
contra otra factura, llevarlas a pérdida o reclamarlas al cliente) está por definirse, así que la
página solo las señala.

### Clientes mal cargados en SAP

Lo acordado: **no se tocan los datos maestros de SAP**. La página corrige la situación y el número
solo para el TXT, y arma el listado para mandarle al sector que los carga en San Fernando:
**Validaciones** → **Clientes mal cargados en SAP** (también va como hoja
«Para corregir en SAP» en el Excel de revisión). Dice cómo vino cada CUIT, cómo es correcto y
por qué. En naranja, los que todavía hay que verificar en AGIP.

No se listan los cambios que son solo de formato del TXT (Convenio con el CUIT, No inscripto con
ceros): SAP guarda bien el número de IIBB y no es un error suyo.

## Excel de percepciones y retenciones

- Una fila por operación. Las columnas se reconocen por el **título**, no por el orden; el título
  puede estar en alguna de las primeras 10 filas. Cada cuadro tiene un enlace para bajar la
  plantilla con todas las columnas (las obligatorias, en negrita).
- Sirven los títulos de la hoja «Movimientos» del Excel de revisión y sinónimos comunes
  (CUIT, Razón social, Base imponible, Importe retenido, Condición IVA…). Están en
  `backend/app/planilla.py`.
- Obligatorias: Norma, Fecha, Tipo comprobante, Nro comprobante, Monto comprobante, Documento,
  Situacion iva, Razon social, Alicuota y Practicada.
- Si faltan, se completan así: tipo de documento 3 (CUIT), fecha del comprobante = fecha,
  IVA y otros conceptos en 0, monto sujeto = comprobante − IVA − otros, total = practicada.
  Situación e inscripción IB pueden venir vacías: se completan en **Contribuyentes**.
- Fechas como fecha de Excel o texto `dd/mm/aaaa`; importes como número o texto (`1.234,56`);
  CUIT con o sin guiones.
- Si una fila no se puede leer, se rechaza el Excel entero y se dice qué filas están mal.
  Un Excel de percepciones con filas de retenciones (o al revés) también se rechaza.
- Excel viejo (.xls): hay que guardarlo como .xlsx.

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

- Probar la carga con un Excel real de percepciones y otro de retenciones y ajustar los títulos
  si usan otros nombres.
- Leer el Excel o TXT del mayor contable: se necesita un archivo real para conocer su formato.
- Importar en e-ARCIBA: falta la autorización y un borrador de prueba.
- Compensar notas de crédito que se anulan entre sí: falta la regla contable.
- Confirmar la cuenta del importe a pagar.
- Controlar los dos dígitos verificadores del número local: AGIP no publica el cálculo en el diseño.
- Comparar el resultado con un mes ya presentado.
- Definir el tratamiento de las NC de meses anteriores (quedó para más debate en la reunión).

## Datos

Todo queda en `backend/datos/` (fuera de git): la base `arciba.db`, los `originales/` y las
`salidas/<período>/<fecha y hora>/`. Para hacer una copia de seguridad, cerrar la app y copiar esa carpeta.

## Pruebas

```powershell
cd backend; ..\.venv\Scripts\python.exe -m pytest
```
