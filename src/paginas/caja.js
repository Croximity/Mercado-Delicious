import '../firebase/config.js';
import { cerrarSesion } from '../firebase/auth.js';
import {
  abrirCaja,
  cerrarCaja,
  registrarEfectivo,
  escucharCajaAbierta,
  escucharVentasDeCaja,
  escucharEfectivoDeCaja,
  calcularResumen,
  MOTIVOS_INGRESO,
  MOTIVOS_EGRESO,
} from '../firebase/caja.js';
import { imprimirCorte, alCambiarImpresora, reconectar } from '../hardware/impresora.js';
import { protegerPagina } from '../util/guardia.js';
import { vigilarConexion } from '../util/conexion.js';
import { formatearDinero, formatearFechaHora, escaparHtml } from '../util/formato.js';
import { exito, error as avisarError, advertencia, confirmar } from '../util/notificaciones.js';

const elemento = (id) => document.getElementById(id);

let sesion = null;
let cajaActual = null;
let ventas = [];
let efectivo = [];
let resumen = null;

// Las escuchas de ventas y efectivo dependen de la caja abierta: hay que
// soltarlas cuando cambia, o quedan colgadas apuntando a la sesion anterior.
let soltarVentas = null;
let soltarEfectivo = null;

// ------------------------------------------------------------------ arranque

protegerPagina({ requiereSesion: true, destino: '/index.html' }).then((datos) => {
  if (!datos) return;
  sesion = datos;

  elemento('nombre-usuario').textContent = sesion.nombre;
  elemento('rol-usuario').textContent = sesion.rol;
  document.body.dataset.rol = sesion.rol;
  vigilarConexion();

  prepararEventos();
  reconectar().catch(() => {});
  alCambiarImpresora(() => {});

  escucharCajaAbierta(alCambiarCaja, (fallo) => {
    console.error('Error escuchando la caja:', fallo);
    avisarError('No se pudo consultar el estado de la caja.');
    elemento('cargando').textContent = 'No se pudo consultar el estado de la caja.';
  });
});

elemento('boton-salir').addEventListener('click', async () => {
  await cerrarSesion();
  window.location.replace('/index.html');
});

function alCambiarCaja(caja) {
  cajaActual = caja;

  elemento('cargando').classList.add('oculto');
  elemento('vista-cerrada').classList.toggle('oculto', Boolean(caja));
  elemento('vista-abierta').classList.toggle('oculto', !caja);

  // Cortamos las escuchas anteriores antes de abrir las nuevas.
  if (soltarVentas) { soltarVentas(); soltarVentas = null; }
  if (soltarEfectivo) { soltarEfectivo(); soltarEfectivo = null; }

  ventas = [];
  efectivo = [];

  if (!caja) {
    resumen = null;
    return;
  }

  elemento('caja-numero').textContent = caja.numero;
  elemento('caja-meta').textContent =
    `Abierta por ${caja.abiertaPor} · ${formatearFechaHora(caja.abiertaEn) || 'hace un momento'}`;

  const alFallar = (fallo) => {
    console.error('Error escuchando el turno:', fallo);
    avisarError('Se perdio la conexion con el turno en curso.');
  };

  soltarVentas = escucharVentasDeCaja(caja.id, (lista) => {
    ventas = lista;
    dibujarTodo();
  }, alFallar);

  soltarEfectivo = escucharEfectivoDeCaja(caja.id, (lista) => {
    efectivo = lista;
    dibujarTodo();
  }, alFallar);

  dibujarTodo();
}

// -------------------------------------------------------------------- arqueo

function dibujarTodo() {
  if (!cajaActual) return;

  resumen = calcularResumen(cajaActual, ventas, efectivo);

  elemento('dato-fondo').textContent = formatearDinero(resumen.fondoInicial);
  elemento('dato-ventas').textContent = formatearDinero(resumen.ventas);
  elemento('dato-cantidad').textContent = `(${resumen.cantidadVentas})`;
  elemento('dato-ingresos').textContent = formatearDinero(resumen.ingresos);
  elemento('dato-egresos').textContent = formatearDinero(resumen.egresos);
  elemento('dato-esperado').textContent = formatearDinero(resumen.esperado);

  dibujarVentas();
  dibujarEfectivo();
  actualizarDiferencia();
}

function dibujarVentas() {
  const lista = elemento('lista-ventas');
  const ordenadas = [...ventas].sort(
    (a, b) => (b.correlativo || 0) - (a.correlativo || 0)
  );

  elemento('contador-ventas').textContent = ordenadas.length;
  elemento('sin-ventas').classList.toggle('oculto', ordenadas.length > 0);

  lista.innerHTML = ordenadas
    .map(
      (venta) => `
      <div class="renglon">
        <div class="renglon__datos">
          <span class="renglon__titulo">${escaparHtml(venta.numero)}</span>
          <span class="renglon__meta">
            ${formatearFechaHora(venta.fecha) || 'hace un momento'} ·
            ${venta.articulos?.length || 0} articulos · ${escaparHtml(venta.cajero || '')}
          </span>
        </div>
        <span class="renglon__monto">${formatearDinero(venta.total)}</span>
      </div>`
    )
    .join('');
}

