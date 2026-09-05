import '../firebase/config.js';
import { cerrarSesion } from '../firebase/auth.js';
import {
  CATEGORIAS,
  UNIDADES,
  crearProducto,
  actualizarProducto,
  eliminarProducto,
  ajustarExistencia,
  escucharProductos,
  obtenerProducto,
  existeProducto,
  normalizarCodigo,
  generarCodigoInterno,
  estaAgotado,
  estaEscaso,
} from '../firebase/productos.js';
import {
  comprimirImagen,
  guardarImagen,
  eliminarImagen,
  obtenerImagen,
  olvidarImagen,
  cargarCuandoSeVea,
} from '../firebase/imagenes.js';
import { alEscanear, simularLectura } from '../hardware/escaner.js';
import {
  BAUDIOS,
  baudiosActuales,
  fijarBaudios,
  imprimirTextoPlano,
  alCambiarImpresora,
  conectarSerial,
  usarNavegador,
  conectarUSB,
  reconectar,
  desconectar,
  imprimirPrueba,
  imprimirEtiqueta,
  abrirCajon,
} from '../hardware/impresora.js';
import { protegerPagina } from '../util/guardia.js';
import { vigilarConexion } from '../util/conexion.js';
import { formatearDinero, escaparHtml, sinTildes } from '../util/formato.js';
import { exito, error as avisarError, advertencia, confirmar } from '../util/notificaciones.js';

const elemento = (id) => document.getElementById(id);

const formulario = elemento('formulario-producto');
const campoCodigo = elemento('codigoBarras');
const envolturaCodigo = elemento('envoltura-codigo');
const cuerpoTabla = elemento('cuerpo-tabla');
const mensajeVacio = elemento('mensaje-vacio');
const buscador = elemento('buscador');
const modal = elemento('modal-producto');

const AVISO_PENDIENTE = 'mercado.inventario.aviso';

// Igual que en cobro: la cache abarata las lecturas, pero pintar miles de
// filas no. Los totales de arriba siguen calculandose sobre el catalogo entero.
const TOPE_TABLA = 100;

let sesion = null;
let productos = [];
let codigoEnEdicion = null;
let fotoActual = null;
let fotoTocada = false;

// ------------------------------------------------------------------ arranque

const sesionLista = protegerPagina({ requiereSesion: true, destino: '/index.html' });

sesionLista.then((datos) => {
  if (!datos) return;
  sesion = datos;

  elemento('nombre-usuario').textContent = sesion.nombre;
  elemento('rol-usuario').textContent = sesion.rol;
  document.body.dataset.rol = sesion.rol;
  vigilarConexion();

  mostrarAvisoPendiente();
  llenarSelectores();
  prepararFormulario();
  prepararHardware();
  suscribirInventario();

  // El cajero consulta y ajusta existencias, pero no da de alta ni edita.
  // Se lo decimos de frente en vez de dejarle controles apagados sin explicacion.
  if (!sesion.esAdministrador) {
    elemento('nota-rol').classList.remove('oculto');
  }
});

/** Muestra el aviso que quedo guardado antes de la recarga posterior a guardar. */
function mostrarAvisoPendiente() {
  const mensaje = sessionStorage.getItem(AVISO_PENDIENTE);
  if (!mensaje) return;
  sessionStorage.removeItem(AVISO_PENDIENTE);
  exito(mensaje);
}

function llenarSelectores() {
  const categoria = elemento('categoria');
  const unidad = elemento('unidad');

  categoria.innerHTML = CATEGORIAS.map(
    (nombre) => `<option value="${escaparHtml(nombre)}">${escaparHtml(nombre)}</option>`
  ).join('');

  unidad.innerHTML = UNIDADES.map(
    (nombre) => `<option value="${escaparHtml(nombre)}">${escaparHtml(nombre)}</option>`
  ).join('');
}

elemento('boton-salir').addEventListener('click', async () => {
  await cerrarSesion();
  window.location.replace('/index.html');
});

// ------------------------------------------------------------------ listado

