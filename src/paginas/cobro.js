import '../firebase/config.js';
import { cerrarSesion } from '../firebase/auth.js';
import { CATEGORIAS, escucharProductos, estaAgotado } from '../firebase/productos.js';
import { cargarCuandoSeVea } from '../firebase/imagenes.js';
import { calcularTotales, registrarVenta, anularVenta } from '../firebase/ventas.js';
import { escucharCajaAbierta } from '../firebase/caja.js';
import { alEscanear, simularLectura } from '../hardware/escaner.js';
import {
  alCambiarImpresora,
  conectarSerial,
  usarNavegador,
  reconectar,
  desconectar,
  imprimirTicket,
  abrirCajon,
} from '../hardware/impresora.js';
import { protegerPagina } from '../util/guardia.js';
import { vigilarConexion } from '../util/conexion.js';
import { formatearDinero, escaparHtml, sinTildes, pluralizarUnidad } from '../util/formato.js';
import { exito, error as avisarError, advertencia, confirmar } from '../util/notificaciones.js';

const elemento = (id) => document.getElementById(id);

const rejilla = elemento('rejilla');
const lineas = elemento('lineas');
const buscador = elemento('buscador');
const campoRecibido = elemento('recibido');
const mensajeVacio = elemento('mensaje-vacio');

/*
 * Tope de tarjetas pintadas de una vez. Con la cache de Firestore el costo de
 * traer el catalogo deja de importar, pero dibujar miles de nodos en el DOM
 * traba el navegador igual. Quien busca algo concreto usa la lectora o el
 * buscador; la rejilla es para ojear.
 */
const TOPE_REJILLA = 60;

// Monedas y billetes hondurenos de uso corriente, para cobrar sin teclear
// el monto. Con "Exacto" delante son 10 botones: dos filas justas de cinco.
const DENOMINACIONES = [1, 2, 5, 10, 20, 50, 100, 200, 500];

let sesion = null;
let productos = [];
let categoriaActiva = 'Todas';
let cobrando = false;
let cajaAbierta = null;
let ventaEnPantalla = null;

/** codigoBarras -> { codigoBarras, nombre, precio, impuesto, cantidad, existencia } */
const carrito = new Map();

// ------------------------------------------------------------------ arranque

protegerPagina({ requiereSesion: true, destino: '/index.html' }).then((datos) => {
  if (!datos) return;
  sesion = datos;

  elemento('nombre-usuario').textContent = sesion.nombre;
  elemento('rol-usuario').textContent = sesion.rol;
  document.body.dataset.rol = sesion.rol;
  vigilarConexion();

  dibujarCategorias();
  dibujarPagoRapido();
  prepararEventos();
  prepararHardware();

  // El estado de la caja manda: si otra terminal la cierra, esta se entera.
  escucharCajaAbierta(
    (caja) => {
      cajaAbierta = caja;
      elemento('aviso-caja').classList.toggle('oculto', Boolean(caja));
      actualizarCambio();
    },
    (fallo) => {
      console.error('Error consultando la caja:', fallo);
      avisarError('No se pudo consultar el estado de la caja.');
    }
  );

  escucharProductos(
    (lista) => {
      // En la caja no tiene sentido ofrecer lo que esta dado de baja.
      productos = lista.filter((producto) => producto.activo !== false);
      dibujarCatalogo();
      sincronizarCarritoConInventario();
    },
    (fallo) => {
      console.error('Error escuchando productos:', fallo);
      avisarError('No se pudo cargar el catalogo.');
      elemento('texto-vacio').textContent = 'No se pudo cargar el catalogo.';
      mensajeVacio.classList.remove('oculto');
    }
  );
});

elemento('boton-salir').addEventListener('click', async () => {
  await cerrarSesion();
  window.location.replace('/index.html');
});

// ------------------------------------------------------------------ catalogo

function dibujarCategorias() {
  const todas = ['Todas', ...CATEGORIAS];
  elemento('categorias').innerHTML = todas
    .map(
      (nombre) =>
        `<button type="button" class="categoria${nombre === categoriaActiva ? ' categoria--activa' : ''}" data-categoria="${escaparHtml(nombre)}">${escaparHtml(nombre)}</button>`
    )
    .join('');
}

function productosVisibles() {
  const termino = sinTildes(buscador.value.trim());

  return productos.filter((producto) => {
    if (categoriaActiva !== 'Todas' && producto.categoria !== categoriaActiva) return false;
    if (!termino) return true;
    return sinTildes(`${producto.codigoBarras} ${producto.nombre} ${producto.descripcion || ''}`)
      .includes(termino);
  });
}

