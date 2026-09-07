// Impresora de tickets y cajon de dinero.
//
// Tres modos de conexion, en orden de preferencia:
//   1. serial    -> Web Serial API. Es el modo recomendado en Windows: la
//                   impresora termica instala un puerto COM virtual y desde ahi
//                   se le mandan comandos ESC/POS crudos (y el pulso del cajon).
//   2. usb       -> WebUSB, para impresoras que exponen la clase 7 sin que el
//                   driver del sistema se apodere de la interfaz.
//   3. navegador -> Respaldo universal: window.print() con hoja de estilo de
//                   80 mm. Funciona en cualquier navegador y con la impresora
//                   instalada como impresora de Windows, pero NO puede abrir el
//                   cajon salvo que el driver este configurado para hacerlo.
//
// Web Serial y WebUSB requieren Chrome/Edge/Opera sobre HTTPS o localhost.

import { comandos } from './escpos.js';
import { svgCodigoBarras } from './codigobarras.js';
import { formatearDinero, formatearFechaHora, pluralizarUnidad } from '../util/formato.js';
import { importeEnLetras } from '../util/numeroletras.js';

const CLAVE_MODO = 'mercado.impresora.modo';
const CLAVE_BAUDIOS = 'mercado.impresora.baudios';

/*
 * Velocidades habituales en impresoras termicas. Si no coincide con la que
 * trae configurada la impresora, el puerto abre sin error y los bytes salen,
 * pero del otro lado no se entiende nada y no imprime. Es el motivo mas comun
 * de "conecta pero no sale papel".
 */
export const BAUDIOS = [9600, 19200, 38400, 57600, 115200];
const ANCHO_TICKET = 42; // caracteres por linea en papel de 80 mm, fuente A

/** Arma el correlativo completo: 000-000-00-00000123 */
export function numeroDeFactura(venta) {
  const digitos = String(venta.correlativo ?? venta.numero ?? '').replace(/\D/g, '');
  return `${NEGOCIO.facturaPrefijo}-${digitos.padStart(8, '0')}`;
}

export const NEGOCIO = {
  rotulo: 'MERCADITO',
  nombre: 'EL AHORRO FAMILIAR',

  /*
   * Correlativo del SAR: establecimiento-punto de emision-tipo de documento.
   * Los ocho digitos finales los pone el numero de venta.
   *
   * Estos son valores de relleno. Cuando tenga su CAI, reemplacelos por los
   * que le autorizo el SAR; una factura fiscal necesita ademas el CAI impreso
   * y el rango y fecha limite de emision.
   */
  facturaPrefijo: '000-000-00',
  direccion: 'BARRIO SAN ANTONIO, LA PAZ',
  pie: 'Gracias por su compra!',
};

const impresora = {
  modo: localStorage.getItem(CLAVE_MODO) || 'navegador',
  conectada: false,
  puerto: null,
  dispositivo: null,
  endpoint: null,
  descripcion: '',
};

const oyentes = new Set();

export function alCambiarImpresora(manejador) {
  oyentes.add(manejador);
  manejador(estado());
  return () => oyentes.delete(manejador);
}

function avisar() {
  const instantanea = estado();
  for (const oyente of oyentes) oyente(instantanea);
}

export function baudiosActuales() {
  const guardado = Number(localStorage.getItem(CLAVE_BAUDIOS));
  return BAUDIOS.includes(guardado) ? guardado : 9600;
}

export function fijarBaudios(valor) {
  const numero = Number(valor);
  if (BAUDIOS.includes(numero)) localStorage.setItem(CLAVE_BAUDIOS, String(numero));
}

/**
 * Abre el puerto cuidando que no este ya abierto.
 * open() sobre un puerto abierto lanza "the port is already open"; y cerrar
 * primero es ademas la unica forma de aplicar una velocidad distinta.
 */