function suscribirInventario() {
  escucharProductos(
    (lista) => {
      productos = lista;
      dibujarResumen();
      dibujarTabla();
    },
    (fallo) => {
      console.error('Error escuchando el inventario:', fallo);
      avisarError('No se pudo cargar el inventario. Revise las reglas de Firestore.');
      mensajeVacio.innerHTML = '<span class="vacio__icono">⚠️</span> No se pudo cargar el inventario.';
      mensajeVacio.classList.remove('oculto');
    }
  );
}

function productosFiltrados() {
  const termino = sinTildes(buscador.value.trim());
  if (!termino) return productos;

  return productos.filter((producto) => {
    const texto = sinTildes(
      `${producto.codigoBarras} ${producto.nombre} ${producto.descripcion || ''} ${producto.categoria || ''}`
    );
    return texto.includes(termino);
  });
}

function dibujarResumen() {
  const unidades = productos.reduce((suma, p) => suma + (Number(p.existencia) || 0), 0);
  const bajos = productos.filter((p) => estaAgotado(p) || estaEscaso(p)).length;
  const valor = productos.reduce(
    (suma, p) => suma + (Number(p.precioCompra) || 0) * (Number(p.existencia) || 0),
    0
  );

  elemento('dato-total').textContent = productos.length;
  elemento('dato-unidades').textContent = unidades.toLocaleString('es-HN');
  elemento('dato-bajos').textContent = bajos;
  elemento('dato-valor').textContent = formatearDinero(valor);
}

function dibujarTabla() {
  const lista = productosFiltrados();
  elemento('contador-visible').textContent =
    `${lista.length} ${lista.length === 1 ? 'producto' : 'productos'}`;

  if (!lista.length) {
    cuerpoTabla.innerHTML = '';
    mensajeVacio.innerHTML = productos.length
      ? '<span class="vacio__icono">🔍</span> Ningun producto coincide con la busqueda.'
      : '<span class="vacio__icono">📦</span> Aun no hay productos. Dispare la lectora o llene el formulario.';
    mensajeVacio.classList.remove('oculto');
    return;
  }

  mensajeVacio.classList.add('oculto');

  const visibles = lista.slice(0, TOPE_TABLA);
  cuerpoTabla.innerHTML = visibles.map(filaProducto).join('');
  cuerpoTabla.querySelectorAll('.miniatura').forEach(cargarCuandoSeVea);

  const tope = elemento('tope-tabla');
  const ocultos = lista.length - visibles.length;
  tope.classList.toggle('oculto', ocultos <= 0);
  if (ocultos > 0) {
    tope.textContent =
      `Mostrando ${visibles.length} de ${lista.length} productos. Use el buscador para filtrar.`;
  }
}

function filaProducto(producto) {
  const estado = estaAgotado(producto)
    ? '<span class="marca marca--mal">Agotado</span>'
    : estaEscaso(producto)
      ? '<span class="marca marca--alerta">Quedan pocos</span>'
      : '<span class="marca marca--ok">Disponible</span>';

  const descripcion = producto.descripcion
    ? `<small>${escaparHtml(producto.descripcion)}</small>`
    : '';

  return `
    <tr data-codigo="${escaparHtml(producto.codigoBarras)}">
      <td class="col-foto">
        <img class="miniatura" data-codigo="${escaparHtml(producto.codigoBarras)}" alt="">
      </td>
      <td class="celda-codigo">${escaparHtml(producto.codigoBarras)}</td>
      <td class="celda-nombre">${escaparHtml(producto.nombre)}${descripcion}</td>
      <td class="celda-categoria">${escaparHtml(producto.categoria || '—')}</td>
      <td class="der celda-compra" data-etiqueta="Compra">${formatearDinero(producto.precioCompra)}</td>
      <td class="der celda-venta" data-etiqueta="Venta"><strong>${formatearDinero(producto.precioVenta)}</strong></td>
      <td class="cen celda-existencia" data-etiqueta="Existencia">${Number(producto.existencia) || 0} <small>${escaparHtml(producto.unidad || '')}</small></td>
      <td class="cen celda-estado">${estado}</td>
      <td class="celda-acciones">
        <div class="acciones-fila">
          <button type="button" data-accion="etiqueta" title="Imprimir etiqueta">🏷️</button>
          <button type="button" data-accion="ajustar" title="Entrada / salida de existencia">📦</button>
          <button type="button" data-accion="editar" title="Editar" class="solo-admin">✏️</button>
          <button type="button" data-accion="eliminar" title="Eliminar" class="solo-admin">🗑️</button>
        </div>
      </td>
    </tr>`;
}