function dibujarCatalogo() {
  const lista = productosVisibles();

  if (!lista.length) {
    rejilla.innerHTML = '';
    elemento('texto-vacio').textContent = productos.length
      ? 'Ningun producto coincide con la busqueda.'
      : 'Todavia no hay productos registrados.';
    mensajeVacio.classList.remove('oculto');
    return;
  }

  mensajeVacio.classList.add('oculto');

  const visibles = lista.slice(0, TOPE_REJILLA);
  rejilla.innerHTML = visibles.map(tarjetaProducto).join('');
  rejilla.querySelectorAll('.miniatura').forEach(cargarCuandoSeVea);

  const tope = elemento('tope-rejilla');
  const ocultos = lista.length - visibles.length;
  tope.classList.toggle('oculto', ocultos <= 0);
  if (ocultos > 0) {
    tope.textContent =
      `Mostrando ${visibles.length} de ${lista.length} productos. ` +
      'Escanee el codigo o afine la busqueda para encontrar el resto.';
  }
}

function tarjetaProducto(producto) {
  const agotado = estaAgotado(producto);
  const enCarrito = carrito.get(producto.codigoBarras)?.cantidad || 0;

  return `
    <button type="button" class="producto${agotado ? ' producto--agotado' : ''}"
            data-codigo="${escaparHtml(producto.codigoBarras)}">
      ${enCarrito ? `<span class="producto__contador">${enCarrito}</span>` : ''}
      <img class="miniatura producto__foto" data-codigo="${escaparHtml(producto.codigoBarras)}" alt="">
      <span class="producto__nombre">${escaparHtml(producto.nombre)}</span>
      <span class="producto__codigo">${escaparHtml(producto.codigoBarras)}</span>
      <span class="producto__precio">
        ${formatearDinero(producto.precioVenta)}
        <small>por ${escaparHtml(pluralizarUnidad(1, producto.unidad))}</small>
      </span>
      <span class="producto__existencia">
        ${agotado
          ? 'Agotado'
          : `${producto.existencia} ${escaparHtml(pluralizarUnidad(producto.existencia, producto.unidad))} en existencia`}
      </span>
    </button>`;
}

// ------------------------------------------------------------------ carrito

function agregar(producto, cantidad = 1) {
  if (!producto) return;

  const linea = carrito.get(producto.codigoBarras);
  const enCarrito = linea?.cantidad || 0;
  const disponible = Number(producto.existencia) || 0;

  // Se avisa, pero no se bloquea: si el producto esta fisicamente en el
  // mostrador, la caja tiene que poder cobrarlo aunque el sistema este atrasado.
  if (enCarrito + cantidad > disponible) {
    advertencia(`"${producto.nombre}" tiene ${disponible} en existencia segun el sistema.`);
  }

  if (linea) {
    linea.cantidad += cantidad;
  } else {
    carrito.set(producto.codigoBarras, {
      codigoBarras: producto.codigoBarras,
      nombre: producto.nombre,
      precio: Number(producto.precioVenta) || 0,
      impuesto: Number(producto.impuesto) || 0,
      unidad: producto.unidad || 'Unidad',
      cantidad,
    });
  }

  dibujarTicket();
  dibujarCatalogo();
}

function cambiarCantidad(codigo, delta) {
  const linea = carrito.get(codigo);
  if (!linea) return;

  linea.cantidad += delta;
  if (linea.cantidad <= 0) carrito.delete(codigo);

  dibujarTicket();
  dibujarCatalogo();
}

/** Cantidad tecleada. Cero o vacio equivale a sacar la linea del cobro. */
function fijarCantidad(codigo, valor) {
  const linea = carrito.get(codigo);
  if (!linea) return;

  const cantidad = Math.floor(Number(valor));
  if (!Number.isFinite(cantidad) || cantidad <= 0) carrito.delete(codigo);
  else linea.cantidad = cantidad;

  dibujarTicket();
  dibujarCatalogo();
}

function quitar(codigo) {
  carrito.delete(codigo);
  dibujarTicket();
  dibujarCatalogo();
}

function vaciar() {
  carrito.clear();
  campoRecibido.value = '';
  dibujarTicket();
  dibujarCatalogo();
}

