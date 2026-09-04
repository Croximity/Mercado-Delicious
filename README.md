# El Ahorro Familiar — Punto de venta e inventario

Aplicacion web con Firebase (Auth + Firestore + Hosting) para el negocio.
Pensada para funcionar en la caja con **lectora de codigo de barras**,
**impresora termica de tickets** y **cajon de dinero**.

Proyecto Firebase: `delicius-condimentos`

## Que hay hasta ahora

| Pantalla | Archivo | Descripcion |
|---|---|---|
| Acceso | [index.html](index.html) | Login sin registro. Acepta `admin` / `cajero` o el correo completo. |
| Inventario | [inventario.html](inventario.html) | Alta, edicion, busqueda, foto, ajuste de existencias e impresion de etiquetas. |
| Cobro | [cobro.html](cobro.html) | Caja en efectivo: catalogo con foto, carrito, cambio, ticket y cajon. |

## Puesta en marcha

```bash
npm install
```

### 1. Habilitar el metodo de acceso

En la consola de Firebase → **Authentication → Sign-in method** → habilitar
**Correo electronico/contrasena**. (El registro publico queda deshabilitado
porque la app nunca llama a `createUserWithEmailAndPassword`.)

### 2. Crear la base de datos

**Firestore Database → Crear base de datos** (modo produccion, region
`nam5` o la mas cercana).

### 3. Crear los dos usuarios por defecto

Descargue la llave de cuenta de servicio en
**Configuracion del proyecto → Cuentas de servicio → Generar nueva clave privada**,
guardela como `serviceAccountKey.json` en la raiz (ya esta en `.gitignore`) y corra:

```bash
npm run usuarios
```

| Rol | Usuario para entrar |
|---|---|
| Administrador | `admin` |
| Cajero | `cajero` |

En la pantalla de acceso basta escribir el usuario: el dominio se completa solo.

Las contrasenas **no viven en el repositorio**. El script genera una distinta
para cada usuario y la muestra una unica vez en la consola; anotela en ese
momento, porque Firebase las guarda con hash y no se pueden volver a leer.

Para fijarlas usted mismo en lugar de que se generen:

```bash
CLAVE_ADMIN='...' CLAVE_CAJERO='...' npm run usuarios
```

El script es idempotente: correrlo de nuevo repone una contrasena olvidada
(genera una nueva y la muestra).

> El rol se guarda como *custom claim* del token, por eso las reglas de
> Firestore lo leen sin consultar la base de datos.

### 4. Probar en local

```bash
npm run dev          # http://localhost:5173
```

### 5. Publicar

```bash
npm install -g firebase-tools
firebase login
npm run deploy       # build + hosting + reglas de Firestore
```

Queda en `https://delicius-condimentos.web.app`.

## Roles

| Accion | Administrador | Cajero |
|---|---|---|
| Ver inventario | si | si |
| Agregar / editar / eliminar productos | si | no |
| Subir foto de producto | si | no |
| Ajustar existencias | si | si |
| Cobrar ventas | si | si |
| Imprimir etiquetas y tickets | si | si |

Al entrar, cada rol aterriza donde trabaja: el administrador en inventario, el
cajero en la caja.

Se aplica en dos capas: la interfaz oculta y deshabilita los controles, y
[firestore.rules](firestore.rules) lo impone del lado del servidor (la unica
que cuenta de verdad).

## Hardware

### Lectora de codigo de barras

No necesita drivers ni permisos. Las lectoras USB y Bluetooth trabajan en modo
*keyboard wedge*: teclean el codigo y cierran con Enter.
[src/hardware/escaner.js](src/hardware/escaner.js) las distingue de una persona
por la velocidad de tecleo (una lectora manda todo el codigo en menos de 60 ms
por tecla).

En la pantalla de inventario, al disparar la lectora:

- **Codigo ya registrado** → filtra la tabla, resalta la fila y carga el producto para editarlo.
- **Codigo nuevo** → llena el campo de codigo y salta al nombre para darlo de alta.

Funciona con el foco en cualquier parte de la pagina. El boton
**Simular lectura** permite probar el flujo sin la pistola conectada.

### Impresora de tickets y cajon de dinero

[src/hardware/impresora.js](src/hardware/impresora.js) tiene tres modos:

| Modo | Como | Abre el cajon |
|---|---|---|
| `serial` | Web Serial sobre el puerto COM virtual de la impresora — **recomendado en Windows** | si |
| `usb` | WebUSB (clase de impresora) | si |
| `navegador` | `window.print()` con hoja de estilo de 80 mm — respaldo universal | no* |