buscador.addEventListener('input', dibujarTabla);

cuerpoTabla.addEventListener('click', async (evento) => {
  const boton = evento.target.closest('button[data-accion]');
  if (!boton) return;

  const codigo = boton.closest('tr').dataset.codigo;
  const producto = productos.find((p) => p.codigoBarras === codigo);
  if (!producto) return;

  const acciones = {
    etiqueta: () => imprimirEtiquetaDe(producto),
    ajustar: () => pedirAjuste(producto),
    editar: () => abrirModal(producto),
    eliminar: () => confirmarEliminar(producto),
  };

  await acciones[boton.dataset.accion]?.();
});

function resaltarFila(codigo) {
  const fila = cuerpoTabla.querySelector(`tr[data-codigo="${CSS.escape(codigo)}"]`);
  if (!fila) return false;
  fila.classList.remove('resaltada');
  void fila.offsetWidth; // reinicia la animacion
  fila.classList.add('resaltada');
  fila.scrollIntoView({ block: 'center', behavior: 'smooth' });
  return true;
}

// --------------------------------------------------------------- formulario

function prepararFormulario() {
  formulario.addEventListener('submit', guardar);
  prepararFoto();

  elemento('boton-nuevo').addEventListener('click', () => abrirModal());
  elemento('cerrar-modal').addEventListener('click', cerrarModal);
  elemento('boton-cancelar').addEventListener('click', cerrarModal);

  // Clic en el fondo oscuro y Escape cierran, como cualquier modal.
  modal.addEventListener('click', (evento) => {
    if (evento.target === modal) cerrarModal();
  });

  document.addEventListener('keydown', (evento) => {
    if (evento.key === 'Escape' && !modal.classList.contains('oculto')) cerrarModal();
  });

  elemento('generar-codigo').addEventListener('click', (evento) => {
    evento.preventDefault();
    campoCodigo.value = generarCodigoInterno();
    elemento('nombre').focus();
  });
}

function datosDelFormulario() {
  const datos = Object.fromEntries(new FormData(formulario).entries());
  datos.activo = true;
  return datos;
}

async function guardar(evento) {
  evento.preventDefault();

  const datos = datosDelFormulario();
  datos.codigoBarras = normalizarCodigo(datos.codigoBarras);

  if (!datos.codigoBarras) {
    avisarError('Escanee o escriba un codigo de barras.');
    campoCodigo.focus();
    return;
  }
  if (!datos.nombre.trim()) {
    avisarError('El nombre del producto es obligatorio.');
    elemento('nombre').focus();
    return;
  }
  if (Number(datos.precioVenta) <= 0) {
    advertencia('El precio de venta esta en cero. Verifique antes de vender.');
  }

  const boton = elemento('boton-guardar');
  boton.disabled = true;

  try {
    const codigo = codigoEnEdicion || datos.codigoBarras;

    // En alta comprobamos que el codigo este libre ANTES de tocar la imagen:
    // como la foto se escribe primero, un codigo repetido pisaria la de otro.
    if (!codigoEnEdicion && (await existeProducto(codigo))) {
      throw new Error(`Ya existe un producto con el codigo ${codigo}.`);
    }

    // La foto va antes que el producto a proposito. El listener de productos
    // redibuja la fila en cuanto cambia el documento, y si la imagen se
    // guardara despues, ese redibujo usaria la foto vieja (o ninguna) y ahi
    // se quedaria hasta recargar.
    if (fotoTocada) {
      if (fotoActual) await guardarImagen(codigo, fotoActual);
      else await eliminarImagen(codigo);
    }

    if (codigoEnEdicion) {
      await actualizarProducto(codigoEnEdicion, datos, sesion);
    } else {
      await crearProducto(datos, sesion);
    }

    const mensaje = codigoEnEdicion
      ? `Producto "${datos.nombre}" actualizado.`
      : `Producto "${datos.nombre}" agregado al inventario.`;

    cerrarModal();

    // Recarga pedida para ver los cambios reflejados de una. El aviso viaja
    // en sessionStorage para que sobreviva a la recarga.
    sessionStorage.setItem(AVISO_PENDIENTE, mensaje);
    window.location.reload();
  } catch (fallo) {
    console.error('Error guardando el producto:', fallo);
    avisarError(fallo.message || 'No se pudo guardar el producto.');
  } finally {
    boton.disabled = false;
  }
}