/** Si el inventario cambia mientras se cobra, refrescamos nombre y precio. */
function sincronizarCarritoConInventario() {
  let cambio = false;

  for (const [codigo, linea] of carrito) {
    const producto = productos.find((p) => p.codigoBarras === codigo);
    if (!producto) continue;
    if (linea.precio !== Number(producto.precioVenta) || linea.nombre !== producto.nombre) {
      linea.precio = Number(producto.precioVenta) || 0;
      linea.nombre = producto.nombre;
      cambio = true;
    }
  }

  if (cambio) dibujarTicket();
}

function articulosDelCarrito() {
  return [...carrito.values()];
}

// ------------------------------------------------------------------- ticket

function dibujarTicket() {
  const articulos = articulosDelCarrito();
  const hay = articulos.length > 0;

  elemento('sin-lineas').classList.toggle('oculto', hay);
  lineas.innerHTML = articulos.map(filaLinea).join('');

  actualizarTotales();
}

function actualizarTotales() {
  const articulos = articulosDelCarrito();
  const hay = articulos.length > 0;
  const totales = calcularTotales(articulos);

  elemento('total-subtotal').textContent = hay ? formatearDinero(totales.subtotal) : '—';
  elemento('total-isv').textContent = hay ? formatearDinero(totales.impuesto) : '—';
  elemento('total-general').textContent = hay ? formatearDinero(totales.total) : '—';

  actualizarCambio();
}

function filaLinea(linea) {
  const total = linea.precio * linea.cantidad;

  return `
    <div class="linea" data-codigo="${escaparHtml(linea.codigoBarras)}">
      <div class="linea__datos">
        <span class="linea__nombre">${escaparHtml(linea.nombre)}</span>
        <span class="linea__meta">
          <span class="linea__codigo">${escaparHtml(linea.codigoBarras)}</span>
          <span>${formatearDinero(linea.precio)} por ${escaparHtml(pluralizarUnidad(1, linea.unidad))}</span>
        </span>
      </div>
      <div class="linea__cantidad">
        <button type="button" data-accion="menos" aria-label="Quitar uno">−</button>
        <input
          class="linea__numero"
          type="number"
          min="1"
          step="1"
          inputmode="numeric"
          value="${linea.cantidad}"
          aria-label="Cantidad de ${escaparHtml(linea.nombre)}">
        <button type="button" data-accion="mas" aria-label="Agregar uno">+</button>
      </div>
      <span class="linea__total">${formatearDinero(total)}</span>
      <button type="button" class="linea__quitar" data-accion="quitar" aria-label="Quitar del cobro">×</button>
    </div>`;
}

function totalActual() {
  return calcularTotales(articulosDelCarrito()).total;
}

function actualizarCambio() {
  const total = totalActual();
  const recibido = Number(campoRecibido.value);
  const cajaCambio = elemento('caja-cambio');
  const botonCobrar = elemento('cobrar');

  const valido =
    Boolean(cajaAbierta) &&
    carrito.size > 0 &&
    Number.isFinite(recibido) &&
    recibido >= total &&
    total > 0;

  if (!carrito.size || !campoRecibido.value) {
    elemento('total-cambio').textContent = '—';
    cajaCambio.classList.remove('pago__cambio--falta', 'pago__cambio--listo');
  } else if (recibido < total) {
    elemento('total-cambio').textContent = `Faltan ${formatearDinero(total - recibido)}`;
    cajaCambio.classList.add('pago__cambio--falta');
    cajaCambio.classList.remove('pago__cambio--listo');
  } else {
    elemento('total-cambio').textContent = formatearDinero(recibido - total);
    cajaCambio.classList.add('pago__cambio--listo');
    cajaCambio.classList.remove('pago__cambio--falta');
  }

  botonCobrar.disabled = !valido || cobrando;
}

// -------------------------------------------------------------------- pago

function dibujarPagoRapido() {
  const botones = DENOMINACIONES.map(
    (valor) => `<button type="button" class="pago__billete" data-monto="${valor}">${valor}</button>`
  ).join('');

  elemento('pago-rapido').innerHTML =
    `<button type="button" class="pago__billete pago__billete--exacto" data-monto="exacto">Exacto</button>${botones}`;
}

