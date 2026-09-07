import '../firebase/config.js';
import { cerrarSesion } from '../firebase/auth.js';
import { rangoDe } from '../firebase/reportes.js';
import {
  resumenesEntre,
  totales,
  serieDiaria,
  productos,
  cajeros,
} from '../firebase/resumenes.js';
import { protegerPagina } from '../util/guardia.js';
import { vigilarConexion } from '../util/conexion.js';
import { formatearDinero, escaparHtml } from '../util/formato.js';
import { error as avisarError, exito } from '../util/notificaciones.js';

const elemento = (id) => document.getElementById(id);

let sesion = null;
let periodo = 'dia';
let desplazamiento = 0;
let cargando = false;
let ultimoReporte = null;

const fechaCorta = new Intl.DateTimeFormat('es-HN', { day: '2-digit', month: 'short' });
const fechaLarga = new Intl.DateTimeFormat('es-HN', { dateStyle: 'long' });
const diaSemana = new Intl.DateTimeFormat('es-HN', { weekday: 'short' });

// ------------------------------------------------------------------ arranque

protegerPagina({ requiereSesion: true, destino: '/index.html' }).then((datos) => {
  if (!datos) return;
  sesion = datos;

  // Modulo exclusivo del administrador: al cajero se le devuelve a su caja.
  if (!sesion.esAdministrador) {
    window.location.replace('/cobro.html');
    return;
  }

  elemento('nombre-usuario').textContent = sesion.nombre;
  elemento('rol-usuario').textContent = sesion.rol;
  document.body.dataset.rol = sesion.rol;
  vigilarConexion();

  prepararEventos();
  cargar();
});

elemento('boton-salir').addEventListener('click', async () => {
  await cerrarSesion();
  window.location.replace('/index.html');
});

function prepararEventos() {
  for (const boton of document.querySelectorAll('[data-periodo]')) {
    boton.addEventListener('click', () => {
      periodo = boton.dataset.periodo;
      desplazamiento = 0;
      document.querySelectorAll('[data-periodo]').forEach((b) =>
        b.classList.toggle('periodo--activo', b === boton)
      );
      cargar();
    });
  }

  elemento('anterior').addEventListener('click', () => { desplazamiento -= 1; cargar(); });
  elemento('siguiente').addEventListener('click', () => { desplazamiento += 1; cargar(); });
  elemento('hoy').addEventListener('click', () => { desplazamiento = 0; cargar(); });
  elemento('imprimir').addEventListener('click', () => window.print());
  elemento('descargar').addEventListener('click', descargarPdf);
}

// -------------------------------------------------------------------- carga

async function cargar() {
  if (cargando) return;
  cargando = true;

  const rango = rangoDe(periodo, new Date(), desplazamiento);
  pintarEncabezado(rango);

  elemento('cargando').classList.remove('oculto');
  elemento('contenido').classList.add('oculto');

  try {
    const resumenes = await resumenesEntre(rango.desde, rango.hasta);
    pintarReporte(resumenes, rango);
  } catch (fallo) {
    console.error('Error consultando ventas:', fallo);
    avisarError('No se pudieron consultar las ventas del periodo.');
    elemento('cargando').textContent = 'No se pudieron consultar las ventas.';
    return;
  } finally {
    cargando = false;
  }

  elemento('cargando').classList.add('oculto');
  elemento('contenido').classList.remove('oculto');
}

function pintarEncabezado({ desde, hasta }) {
  const ultimo = new Date(hasta);
  ultimo.setDate(ultimo.getDate() - 1);

  const titulos = {
    dia: desplazamiento === 0 ? 'Ventas de hoy' : 'Ventas del dia',
    semana: 'Ventas de la semana',
    mes: 'Ventas del mes',
  };

  elemento('titulo-periodo').textContent = titulos[periodo];
  elemento('rango-periodo').textContent =
    periodo === 'dia'
      ? fechaLarga.format(desde)
      : `${fechaLarga.format(desde)} — ${fechaLarga.format(ultimo)}`;
  elemento('generado').textContent = `Generado ${new Date().toLocaleString('es-HN')}`;
}

// ------------------------------------------------------------------ pintado