/**
 * Abre el modal. Sin producto es un alta; con producto, una edicion.
 * `codigoSugerido` sirve para el alta a partir de una lectura de la pistola.
 */
function abrirModal(producto = null, codigoSugerido = '') {
  limpiarFormulario();

  if (producto) cargarEnFormulario(producto);
  else if (codigoSugerido) campoCodigo.value = codigoSugerido;

  modal.classList.remove('oculto');
  document.body.classList.add('sin-scroll');

  const primero = producto || codigoSugerido ? elemento('nombre') : campoCodigo;
  primero.focus();
}

function cerrarModal() {
  modal.classList.add('oculto');
  document.body.classList.remove('sin-scroll');
  limpiarFormulario();
}

function cargarEnFormulario(producto) {
  codigoEnEdicion = producto.codigoBarras;

  campoCodigo.value = producto.codigoBarras;
  campoCodigo.readOnly = true; // el codigo es el identificador: no se cambia
  elemento('nombre').value = producto.nombre || '';
  elemento('descripcion').value = producto.descripcion || '';
  elemento('categoria').value = producto.categoria || 'Otros';
  elemento('unidad').value = producto.unidad || 'Unidad';
  elemento('precioCompra').value = producto.precioCompra ?? 0;
  elemento('precioVenta').value = producto.precioVenta ?? 0;
  elemento('existencia').value = producto.existencia ?? 0;
  elemento('impuesto').value = producto.impuesto ?? 15;

  fotoTocada = false;
  obtenerImagen(producto.codigoBarras).then(mostrarFoto);

  elemento('titulo-formulario').textContent = 'Editar producto';
  elemento('sub-formulario').textContent = producto.nombre;
  elemento('boton-guardar').textContent = 'Guardar cambios';
}

function limpiarFormulario() {
  formulario.reset();
  codigoEnEdicion = null;
  campoCodigo.readOnly = false;
  elemento('titulo-formulario').textContent = 'Agregar producto';
  elemento('sub-formulario').textContent = 'Dispare la lectora para llenar el codigo';
  elemento('boton-guardar').textContent = 'Guardar producto';
  elemento('impuesto').value = 15;
  mostrarFoto(null);
  fotoTocada = false;
}

async function confirmarEliminar(producto) {
  const aceptado = await confirmar(
    'Eliminar producto',
    `Se eliminara "${producto.nombre}" (codigo ${producto.codigoBarras}) del inventario. Esta accion no se puede deshacer.`,
    'Eliminar'
  );
  if (!aceptado) return;

  try {
    await eliminarProducto(producto.codigoBarras);
    await eliminarImagen(producto.codigoBarras).catch(() => {});
    olvidarImagen(producto.codigoBarras);
    if (codigoEnEdicion === producto.codigoBarras) limpiarFormulario();
    exito('Producto eliminado.');
  } catch (fallo) {
    console.error('Error eliminando el producto:', fallo);
    avisarError('No se pudo eliminar el producto.');
  }
}

async function pedirAjuste(producto) {
  const entrada = window.prompt(
    `Ajuste de existencia para "${producto.nombre}"\n` +
      `Existencia actual: ${producto.existencia}\n\n` +
      'Escriba la cantidad. Use numero positivo para entrada y negativo para salida:',
    '1'
  );
  if (entrada === null) return;

  const cantidad = Number(entrada.replace(',', '.'));
  if (!Number.isFinite(cantidad) || cantidad === 0) {
    avisarError('Cantidad invalida.');
    return;
  }

  try {
    await ajustarExistencia(producto.codigoBarras, cantidad, sesion);
    exito(
      `${cantidad > 0 ? 'Entrada' : 'Salida'} de ${Math.abs(cantidad)} registrada en "${producto.nombre}".`
    );
  } catch (fallo) {
    console.error('Error ajustando la existencia:', fallo);
    avisarError('No se pudo ajustar la existencia.');
  }
}