function prepararEventos() {
  buscador.addEventListener('input', dibujarCatalogo);
  prepararAgregarRapido();
  prepararModalVenta();

  elemento('categorias').addEventListener('click', (evento) => {
    const boton = evento.target.closest('[data-categoria]');
    if (!boton) return;
    categoriaActiva = boton.dataset.categoria;
    dibujarCategorias();
    dibujarCatalogo();
  });

  rejilla.addEventListener('click', (evento) => {
    const tarjeta = evento.target.closest('[data-codigo]');
    if (!tarjeta) return;
    agregar(productos.find((p) => p.codigoBarras === tarjeta.dataset.codigo));
  });

  lineas.addEventListener('click', (evento) => {
    const boton = evento.target.closest('button[data-accion]');
    if (!boton) return;

    const codigo = boton.closest('.linea').dataset.codigo;
    if (boton.dataset.accion === 'mas') cambiarCantidad(codigo, 1);
    if (boton.dataset.accion === 'menos') cambiarCantidad(codigo, -1);
    if (boton.dataset.accion === 'quitar') quitar(codigo);
  });

  // Mientras se teclea solo se refrescan los totales: redibujar la lista
  // completa haria perder el foco del campo a media escritura.
  lineas.addEventListener('input', (evento) => {
    const campo = evento.target.closest('.linea__numero');
    if (!campo) return;

    const fila = campo.closest('.linea');
    const linea = carrito.get(fila.dataset.codigo);
    const cantidad = Math.floor(Number(campo.value));
    if (!linea || !Number.isFinite(cantidad) || cantidad <= 0) return;

    linea.cantidad = cantidad;
    fila.querySelector('.linea__total').textContent = formatearDinero(linea.precio * cantidad);
    actualizarTotales();
  });

  // Al salir del campo (o con Enter) se normaliza y se redibuja todo.
  lineas.addEventListener('change', (evento) => {
    const campo = evento.target.closest('.linea__numero');
    if (!campo) return;
    fijarCantidad(campo.closest('.linea').dataset.codigo, campo.value);
  });

  elemento('vaciar').addEventListener('click', async () => {
    if (!carrito.size) return;
    if (await confirmar('Vaciar el cobro', 'Se quitaran todos los articulos.', 'Vaciar')) vaciar();
  });

  campoRecibido.addEventListener('input', actualizarCambio);

  // Enter en el campo de efectivo cobra: la caja se maneja sin soltar el teclado.
  campoRecibido.addEventListener('keydown', (evento) => {
    if (evento.key === 'Enter' && !elemento('cobrar').disabled) cobrar();
  });

  elemento('pago-rapido').addEventListener('click', (evento) => {
    const boton = evento.target.closest('[data-monto]');
    if (!boton || !carrito.size) return;

    if (boton.dataset.monto === 'exacto') {
      campoRecibido.value = totalActual().toFixed(2);
    } else {
      // Los billetes se acumulan: dos toques a 100 son 200 en la mano.
      const actual = Number(campoRecibido.value) || 0;
      campoRecibido.value = (actual + Number(boton.dataset.monto)).toFixed(2);
    }
    actualizarCambio();
  });

  elemento('cobrar').addEventListener('click', cobrar);
}

// ------------------------------------------------------- venta ya cobrada

function prepararModalVenta() {
  const modal = elemento('modal-venta');

  const cerrar = () => {
    modal.classList.add('oculto');
    ventaEnPantalla = null;
    campoRecibido.focus();
  };

  elemento('venta-listo').addEventListener('click', cerrar);

  // Tocar fuera del recuadro tambien cierra.
  modal.addEventListener('click', (evento) => {
    if (evento.target === modal) cerrar();
  });

  document.addEventListener('keydown', (evento) => {
    if (evento.key === 'Escape' && !modal.classList.contains('oculto')) cerrar();
  });

  elemento('venta-reimprimir').addEventListener('click', async () => {
    if (!ventaEnPantalla) return;
    try {
      // Sin abrir el cajon: ya se abrio al cobrar y no hay dinero que entre.
      await imprimirTicket(ventaEnPantalla, { abrirCajonAlFinal: false });
    } catch (fallo) {
      console.error('Error reimprimiendo:', fallo);
      avisarError(fallo.message || 'No se pudo reimprimir el ticket.');
    }
  });

  elemento('venta-editar').addEventListener('click', alEditarFactura);
}

