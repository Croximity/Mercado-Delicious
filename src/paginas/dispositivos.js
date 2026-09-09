import '../firebase/config.js';
import { cerrarSesion } from '../firebase/auth.js';
import {
  escucharDispositivos,
  aprobarDispositivo,
  revocarDispositivo,
  olvidarDispositivo,
  codigoCorto,
  idDispositivo,
} from '../firebase/dispositivos.js';
import { protegerPagina } from '../util/guardia.js';
import { vigilarConexion } from '../util/conexion.js';
import { formatearFechaHora, escaparHtml } from '../util/formato.js';
import { exito, error as avisarError, confirmar } from '../util/notificaciones.js';

const elemento = (id) => document.getElementById(id);

let sesion = null;

protegerPagina({ requiereSesion: true, destino: '/index.html' }).then((datos) => {
  if (!datos) return;
  sesion = datos;

  // Pantalla exclusiva del programador.
  if (sesion.rol !== 'programador') {
    window.location.replace('/index.html');
    return;
  }

  elemento('nombre-usuario').textContent = sesion.nombre;
  elemento('rol-usuario').textContent = sesion.rol;
  document.body.dataset.rol = sesion.rol;
  vigilarConexion();

  escucharDispositivos(dibujar, (fallo) => {
    console.error('Error escuchando dispositivos:', fallo);
    avisarError('No se pudo consultar los dispositivos.');
  });
});

elemento('boton-salir').addEventListener('click', async () => {
  await cerrarSesion();
  window.location.replace('/index.html');
});

function dibujar(dispositivos) {
  const pendientes = dispositivos.filter((d) => !d.aprobado);
  const aprobados = dispositivos.filter((d) => d.aprobado);

  elemento('contador-pendientes').textContent = pendientes.length;
  elemento('contador-aprobados').textContent = aprobados.length;

  elemento('sin-pendientes').classList.toggle('oculto', pendientes.length > 0);
  elemento('sin-aprobados').classList.toggle('oculto', aprobados.length > 0);

  elemento('lista-pendientes').innerHTML = pendientes.map((d) => tarjeta(d, true)).join('');
  elemento('lista-aprobados').innerHTML = aprobados.map((d) => tarjeta(d, false)).join('');
}

function tarjeta(d, pendiente) {
  const esEste = d.id === idDispositivo();

  const acciones = pendiente
    ? `<button type="button" class="boton boton--chico" data-accion="aprobar">Aprobar</button>
       <button type="button" class="boton boton--suave boton--chico" data-accion="olvidar">Rechazar</button>`
    : `<button type="button" class="boton boton--suave boton--chico" data-accion="renombrar">Renombrar</button>
       <button type="button" class="boton boton--peligro boton--chico" data-accion="revocar">Revocar</button>`;

  const ultimoUso = d.ultimoAccesoEn
    ? `<span class="dispositivo__meta">Ultimo uso: ${formatearFechaHora(d.ultimoAccesoEn)}</span>`
    : '';

  return `
    <div class="dispositivo${pendiente ? ' dispositivo--pendiente' : ''}" data-id="${escaparHtml(d.id)}">
      <div class="dispositivo__codigo">${escaparHtml(codigoCorto(d.id))}</div>

      <div class="dispositivo__datos">
        <span class="dispositivo__nombre">
          ${escaparHtml(d.nombre || d.navegador || 'Dispositivo')}
          ${esEste ? '<span class="marca marca--neutro">este equipo</span>' : ''}
        </span>
        <span class="dispositivo__meta">
          Solicitado por ${escaparHtml(d.solicitadoPorNombre || '—')}
          (${escaparHtml(d.solicitadoConRol || '—')})
          · ${formatearFechaHora(d.solicitadoEn) || 'hace un momento'}
        </span>
        ${ultimoUso}
      </div>

      <div class="dispositivo__acciones">${acciones}</div>
    </div>`;
}

document.addEventListener('click', async (evento) => {
  const boton = evento.target.closest('[data-accion]');
  if (!boton) return;

  const id = boton.closest('.dispositivo').dataset.id;

  try {
    if (boton.dataset.accion === 'aprobar') {
      const nombre = window.prompt(
        'Nombre para identificarlo despues (por ejemplo "Caja mostrador" o "Tablet de Ana"):',
        ''
      );
      if (nombre === null) return;
      await aprobarDispositivo(id, nombre, sesion);
      exito('Dispositivo autorizado. Su pantalla va a entrar sola.');
      return;
    }

    if (boton.dataset.accion === 'renombrar') {
      const nombre = window.prompt('Nuevo nombre para el dispositivo:', '');
      if (!nombre) return;
      await aprobarDispositivo(id, nombre, sesion);
      exito('Nombre actualizado.');
      return;
    }

    if (boton.dataset.accion === 'revocar') {
      const seguir = await confirmar(
        'Revocar este dispositivo',
        'Quien lo este usando quedara bloqueado en cuanto recargue. Puede volver a ' +
          'aprobarlo despues sin que tenga que solicitarlo de nuevo.',
        'Revocar'
      );
      if (!seguir) return;
      await revocarDispositivo(id, sesion);
      exito('Dispositivo revocado.');
      return;
    }

    if (boton.dataset.accion === 'olvidar') {
      const seguir = await confirmar(
        'Rechazar la solicitud',
        'Se borra el registro. Si vuelven a abrir el sistema en ese equipo, ' +
          'aparecera una solicitud nueva.',
        'Rechazar'
      );
      if (!seguir) return;
      await olvidarDispositivo(id);
      exito('Solicitud rechazada.');
    }
  } catch (fallo) {
    console.error('Error gestionando el dispositivo:', fallo);
    avisarError(fallo.message || 'No se pudo completar la accion.');
  }
});