// ----------------------------------------------------------------- hardware

function prepararHardware() {
  // --- Lectora de codigo de barras -------------------------------------
  alEscanear(async (codigo) => {
    // Con el modal abierto la lectura llena el campo de codigo y nada mas.
    if (!modal.classList.contains('oculto')) {
      if (!campoCodigo.readOnly) {
        campoCodigo.value = codigo;
        destellarCodigo();
      }
      return;
    }

    const existente =
      productos.find((p) => p.codigoBarras === codigo) || (await obtenerProducto(codigo));

    // Producto conocido: se muestra en la tabla. No abrimos el editor solo,
    // porque lo normal al disparar sobre el inventario es consultar un precio.
    if (existente) {
      buscador.value = codigo;
      dibujarTabla();
      resaltarFila(codigo);
      exito(
        `${existente.nombre} · ${formatearDinero(existente.precioVenta)} · ${existente.existencia} en existencia`
      );
      return;
    }

    if (!sesion.esAdministrador) {
      advertencia(`El codigo ${codigo} no esta registrado. Avise al administrador.`);
      return;
    }

    // Codigo desconocido: es el momento exacto de darlo de alta.
    abrirModal(null, codigo);
    destellarCodigo();
    advertencia(`Codigo ${codigo} sin registrar. Complete los datos para agregarlo.`);
  });

  elemento('simular-lectura').addEventListener('click', () => {
    const codigo = window.prompt('Codigo a simular (como si viniera de la lectora):', '7501234567890');
    if (codigo) simularLectura(codigo);
  });

  // --- Impresora y cajon ------------------------------------------------
  alCambiarImpresora(pintarEstadoImpresora);
  reconectar().catch((fallo) => console.warn('Sin reconexion automatica de impresora:', fallo));

  elemento('conectar-serial').addEventListener('click', async () => {
    try {
      await conectarSerial();
      exito('Impresora conectada por puerto serie.');
    } catch (fallo) {
      if (fallo.name === 'NotFoundError') return; // el usuario cerro el dialogo
      console.error('Error conectando por serie:', fallo);
      avisarError(fallo.message || 'No se pudo conectar la impresora.');
    }
  });

  elemento('conectar-usb').addEventListener('click', async () => {
    try {
      await conectarUSB();
      exito('Impresora conectada por USB.');
    } catch (fallo) {
      if (fallo.name === 'NotFoundError') return;
      console.error('Error conectando por USB:', fallo);
      avisarError(fallo.message || 'No se pudo conectar la impresora por USB.');
    }
  });

  // Selector de velocidad: cambiarlo obliga a reconectar para que tome efecto.
  const selector = elemento('baudios');
  selector.innerHTML = BAUDIOS.map(
    (v) => `<option value="${v}">${v} baudios</option>`
  ).join('');
  selector.value = String(baudiosActuales());

  selector.addEventListener('change', () => {
    fijarBaudios(selector.value);
    advertencia(`Velocidad fijada en ${selector.value}. Vuelva a conectar la impresora para aplicarla.`);
  });

  elemento('probar-directo').addEventListener('click', async () => {
    try {
      await imprimirTextoPlano();
      advertencia(
        'Bytes enviados. Si NO salio papel, el puerto o la velocidad estan mal. ' +
          'Si salio texto (aunque sea raro), el enlace funciona.'
      );
    } catch (fallo) {
      console.error('Error en la prueba directa:', fallo);
      avisarError(fallo.message || 'No se pudo enviar la prueba.');
    }
  });

  elemento('probar-impresion').addEventListener('click', async () => {
    try {
      await imprimirPrueba();
      advertencia('Ticket enviado al puerto. Revise si salio papel: enviar no garantiza imprimir.');
    } catch (fallo) {
      console.error('Error imprimiendo la prueba:', fallo);
      avisarError(fallo.message || 'No se pudo imprimir.');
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

function destellarCodigo() {
  envolturaCodigo.classList.add('campo-codigo--leido');
  setTimeout(() => envolturaCodigo.classList.remove('campo-codigo--leido'), 600);
}

function pintarEstadoImpresora(estado) {
  const punto = elemento('punto-impresora');
  const texto = elemento('texto-impresora');

  const nombres = {
    serial: 'Impresora: puerto serie',
    usb: 'Impresora: USB',
    navegador: 'Impresora: navegador',
  };

  texto.textContent = nombres[estado.modo] || 'Impresora';
  punto.className = 'hardware__punto';

  if (estado.modo === 'navegador') {
    punto.classList.add('hardware__punto--inactivo');
    texto.title = 'Modo respaldo: imprime por el dialogo del navegador y no puede abrir el cajon.';
  } else if (estado.conectada) {
    punto.classList.add('hardware__punto--activo');
    texto.title = estado.descripcion;
  } else {
    punto.classList.add('hardware__punto--inactivo');
  }

  elemento('abrir-cajon').disabled = !estado.puedeAbrirCajon;
  elemento('conectar-serial').disabled = !estado.soportaSerial;
  elemento('conectar-usb').disabled = !estado.soportaUSB;
}

async function imprimirEtiquetaDe(producto) {
  try {
    await imprimirEtiqueta(producto);
    exito(`Etiqueta de "${producto.nombre}" enviada a la impresora.`);
  } catch (fallo) {
    console.error('Error imprimiendo la etiqueta:', fallo);
    avisarError(fallo.message || 'No se pudo imprimir la etiqueta.');
  }
}

// -------------------------------------------------------------------- foto

function prepararFoto() {
  const archivo = elemento('foto-archivo');
  const camara = elemento('foto-camara');

  elemento('foto-elegir').addEventListener('click', () => archivo.click());
  elemento('foto-tomar').addEventListener('click', () => camara.click());
  elemento('foto-quitar').addEventListener('click', () => {
    fotoActual = null;
    fotoTocada = true;
    mostrarFoto(null);
  });

  // Los dos inputs (galeria y camara) hacen exactamente lo mismo al volver.
  for (const entrada of [archivo, camara]) {
    entrada.addEventListener('change', () => procesarArchivo(entrada));
  }

  mostrarBotonCamara();
}

async function procesarArchivo(entrada) {
  const seleccionado = entrada.files?.[0];
  if (!seleccionado) return;

  try {
    const antes = Math.round(seleccionado.size / 1024);
    fotoActual = await comprimirImagen(seleccionado);
    fotoTocada = true;
    mostrarFoto(fotoActual);

    const despues = Math.round((fotoActual.length * 3) / 4 / 1024);
    elemento('foto-detalle').textContent = `${antes} KB reducidos a ${despues} KB.`;
  } catch (fallo) {
    console.error('Error procesando la imagen:', fallo);
    avisarError(fallo.message || 'No se pudo procesar la imagen.');
  } finally {
    // Permite volver a elegir el mismo archivo si hizo falta corregir algo.
    entrada.value = '';
  }
}

/**
 * "Tomar foto" solo aparece si el equipo tiene camara. enumerateDevices()
 * informa los tipos de dispositivo sin pedir permiso (las etiquetas vienen
 * vacias, pero el kind es suficiente para saber si hay una).
 */
async function mostrarBotonCamara() {
  if (!navigator.mediaDevices?.enumerateDevices) return;

  try {
    const dispositivos = await navigator.mediaDevices.enumerateDevices();
    if (dispositivos.some((d) => d.kind === 'videoinput')) {
      elemento('foto-tomar').classList.remove('oculto');
    }
  } catch (fallo) {
    console.warn('No se pudo consultar la camara:', fallo);
  }
}

function mostrarFoto(datos) {
  const previa = elemento('foto-previa');
  const vacia = elemento('foto-vacia');

  fotoActual = datos || null;

  if (datos) {
    previa.src = datos;
    previa.classList.add('con-foto');
    vacia.classList.add('oculto');
  } else {
    previa.removeAttribute('src');
    previa.classList.remove('con-foto');
    vacia.classList.remove('oculto');
    elemento('foto-detalle').textContent = 'Se reduce a 320 px antes de guardarse.';
  }
}