function mostrarVentaHecha(venta) {
  ventaEnPantalla = venta;

  elemento('venta-numero').textContent = venta.numero;
  elemento('venta-cambio').textContent = formatearDinero(venta.cambio);
  elemento('venta-recibido').textContent = formatearDinero(venta.recibido);
  elemento('venta-total').textContent = formatearDinero(venta.total);

  elemento('venta-detalle').innerHTML = venta.articulos
    .map(
      (a) => `
      <div class="venta-hecha__linea">
        <span>${a.cantidad} x ${escaparHtml(a.nombre)}</span>
        <span>${formatearDinero(a.precio * a.cantidad)}</span>
      </div>`
    )
    .join('');

  elemento('modal-venta').classList.remove('oculto');
  elemento('venta-listo').focus();
}

/**
 * Devuelve los productos al cobro para corregir la venta.
 *
 * La venta ya existe en la base: consumio correlativo, descontó existencias y
 * sumo al resumen del dia. Por eso primero se anula —lo que repone el stock y
 * resta del resumen— y recien despues se rearma el carrito. Al cobrar de nuevo
 * se emite un ticket nuevo, y el anulado queda registrado con su rastro.
 */
async function alEditarFactura() {
  if (!ventaEnPantalla) return;

  const seguir = await confirmar(
    `Editar la factura ${ventaEnPantalla.numero}`,
    'Se anula esta factura, vuelven las existencias al inventario y los productos ' +
      'regresan al cobro. El ticket anulado queda registrado. Al cobrar de nuevo se ' +
      'emite un numero distinto.',
    'Anular y editar'
  );
  if (!seguir) return;

  const boton = elemento('venta-editar');
  boton.disabled = true;

  try {
    await anularVenta(ventaEnPantalla.id, sesion);

    // El carrito se rearma con lo que tenia la venta anulada.
    carrito.clear();
    for (const articulo of ventaEnPantalla.articulos) {
      carrito.set(articulo.codigoBarras, { ...articulo });
    }

    campoRecibido.value = String(ventaEnPantalla.recibido ?? '');
    elemento('modal-venta').classList.add('oculto');
    ventaEnPantalla = null;

    dibujarTicket();
    dibujarCatalogo();
    advertencia('Factura anulada. Corrija lo que haga falta y vuelva a cobrar.');
  } catch (fallo) {
    console.error('Error anulando la venta:', fallo);
    avisarError(fallo.message || 'No se pudo anular la factura.');
  } finally {
    boton.disabled = false;
  }
}

/**
 * Buscador del propio panel de cobro: se escribe el codigo de barras o parte
 * del nombre y se agrega sin tener que ir a buscarlo en la rejilla.
 */
function prepararAgregarRapido() {
  const campo = elemento('agregar-buscar');
  const lista = elemento('sugerencias');

  const coincidencias = () => {
    const termino = sinTildes(campo.value.trim());
    if (!termino) return [];
    return productos
      .filter((p) => sinTildes(`${p.codigoBarras} ${p.nombre}`).includes(termino))
      .slice(0, 6);
  };

  const cerrar = () => {
    lista.classList.add('oculto');
    lista.innerHTML = '';
  };

  const pintar = () => {
    const encontrados = coincidencias();

    if (!encontrados.length) {
      lista.innerHTML = campo.value.trim()
        ? '<div class="sugerencia sugerencia--vacia">Sin coincidencias</div>'
        : '';
      lista.classList.toggle('oculto', !campo.value.trim());
      return;
    }

    lista.innerHTML = encontrados
      .map(
        (producto) => `
        <button type="button" class="sugerencia" data-codigo="${escaparHtml(producto.codigoBarras)}">
          <img class="miniatura" data-codigo="${escaparHtml(producto.codigoBarras)}" alt="">
          <span class="sugerencia__datos">
            <span class="sugerencia__nombre">${escaparHtml(producto.nombre)}</span>
            <span class="sugerencia__codigo">${escaparHtml(producto.codigoBarras)}</span>
          </span>
          <span class="sugerencia__precio">${formatearDinero(producto.precioVenta)}</span>
        </button>`
      )
      .join('');

    lista.classList.remove('oculto');
    lista.querySelectorAll('.miniatura').forEach(cargarCuandoSeVea);
  };

  const agregarTexto = () => {
    const texto = campo.value.trim();
    if (!texto) return;

    // El codigo exacto manda: es lo que teclea quien lee el numero del empaque.
    const elegido = productos.find((p) => p.codigoBarras === texto) || coincidencias()[0];

    if (!elegido) {
      advertencia(`No se encontro ningun producto para "${texto}".`);
      return;
    }

    agregar(elegido);
    campo.value = '';
    cerrar();
  };

  campo.addEventListener('input', pintar);
  campo.addEventListener('focus', pintar);

  campo.addEventListener('keydown', (evento) => {
    if (evento.key === 'Enter') {
      evento.preventDefault();
      agregarTexto();
    }
    if (evento.key === 'Escape') {
      campo.value = '';
      cerrar();
    }
  });

  lista.addEventListener('click', (evento) => {
    const boton = evento.target.closest('[data-codigo]');
    if (!boton) return;
    agregar(productos.find((p) => p.codigoBarras === boton.dataset.codigo));
    campo.value = '';
    cerrar();
  });

  document.addEventListener('click', (evento) => {
    if (!evento.target.closest('.ticket__agregar')) cerrar();
  });
}