\* En modo navegador el cajon solo se abre si el driver de Windows esta
configurado con "abrir cajon antes/despues de imprimir".

Los comandos son **ESC/POS** ([src/hardware/escpos.js](src/hardware/escpos.js)),
compatibles con Epson TM-T20/T88, Bixolon, Xprinter, 3nStar y similares:
CP850 para tildes y enies, corte de papel, codigo de barras CODE128 y el pulso
`ESC p` del cajon.

> El cajon de dinero se conecta al puerto **RJ11/DK de la impresora**, no a la
> computadora: "abrir la caja" es mandarle el pulso a la impresora.

Web Serial y WebUSB requieren **Chrome, Edge u Opera** sobre **HTTPS o
localhost**. Firebase Hosting sirve HTTPS, asi que en produccion funciona.
La autorizacion del puerto se recuerda: al recargar la pagina se reconecta sola.

## Datos

### `productos/{codigoBarras}`

El codigo de barras es el **ID del documento**: una lectura de la pistola
encuentra el producto con una sola consulta directa y no se pueden duplicar
codigos. Para producto a granel se genera un codigo interno (`INT...`).

```
nombre, descripcion, categoria, unidad,
precioCompra, precioVenta, existencia, impuesto,
activo, creadoEn, creadoPor, actualizadoEn, actualizadoPor
```

No hay stock minimo por producto: el aviso de "quedan pocos" usa un umbral
unico, `UMBRAL_ESCASO` en [src/firebase/productos.js](src/firebase/productos.js).

### `imagenes/{codigoBarras}`

La foto, comprimida a 320 px y guardada como data URI. Va en coleccion aparte
para que las listas de inventario y de cobro lean documentos pequenos; la
imagen se pide solo cuando entra en pantalla.

El proyecto esta en plan Spark, donde Cloud Storage no se puede aprovisionar
sin tarjeta. Si algun dia pasa a Blaze, migrar es reescribir `guardarImagen` y
`obtenerImagen` en [src/firebase/imagenes.js](src/firebase/imagenes.js).

### `ventas/{id}` y `contadores/ventas`

Cada cobro se guarda con su correlativo (`V-000001`), el detalle de articulos,
los totales, el efectivo recibido y el cambio. La venta, el correlativo y el
descuento de existencias ocurren en **una sola transaccion**: o se guarda todo,
o no se guarda nada. Una venta cobrada no se edita ni se borra.

### `movimientos/{id}`

Bitacora de entradas y salidas de existencias. Solo se crea, nunca se edita.

Se conserva **18 meses** (un cierre anual completo con margen). Cada documento
lleva un campo `expiraEn` con su fecha de vencimiento, pensado para una politica
TTL de Firestore... que solo existe en plan Blaze. Mientras el proyecto siga en
el plan gratuito, la limpieza es manual:

```bash
npm run limpiar          # muestra que se borraria, sin tocar nada
npm run limpiar -- --si  # borra de verdad
```

Conviene correrlo un par de veces al ano. Si algun dia el proyecto pasa a Blaze,
se activa el TTL sobre `expiraEn` y el script deja de hacer falta.

> Esto vale **solo** para la bitacora de inventario. Las ventas no se borran
> nunca: son respaldo fiscal.

### `usuarios/{uid}`

Perfil de respaldo del rol. Solo lo escribe el Admin SDK.

## Estructura

```
index.html              login
inventario.html         inventario
cobro.html              caja
src/
  firebase/   config.js  auth.js  productos.js  imagenes.js  ventas.js
  hardware/   escaner.js  escpos.js  impresora.js
  paginas/    login.js  inventario.js  cobro.js
  util/       formato.js  guardia.js  notificaciones.js
  estilos/    base.css  shell.css  login.css  inventario.css  cobro.css
scripts/      crear-usuarios.js
```

## Configuracion del negocio

- Nombre, direccion, telefono y RTN del ticket: `NEGOCIO` en [src/hardware/impresora.js](src/hardware/impresora.js).
- Moneda y formato de fecha: `MONEDA` y `LOCALE` en [src/util/formato.js](src/util/formato.js) (por defecto lempiras, `es-HN`).
- Categorias y unidades: [src/firebase/productos.js](src/firebase/productos.js).

## Pendiente

- Pantalla de punto de venta (carrito, cobro, cambio) — ya puede usar
  `imprimirTicket()` y `abrirCajon()`, que estan listos.
- Reportes de ventas y corte de caja.