function dibujarEfectivo() {
  const lista = elemento('lista-efectivo');

  elemento('contador-efectivo').textContent = efectivo.length;
  elemento('sin-efectivo').classList.toggle('oculto', efectivo.length > 0);

  lista.innerHTML = efectivo
    .map(
      (movimiento) => `
      <div class="renglon">
        <div class="renglon__datos">
          <span class="renglon__titulo">${escaparHtml(movimiento.motivo)}</span>
          <span class="renglon__meta">
            ${formatearFechaHora(movimiento.fecha) || 'hace un momento'} ·
            ${escaparHtml(movimiento.usuarioNombre || '')}
          </span>
        </div>
        <span class="renglon__monto renglon__monto--${movimiento.tipo}">
          ${movimiento.tipo === 'egreso' ? '−' : '+'} ${formatearDinero(movimiento.monto)}
        </span>
      </div>`
    )
    .join('');
}

// ------------------------------------------------------------------ eventos

function prepararEventos() {
  elemento('forma-apertura').addEventListener('submit', alAbrir);
  elemento('boton-ingreso').addEventListener('click', () => abrirModalEfectivo('ingreso'));
  elemento('boton-egreso').addEventListener('click', () => abrirModalEfectivo('egreso'));
  elemento('forma-efectivo').addEventListener('submit', alRegistrarEfectivo);
  elemento('boton-cerrar').addEventListener('click', abrirModalCierre);
  elemento('forma-cierre').addEventListener('submit', alCerrar);
  elemento('contado').addEventListener('input', actualizarDiferencia);

  // "Otro" pide que se escriba el motivo a mano.
  elemento('motivo').addEventListener('change', (evento) => {
    elemento('campo-detalle').classList.toggle('oculto', evento.target.value !== 'Otro');
  });

  for (const modal of [elemento('modal-efectivo'), elemento('modal-cierre')]) {
    modal.addEventListener('click', (evento) => {
      if (evento.target === modal || evento.target.hasAttribute('data-cerrar')) {
        modal.classList.add('oculto');
      }
    });
  }

  document.addEventListener('keydown', (evento) => {
    if (evento.key !== 'Escape') return;
    elemento('modal-efectivo').classList.add('oculto');
    elemento('modal-cierre').classList.add('oculto');
  });
}

// ----------------------------------------------------------------- apertura

async function alAbrir(evento) {
  evento.preventDefault();

  const campo = elemento('fondo');
  const fondo = Number(campo.value);

  if (!Number.isFinite(fondo) || fondo < 0) {
    avisarError('Escriba el fondo inicial con el que empieza el turno.');
    campo.focus();
    return;
  }

  const boton = elemento('boton-abrir');
  boton.disabled = true;
  boton.classList.add('cargando');

  try {
    const caja = await abrirCaja(fondo, sesion);
    campo.value = '';
    exito(`Caja ${caja.numero} abierta con ${formatearDinero(fondo)}.`);
  } catch (fallo) {
    console.error('Error abriendo la caja:', fallo);
    avisarError(fallo.message || 'No se pudo abrir la caja.');
  } finally {
    boton.disabled = false;
    boton.classList.remove('cargando');
  }
}

// ------------------------------------------------------- ingresos y egresos

let tipoMovimiento = 'ingreso';

function abrirModalEfectivo(tipo) {
  tipoMovimiento = tipo;

  const motivos = tipo === 'ingreso' ? MOTIVOS_INGRESO : MOTIVOS_EGRESO;
  elemento('motivo').innerHTML = motivos
    .map((m) => `<option value="${escaparHtml(m)}">${escaparHtml(m)}</option>`)
    .join('');

  elemento('titulo-efectivo').textContent =
    tipo === 'ingreso' ? 'Registrar ingreso de efectivo' : 'Registrar egreso de efectivo';
  elemento('boton-guardar-efectivo').className =
    tipo === 'ingreso' ? 'boton' : 'boton boton--naranja';

  elemento('forma-efectivo').reset();
  elemento('campo-detalle').classList.add('oculto');
  elemento('modal-efectivo').classList.remove('oculto');
  elemento('monto').focus();
}