async function cobrar() {
  if (cobrando || !carrito.size) return;

  if (!cajaAbierta) {
    advertencia('Abra la caja antes de cobrar: sin turno abierto la venta no cuadraria en el arqueo.');
    return;
  }

  cobrando = true;
  const boton = elemento('cobrar');
  boton.disabled = true;
  boton.classList.add('cargando');

  const articulos = articulosDelCarrito();
  const recibido = Number(campoRecibido.value);

  try {
    const venta = await registrarVenta({ articulos, recibido, cajaId: cajaAbierta.id }, sesion);

    // La venta ya quedo firme. Si la impresora falla, el cobro no se pierde.
    try {
      await imprimirTicket(venta);
    } catch (falloImpresion) {
      console.error('Error imprimiendo el ticket:', falloImpresion);
      advertencia(`Venta ${venta.numero} guardada, pero no se pudo imprimir el ticket.`);
    }

    vaciar();
    buscador.value = '';
    dibujarCatalogo();
    mostrarVentaHecha(venta);
  } catch (fallo) {
    console.error('Error registrando la venta:', fallo);
    avisarError(fallo.message || 'No se pudo registrar la venta.');
  } finally {
    cobrando = false;
    boton.classList.remove('cargando');
    actualizarCambio();
  }
}

// ----------------------------------------------------------------- hardware

function prepararHardware() {
  // La lectora agrega directo al cobro: es el flujo normal de la caja.
  alEscanear((codigo) => {
    const producto = productos.find((p) => p.codigoBarras === codigo);

    if (!producto) {
      advertencia(`El codigo ${codigo} no esta registrado en el inventario.`);
      return;
    }

    agregar(producto);
    exito(`${producto.nombre} · ${formatearDinero(producto.precioVenta)}`);
  });

  elemento('simular-lectura').addEventListener('click', () => {
    const codigo = window.prompt('Codigo a simular (como si viniera de la lectora):', '');
    if (codigo) simularLectura(codigo);
  });

  alCambiarImpresora((estado) => {
    const punto = elemento('punto-impresora');
    const texto = elemento('texto-impresora');

    const nombres = {
      serial: 'Impresora: puerto serie',
      usb: 'Impresora: USB',
      navegador: 'Impresora: navegador',
    };

    texto.textContent = nombres[estado.modo] || 'Impresora';
    punto.className = 'hardware__punto';
    punto.classList.add(
      estado.conectada && estado.modo !== 'navegador'
        ? 'hardware__punto--activo'
        : 'hardware__punto--inactivo'
    );

    elemento('abrir-cajon').disabled = !estado.puedeAbrirCajon;
    elemento('conectar-serial').disabled = !estado.soportaSerial;
  });

  reconectar().catch((fallo) => console.warn('Sin reconexion automatica:', fallo));

  elemento('conectar-serial').addEventListener('click', async () => {
    try {
      await conectarSerial();
      exito('Impresora conectada por puerto serie.');
    } catch (fallo) {
      if (fallo.name === 'NotFoundError') return;
      avisarError(fallo.message || 'No se pudo conectar la impresora.');
    }
  });

  // Salida cuando la impresora vive detras del driver de Windows: sin esto,
  // quien conectaba un puerto equivocado quedaba atrapado en modo serie.
  elemento('usar-navegador').addEventListener('click', async () => {
    await desconectar().catch(() => {});
    usarNavegador();
    exito('Ahora se imprime por el driver de Windows (POS-80C).');
  });

  elemento('abrir-cajon').addEventListener('click', async () => {
    try {
      await abrirCajon();
      exito('Pulso enviado al cajon de dinero.');
    } catch (fallo) {
      advertencia(fallo.message);
    }
  });
}