function pintarReporte(resumenes, rango) {
  const suma = totales(resumenes);

  // El PDF se arma con exactamente lo que quedo en pantalla.
  ultimoReporte = {
    totales: suma,
    dias: serieDiaria(resumenes, rango),
    productos: productos(resumenes),
    cajeros: cajeros(resumenes),
  };

  elemento('dato-total').textContent = formatearDinero(suma.total);
  elemento('dato-tickets').textContent = suma.tickets;
  elemento('dato-promedio').textContent = formatearDinero(suma.promedio);
  elemento('dato-articulos').textContent = suma.articulos;
  elemento('dato-isv').textContent = formatearDinero(suma.impuesto);

  const hayVentas = suma.tickets > 0;
  elemento('sin-ventas').classList.toggle('oculto', hayVentas);

  // Un solo dia no tiene evolucion que mostrar.
  elemento('bloque-dias').classList.toggle('oculto', periodo === 'dia' || !hayVentas);
  if (periodo !== 'dia') pintarGrafico(serieDiaria(resumenes, rango));

  pintarProductos(productos(resumenes));
  pintarCajeros(cajeros(resumenes));
}

/*
 * Barras horizontales con la cifra al lado: el grafico ES la tabla.
 *
 * Con eso una sola pieza cumple tres cosas a la vez: se compara de un vistazo
 * por la longitud, se lee el valor exacto sin pasar el mouse (que en papel no
 * existe), y sale bien en blanco y negro, porque el dato lo lleva el largo de
 * la barra y no su color. Horizontal y no vertical porque un mes son 31
 * etiquetas: en vertical habria que rotarlas.
 */
function pintarGrafico(dias) {
  const maximo = Math.max(...dias.map((d) => d.total), 0);

  elemento('grafico-dias').innerHTML = dias
    .map((dia) => {
      const proporcion = maximo > 0 ? (dia.total / maximo) * 100 : 0;
      const vacio = dia.total === 0;

      return `
        <div class="fila-dia${vacio ? ' fila-dia--vacia' : ''}">
          <span class="fila-dia__fecha">
            <span class="fila-dia__semana">${escaparHtml(diaSemana.format(dia.fecha))}</span>
            ${escaparHtml(fechaCorta.format(dia.fecha))}
          </span>
          <span class="fila-dia__pista">
            <span class="fila-dia__barra" style="width:${proporcion.toFixed(2)}%"></span>
          </span>
          <span class="fila-dia__tickets">${dia.tickets || ''}</span>
          <span class="fila-dia__monto">${vacio ? '—' : formatearDinero(dia.total)}</span>
        </div>`;
    })
    .join('');
}

function pintarProductos(productos) {
  const cuerpo = elemento('tabla-productos');

  if (!productos.length) {
    cuerpo.innerHTML = '<tr><td colspan="3" class="tabla-reporte__vacia">Sin ventas</td></tr>';
    return;
  }

  cuerpo.innerHTML = productos
    .slice(0, 25)
    .map(
      (p) => `
      <tr>
        <td>
          <span class="celda-titulo">${escaparHtml(p.nombre)}</span>
          <span class="celda-codigo">${escaparHtml(p.codigoBarras)}</span>
        </td>
        <td class="der">${p.cantidad}</td>
        <td class="der"><strong>${formatearDinero(p.total)}</strong></td>
      </tr>`
    )
    .join('');
}

function pintarCajeros(cajeros) {
  const cuerpo = elemento('tabla-cajeros');

  if (!cajeros.length) {
    cuerpo.innerHTML = '<tr><td colspan="3" class="tabla-reporte__vacia">Sin ventas</td></tr>';
    return;
  }

  cuerpo.innerHTML = cajeros
    .map(
      (c) => `
      <tr>
        <td><span class="celda-titulo">${escaparHtml(c.cajero)}</span></td>
        <td class="der">${c.tickets}</td>
        <td class="der"><strong>${formatearDinero(c.total)}</strong></td>
      </tr>`
    )
    .join('');
}

// ---------------------------------------------------------------------- pdf

async function descargarPdf() {
  if (!ultimoReporte) return;

  const boton = elemento('descargar');
  boton.disabled = true;
  boton.textContent = 'Generando…';

  try {
    // Carga diferida: jsPDF solo se descarga si de verdad se pide un PDF.
    const { descargarReportePdf } = await import('../util/reportepdf.js');

    await descargarReportePdf({
      negocio: 'El Ahorro Familiar',
      titulo: elemento('titulo-periodo').textContent,
      rango: elemento('rango-periodo').textContent,
      ...ultimoReporte,
    });

    exito('PDF descargado.');
  } catch (fallo) {
    console.error('Error generando el PDF:', fallo);
    avisarError('No se pudo generar el PDF.');
  } finally {
    boton.disabled = false;
    boton.textContent = 'Descargar PDF';
  }
}