async function abrirPuerto(puerto, baudRate) {
  if (puerto.readable || puerto.writable) {
    try {
      await puerto.close();
    } catch (error) {
      console.warn('No se pudo cerrar el puerto antes de reabrirlo:', error);
    }
  }
  await puerto.open({ baudRate, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' });
}

export function estado() {
  return {
    modo: impresora.modo,
    baudios: baudiosActuales(),
    conectada: impresora.conectada,
    descripcion: impresora.descripcion,
    soportaSerial: 'serial' in navigator,
    soportaUSB: 'usb' in navigator,
    puedeAbrirCajon: impresora.conectada && impresora.modo !== 'navegador',
  };
}

function modoDirecto() {
  return impresora.conectada && impresora.modo !== 'navegador';
}

// ---------------------------------------------------------------- conexion

export async function conectarSerial({ baudRate = baudiosActuales() } = {}) {
  if (!('serial' in navigator)) {
    throw new Error('Este navegador no soporta Web Serial. Use Chrome o Edge sobre HTTPS.');
  }

  const puerto = await navigator.serial.requestPort();
  await abrirPuerto(puerto, baudRate);
  fijarBaudios(baudRate);

  const info = puerto.getInfo();
  impresora.puerto = puerto;
  impresora.modo = 'serial';
  impresora.conectada = true;
  // El VID/PID sirve para confirmar que se eligio la impresora y no otro COM.
  impresora.descripcion = info.usbVendorId
    ? `COM VID:${info.usbVendorId.toString(16)} PID:${info.usbProductId?.toString(16)} @ ${baudRate}`
    : `Puerto serie @ ${baudRate} baudios`;

  localStorage.setItem(CLAVE_MODO, 'serial');
  avisar();
  return estado();
}

export async function conectarUSB() {
  if (!('usb' in navigator)) {
    throw new Error('Este navegador no soporta WebUSB. Use Chrome o Edge sobre HTTPS.');
  }

  const dispositivo = await navigator.usb.requestDevice({ filters: [{ classCode: 7 }] });
  await dispositivo.open();
  if (!dispositivo.configuration) await dispositivo.selectConfiguration(1);

  let interfaz = null;
  let endpoint = null;
  for (const candidata of dispositivo.configuration.interfaces) {
    for (const alternativa of candidata.alternates) {
      const salida = alternativa.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
      if (salida) {
        interfaz = candidata;
        endpoint = salida.endpointNumber;
        break;
      }
    }
    if (interfaz) break;
  }

  if (!interfaz) {
    await dispositivo.close();
    throw new Error('La impresora no expone una interfaz de impresion utilizable por WebUSB.');
  }

  await dispositivo.claimInterface(interfaz.interfaceNumber);

  impresora.dispositivo = dispositivo;
  impresora.endpoint = endpoint;
  impresora.modo = 'usb';
  impresora.conectada = true;
  impresora.descripcion = dispositivo.productName || 'Impresora USB';

  localStorage.setItem(CLAVE_MODO, 'usb');
  avisar();
  return estado();
}

export function usarNavegador() {
  impresora.modo = 'navegador';
  impresora.conectada = true;
  impresora.descripcion = 'Dialogo de impresion del navegador';
  localStorage.setItem(CLAVE_MODO, 'navegador');
  avisar();
  return estado();
}

/**
 * Reconecta sin intervencion del usuario a un puerto ya autorizado antes.
 * Se llama al cargar la pagina para que la caja quede lista sola.
 */
export async function reconectar() {
  if (impresora.modo === 'serial' && 'serial' in navigator) {
    const [puerto] = await navigator.serial.getPorts();
    if (puerto) {
      try {
        await abrirPuerto(puerto, baudiosActuales());
        impresora.puerto = puerto;
        impresora.conectada = true;
        impresora.descripcion = `Puerto serie reconectado @ ${baudiosActuales()}`;
        avisar();
        return true;
      } catch (error) {
        console.warn('No se pudo reabrir el puerto serie:', error);
      }
    }
  }

  if (impresora.modo === 'usb' && 'usb' in navigator) {
    const [dispositivo] = await navigator.usb.getDevices();
    if (dispositivo) {
      try {
        await dispositivo.open();
        if (!dispositivo.configuration) await dispositivo.selectConfiguration(1);
        const numero = dispositivo.configuration.interfaces[0].interfaceNumber;
        await dispositivo.claimInterface(numero);
        impresora.dispositivo = dispositivo;
        impresora.endpoint = 1;
        impresora.conectada = true;
        impresora.descripcion = dispositivo.productName || 'Impresora USB (reconectada)';
        avisar();
        return true;
      } catch (error) {
        console.warn('No se pudo reabrir el dispositivo USB:', error);
      }
    }
  }

  usarNavegador();
  return false;
}

export async function desconectar() {
  try {
    if (impresora.puerto) await impresora.puerto.close();
    if (impresora.dispositivo) await impresora.dispositivo.close();
  } catch (error) {
    console.warn('Error cerrando la impresora:', error);
  }
  impresora.puerto = null;
  impresora.dispositivo = null;
  impresora.conectada = false;
  impresora.descripcion = '';
  avisar();
}

async function enviarBytes(bytes) {
  if (impresora.modo === 'serial' && impresora.puerto?.writable) {
    const escritor = impresora.puerto.writable.getWriter();
    try {
      await escritor.write(bytes);
    } finally {
      escritor.releaseLock();
    }
    return;
  }

  if (impresora.modo === 'usb' && impresora.dispositivo) {
    await impresora.dispositivo.transferOut(impresora.endpoint, bytes);
    return;
  }

  throw new Error('No hay una impresora ESC/POS conectada.');
}

// ---------------------------------------------------------------- cajon

/**
 * Abre el cajon de dinero. El cajon cuelga del puerto DK/RJ11 de la impresora,
 * asi que se abre mandandole el pulso ESC p a la impresora.
 */
export async function abrirCajon() {
  if (!modoDirecto()) {
    throw new Error(
      'En modo navegador el cajon no se abre desde la pagina. Configurelo en el ' +
        'driver: Impresoras y escaneres > POS-80C > Preferencias > Cash Drawer, ' +
        'con la opcion de abrir antes o despues de imprimir.'
    );
  }
  await enviarBytes(comandos().abrirCajon().aUint8Array());
}

// ---------------------------------------------------------------- tickets

/** Corta un texto en lineas que quepan a lo ancho, sin partir palabras. */
function envolverTexto(texto, ancho) {
  const lineas = [];
  let actual = '';

  for (const palabra of String(texto).split(' ')) {
    if (!actual.length) actual = palabra;
    else if (actual.length + 1 + palabra.length <= ancho) actual += ` ${palabra}`;
    else { lineas.push(actual); actual = palabra; }
  }
  if (actual) lineas.push(actual);

  return lineas;
}

/**
 * Imprime un recibo de venta.
 * venta = { numero, fecha, cajero, articulos:[{nombre,cantidad,precio,total}],
 *           subtotal, impuesto, total, recibido, cambio, metodoPago }
 */
export async function imprimirTicket(venta, { abrirCajonAlFinal = true } = {}) {
  if (!modoDirecto()) return imprimirEnNavegador(htmlTicket(venta));

  const c = comandos().inicializar();

  const fecha = venta.fecha instanceof Date ? venta.fecha : new Date();

  c.alinear(1).tamano(2, 2).negrita(true);
  c.linea(NEGOCIO.rotulo).linea(`"${NEGOCIO.nombre}"`);
  c.negrita(false).tamano(1, 1);
  c.linea(NEGOCIO.direccion);
  c.separador('=', ANCHO_TICKET);

  c.negrita(true).linea(`FACTURA ${numeroDeFactura(venta)}`).negrita(false);
  c.separador('=', ANCHO_TICKET);

  c.alinear(0);
  c.linea(`FECHA: ${fecha.toLocaleDateString('es-HN')} ${fecha.toLocaleTimeString('es-HN')}`);
  c.linea(`Cajero: ${venta.cajero || ''}`);
  c.separador('-', ANCHO_TICKET);

  for (const articulo of venta.articulos) {
    c.linea(articulo.nombre.slice(0, ANCHO_TICKET));
    c.columnas(
      `  ${articulo.cantidad} x ${formatearDinero(articulo.precio)}`,
      formatearDinero(articulo.total),
      ANCHO_TICKET
    );
  }

  c.separador('-', ANCHO_TICKET);
  c.columnas('Subtotal', formatearDinero(venta.subtotal), ANCHO_TICKET);
  c.columnas('ISV', formatearDinero(venta.impuesto), ANCHO_TICKET);
  c.negrita(true).tamano(1, 2);
  // tamano(1, 2) solo dobla el alto: el ancho de linea sigue siendo el mismo.
  c.columnas('TOTAL', formatearDinero(venta.total), ANCHO_TICKET);
  c.tamano(1, 1).negrita(false);

  if (venta.recibido != null) {
    c.columnas('Recibido', formatearDinero(venta.recibido), ANCHO_TICKET);
    c.columnas('Cambio', formatearDinero(venta.cambio), ANCHO_TICKET);
  }
  if (venta.metodoPago) c.linea(`Pago: ${venta.metodoPago}`);

  // El monto en letras, envuelto a lo ancho del papel.
  c.separador('-', ANCHO_TICKET);
  c.alinear(1);
  for (const linea of envolverTexto(importeEnLetras(venta.total), ANCHO_TICKET)) {
    c.linea(linea);
  }

  c.separador('=', ANCHO_TICKET);
  c.negrita(true).linea('!GRACIAS POR SU COMPRA!').negrita(false);
  if (venta.numero) c.codigoBarras(String(venta.numero), { altura: 50, ancho: 2 });

  c.avanzar(3).cortar();
  if (abrirCajonAlFinal) c.abrirCajon();

  await enviarBytes(c.aUint8Array());
}

/** Etiqueta de estante: nombre, precio y codigo de barras legible por la lectora. */
export async function imprimirEtiqueta(producto) {
  if (!modoDirecto()) return imprimirEnNavegador(htmlEtiqueta(producto));

  const c = comandos().inicializar();
  c.alinear(1);
  c.negrita(true).linea(producto.nombre.slice(0, ANCHO_TICKET)).negrita(false);
  if (producto.descripcion) c.linea(producto.descripcion.slice(0, ANCHO_TICKET));
  c.tamano(2, 2).linea(formatearDinero(producto.precioVenta)).tamano(1, 1);
  c.linea(`por ${producto.unidad || 'Unidad'}`);
  c.codigoBarras(producto.codigoBarras, { altura: 60, ancho: 2 });
  c.avanzar(2).cortar();

  await enviarBytes(c.aUint8Array());
}

/**
 * Corte de caja: el comprobante que firma el cajero al cerrar.
 * Se imprime dos veces si hace falta (uno para la caja, otro para el dueno).
 */
export async function imprimirCorte(caja, resumen, cierre) {
  if (!modoDirecto()) return imprimirEnNavegador(htmlCorte(caja, resumen, cierre));

  const c = comandos().inicializar();

  c.alinear(1).tamano(2, 2).negrita(true).linea(NEGOCIO.nombre).negrita(false).tamano(1, 1);
  c.linea('CORTE DE CAJA').separador('=', ANCHO_TICKET);

  c.alinear(0);
  c.columnas(`Caja: ${caja.numero}`, formatearFechaHora(new Date()), ANCHO_TICKET);
  c.linea(`Abrio:  ${caja.abiertaPor}`);
  c.linea(`Cierra: ${cierre.cajero}`);
  c.separador('-', ANCHO_TICKET);

  c.columnas('Fondo inicial', formatearDinero(resumen.fondoInicial), ANCHO_TICKET);
  c.columnas(`Ventas (${resumen.cantidadVentas})`, formatearDinero(resumen.ventas), ANCHO_TICKET);
  c.columnas('  ISV incluido', formatearDinero(resumen.impuesto), ANCHO_TICKET);
  c.columnas('Ingresos', formatearDinero(resumen.ingresos), ANCHO_TICKET);
  c.columnas('Egresos', `-${formatearDinero(resumen.egresos)}`, ANCHO_TICKET);
  c.separador('-', ANCHO_TICKET);

  c.negrita(true);
  c.columnas('EFECTIVO ESPERADO', formatearDinero(cierre.esperado), ANCHO_TICKET);
  c.columnas('EFECTIVO CONTADO', formatearDinero(cierre.contado), ANCHO_TICKET);
  c.negrita(false);

  const etiqueta = cierre.diferencia === 0
    ? 'SIN DIFERENCIA'
    : cierre.diferencia > 0 ? 'SOBRANTE' : 'FALTANTE';
  c.separador('-', ANCHO_TICKET);
  c.negrita(true).tamano(1, 2);
  c.columnas(etiqueta, formatearDinero(Math.abs(cierre.diferencia)), ANCHO_TICKET);
  c.tamano(1, 1).negrita(false);

  if (cierre.nota) {
    c.separador('-', ANCHO_TICKET);
    c.linea(`Nota: ${cierre.nota}`);
  }

  c.separador('=', ANCHO_TICKET);
  c.avanzar(2);
  c.alinear(1).linea('_______________________').linea('Firma del cajero');
  c.avanzar(3).cortar();

  await enviarBytes(c.aUint8Array());
}

/**
 * Prueba de nivel mas bajo posible: texto ASCII y saltos de linea, sin un solo
 * comando ESC/POS. Sirve para separar dos causas que se confunden:
 *
 *   - No sale NADA  -> el puerto o la velocidad estan mal (o no es la impresora).
 *   - Sale el texto -> el enlace funciona y el problema esta en los comandos.
 *
 * Se manda tambien un avance de papel para que el movimiento sea visible aunque
 * el texto salga ilegible por velocidad equivocada.
 */
export async function imprimirTextoPlano() {
  if (!modoDirecto()) {
    throw new Error('Conecte la impresora por puerto serie o USB para esta prueba.');
  }

  const texto = `PRUEBA DIRECTA
${baudiosActuales()} baudios
${new Date().toLocaleTimeString()}
`;
  const bytes = [...texto].map((c) => c.charCodeAt(0) & 0x7f);
  bytes.push(0x0a, 0x0a, 0x0a, 0x0a, 0x0a, 0x0a);

  await enviarBytes(new Uint8Array(bytes));
}

/** Impresion de prueba para verificar que el hardware quedo bien conectado. */
export async function imprimirPrueba() {
  const ventaDemo = {
    numero: 'PRUEBA001',
    fecha: new Date(),
    cajero: 'Prueba de hardware',
    articulos: [{ nombre: 'Articulo de prueba', cantidad: 1, precio: 10, total: 10 }],
    subtotal: 10,
    impuesto: 1.5,
    total: 11.5,
  };

  if (!modoDirecto()) return imprimirEnNavegador(htmlTicket(ventaDemo));

  const c = comandos().inicializar();
  c.alinear(1).tamano(2, 2).negrita(true).linea(NEGOCIO.nombre).negrita(false).tamano(1, 1);
  c.linea('PRUEBA DE IMPRESORA').separador('=', ANCHO_TICKET);
  c.alinear(0);
  c.linea(`Fecha: ${formatearFechaHora(new Date())}`);
  c.linea(`Modo:  ${impresora.modo}`);
  c.linea('Acentos: áéíóú / ñ / Ñ / ü');
  c.separador('-', ANCHO_TICKET);
  c.alinear(1).codigoBarras('1234567890', { altura: 50 });
  c.linea('Si lee este ticket, todo esta listo.');
  c.avanzar(3).cortar();

  await enviarBytes(c.aUint8Array());
}

// ------------------------------------------------ respaldo por navegador

function imprimirEnNavegador(html) {
  const marco = document.createElement('iframe');
  marco.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(marco);

  const documento = marco.contentDocument;
  documento.open();
  documento.write(html);
  documento.close();

  return new Promise((resolver) => {
    marco.contentWindow.focus();
    marco.contentWindow.print();
    // Damos margen al dialogo de impresion antes de soltar el iframe.
    setTimeout(() => {
      marco.remove();
      resolver();
    }, 1000);
  });
}

function envoltura(cuerpo) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<style>
  /*
   * Hoja de estilo pensada para papel termico de 80 mm, que marca por puntos
   * de calor y pierde los trazos finos. De ahi tres decisiones:
   *
   *  - Todo en negrita: es lo que mas mejora la legibilidad en termico.
   *  - Sin monoespaciada: las columnas se alinean con flexbox, no rellenando
   *    con espacios, asi que no hace falta y una sans se lee mucho mejor.
   *  - print-color-adjust exact, para que el navegador no aclare el negro.
   */
  @page { size: 80mm auto; margin: 2mm 3mm; }

  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }

  body {
    width: 74mm;
    margin: 0;
    color: #000;
    font-family: "Segoe UI", Arial, Helvetica, sans-serif;
    font-size: 13px;
    font-weight: 700;
    line-height: 1.35;
  }

  .centro { text-align: center; }
  .grande { font-size: 17px; }
  .enorme { font-size: 23px; letter-spacing: -.02em; }
  .chico { font-size: 11.5px; }

  .fila { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .fila span:last-child { white-space: nowrap; }

  hr { border: 0; border-top: 2px solid #000; margin: 5px 0; }

  table { width: 100%; border-collapse: collapse; }
  td { padding: 2px 0; vertical-align: top; }
  .der { text-align: right; white-space: nowrap; }

  /* El correlativo enmarcado: es lo que se busca al reclamar una compra. */
  .factura {
    margin: 2mm 0 1mm;
    padding: 1mm 0;
    border-top: 2px solid #000;
    border-bottom: 2px solid #000;
    text-align: center;
    font-size: 1.08em;
  }

  /* El monto en letras da fe si el termico se desvanece. */
  .letras {
    margin-top: 2mm;
    padding: 1.5mm 0;
    border-top: 1px dashed #000;
    text-align: center;
    line-height: 1.3;
  }

  /* Etiqueta de estante */
  .etiqueta { padding: 2mm 0; }
  .etiqueta .enorme { margin: 1mm 0; }

  /*
   * El SVG se imprime a su tamano natural: escalarlo deformaria el ancho de
   * las barras y el lector dejaria de reconocerlas.
   */
  .barras { margin-top: 2mm; }
  .barras svg { max-width: 100%; height: auto; }
</style></head><body>${cuerpo}</body></html>`;
}

function htmlTicket(venta) {
  const articulos = venta.articulos
    .map(
      (a) => `<tr><td colspan="2">${escapar(a.nombre)}</td></tr>
        <tr><td>&nbsp;&nbsp;${a.cantidad} x ${formatearDinero(a.precio)}</td>
        <td class="der">${formatearDinero(a.total)}</td></tr>`
    )
    .join('');

  const fecha = venta.fecha instanceof Date ? venta.fecha : new Date();

  return envoltura(`
    <div class="centro grande">${escapar(NEGOCIO.rotulo)}</div>
    <div class="centro grande">"${escapar(NEGOCIO.nombre)}"</div>
    <div class="centro chico">${escapar(NEGOCIO.direccion)}</div>

    <div class="factura">FACTURA ${escapar(numeroDeFactura(venta))}</div>
    <div>FECHA: ${fecha.toLocaleDateString('es-HN')} ${fecha.toLocaleTimeString('es-HN')}</div>
    <div>Cajero: ${escapar(venta.cajero || '')}</div>
    <hr>

    <table>${articulos}</table>
    <hr>

    <div class="fila"><span>Subtotal</span><span>${formatearDinero(venta.subtotal)}</span></div>
    <div class="fila"><span>ISV</span><span>${formatearDinero(venta.impuesto)}</span></div>
    <div class="fila enorme"><span>TOTAL</span><span>${formatearDinero(venta.total)}</span></div>
    ${venta.recibido != null ? `
    <div class="fila"><span>Recibido</span><span>${formatearDinero(venta.recibido)}</span></div>
    <div class="fila grande"><span>CAMBIO</span><span>${formatearDinero(venta.cambio)}</span></div>` : ''}

    <div class="letras">${escapar(importeEnLetras(venta.total))}</div>
    <hr>
    <div class="centro grande">¡GRACIAS POR SU COMPRA!</div>
  `);
}

function htmlCorte(caja, resumen, cierre) {
  const fila = (etiqueta, valor, clase = '') =>
    `<div class="fila ${clase}"><span>${escapar(etiqueta)}</span><span>${valor}</span></div>`;

  const etiquetaDif = cierre.diferencia === 0
    ? 'SIN DIFERENCIA'
    : cierre.diferencia > 0 ? 'SOBRANTE' : 'FALTANTE';

  return envoltura(`
    <div class="centro grande">${escapar(NEGOCIO.nombre)}</div>
    <div class="centro">CORTE DE CAJA</div>
    <hr>
    <div class="fila"><span>Caja: ${escapar(caja.numero)}</span><span>${formatearFechaHora(new Date())}</span></div>
    <div>Abrio: ${escapar(caja.abiertaPor)}</div>
    <div>Cierra: ${escapar(cierre.cajero)}</div>
    <hr>
    ${fila('Fondo inicial', formatearDinero(resumen.fondoInicial))}
    ${fila(`Ventas (${resumen.cantidadVentas})`, formatearDinero(resumen.ventas))}
    ${fila('  ISV incluido', formatearDinero(resumen.impuesto))}
    ${fila('Ingresos', formatearDinero(resumen.ingresos))}
    ${fila('Egresos', '-' + formatearDinero(resumen.egresos))}
    <hr>
    ${fila('EFECTIVO ESPERADO', formatearDinero(cierre.esperado))}
    ${fila('EFECTIVO CONTADO', formatearDinero(cierre.contado))}
    <hr>
    ${fila(etiquetaDif, formatearDinero(Math.abs(cierre.diferencia)), 'enorme')}
    ${cierre.nota ? `<div>Nota: ${escapar(cierre.nota)}</div>` : ''}
    <hr>
    <div class="centro" style="margin-top:24px">_______________________<br>Firma del cajero</div>
  `);
}

function htmlEtiqueta(producto) {
  // El SVG ya incluye los digitos debajo de las barras, asi que no se repite
  // el codigo como texto aparte.
  const barras = svgCodigoBarras(producto.codigoBarras);

  return envoltura(`
    <div class="centro etiqueta">
      <div class="grande">${escapar(producto.nombre)}</div>
      ${producto.descripcion ? `<div class="chico">${escapar(producto.descripcion)}</div>` : ''}
      <div class="enorme">${formatearDinero(producto.precioVenta)}</div>
      <div class="chico">por ${escapar(pluralizarUnidad(1, producto.unidad))}</div>
      <div class="barras">
        ${barras || `<span style="font-family:monospace;letter-spacing:2px">${escapar(producto.codigoBarras)}</span>`}
      </div>
    </div>
  `);
}

function escapar(valor) {
  const mapa = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
  return String(valor ?? '').replace(/[&<>"]/g, (caracter) => mapa[caracter]);
}