async function alRegistrarEfectivo(evento) {
  evento.preventDefault();

  const monto = Number(elemento('monto').value);
  const seleccion = elemento('motivo').value;
  const detalle = elemento('detalle').value.trim();
  const motivo = seleccion === 'Otro' && detalle ? detalle : seleccion;

  if (!Number.isFinite(monto) || monto <= 0) {
    avisarError('El monto debe ser mayor que cero.');
    return;
  }

  // Sacar mas efectivo del que hay en la gaveta descuadra el arqueo.
  if (tipoMovimiento === 'egreso' && monto > resumen.esperado) {
    const seguir = await confirmar(
      'El egreso supera el efectivo en caja',
      `Segun el sistema hay ${formatearDinero(resumen.esperado)} y esta sacando ` +
        `${formatearDinero(monto)}. El arqueo va a quedar en negativo.`,
      'Registrar igual'
    );
    if (!seguir) return;
  }

  const boton = elemento('boton-guardar-efectivo');
  boton.disabled = true;

  try {
    await registrarEfectivo(
      { cajaId: cajaActual.id, tipo: tipoMovimiento, monto, motivo },
      sesion
    );
    elemento('modal-efectivo').classList.add('oculto');
    exito(
      `${tipoMovimiento === 'ingreso' ? 'Ingreso' : 'Egreso'} de ${formatearDinero(monto)} registrado.`
    );
  } catch (fallo) {
    console.error('Error registrando el movimiento:', fallo);
    avisarError(fallo.message || 'No se pudo registrar el movimiento.');
  } finally {
    boton.disabled = false;
  }
}

// -------------------------------------------------------------------- cierre

function abrirModalCierre() {
  if (!resumen) return;

  elemento('cierre-esperado').textContent = formatearDinero(resumen.esperado);
  elemento('forma-cierre').reset();
  elemento('imprimir-corte').checked = true;
  actualizarDiferencia();

  elemento('modal-cierre').classList.remove('oculto');
  elemento('contado').focus();
}

/** Pinta la diferencia mientras el cajero teclea lo que conto. */
function actualizarDiferencia() {
  if (!resumen) return;

  const campo = elemento('contado');
  const caja = elemento('cierre-caja-diferencia');
  const salida = elemento('cierre-diferencia');

  if (!campo.value) {
    salida.textContent = '—';
    caja.className = 'cierre__diferencia';
    return;
  }

  const diferencia = Math.round((Number(campo.value) - resumen.esperado) * 100) / 100;

  if (diferencia === 0) {
    salida.textContent = 'Cuadra exacto';
    caja.className = 'cierre__diferencia cierre__diferencia--exacta';
  } else if (diferencia > 0) {
    salida.textContent = `Sobran ${formatearDinero(diferencia)}`;
    caja.className = 'cierre__diferencia cierre__diferencia--sobrante';
  } else {
    salida.textContent = `Faltan ${formatearDinero(Math.abs(diferencia))}`;
    caja.className = 'cierre__diferencia cierre__diferencia--faltante';
  }
}

async function alCerrar(evento) {
  evento.preventDefault();

  const contado = Number(elemento('contado').value);
  if (!Number.isFinite(contado) || contado < 0) {
    avisarError('Escriba el efectivo contado.');
    elemento('contado').focus();
    return;
  }

  const diferencia = Math.round((contado - resumen.esperado) * 100) / 100;

  // Una diferencia no bloquea el cierre, pero no puede pasar inadvertida.
  if (diferencia !== 0) {
    const seguir = await confirmar(
      diferencia > 0 ? 'La caja tiene un sobrante' : 'La caja tiene un faltante',
      `Esperado ${formatearDinero(resumen.esperado)}, contado ${formatearDinero(contado)}. ` +
        `Diferencia de ${formatearDinero(Math.abs(diferencia))}. ` +
        'Quedara registrada en el corte.',
      'Cerrar de todas formas'
    );
    if (!seguir) return;
  }

  const boton = elemento('boton-confirmar-cierre');
  boton.disabled = true;
  boton.classList.add('cargando');

  // Se guardan antes de cerrar: al cerrar, las escuchas se sueltan y el
  // resumen en memoria se vacia.
  const cajaCerrada = { ...cajaActual };
  const resumenFinal = { ...resumen };
  const nota = elemento('nota').value;
  const imprimir = elemento('imprimir-corte').checked;

  try {
    const cierre = await cerrarCaja(
      { cajaId: cajaActual.id, contado, nota, resumen: resumenFinal },
      sesion
    );

    elemento('modal-cierre').classList.add('oculto');

    if (imprimir) {
      try {
        await imprimirCorte(cajaCerrada, resumenFinal, {
          ...cierre,
          nota,
          cajero: sesion.nombre,
        });
      } catch (falloImpresion) {
        console.error('Error imprimiendo el corte:', falloImpresion);
        advertencia('La caja se cerro, pero no se pudo imprimir el corte.');
      }
    }

    const detalle =
      cierre.diferencia === 0
        ? 'cuadro exacto'
        : cierre.diferencia > 0
          ? `sobraron ${formatearDinero(cierre.diferencia)}`
          : `faltaron ${formatearDinero(Math.abs(cierre.diferencia))}`;

    exito(`Caja ${cajaCerrada.numero} cerrada: ${detalle}.`);
  } catch (fallo) {
    console.error('Error cerrando la caja:', fallo);
    avisarError(fallo.message || 'No se pudo cerrar la caja.');
  } finally {
    boton.disabled = false;
    boton.classList.remove('cargando');
  }
}
