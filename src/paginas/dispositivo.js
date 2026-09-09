import '../firebase/config.js';
import { cerrarSesion } from '../firebase/auth.js';
import {
  codigoCorto,
  estadoDelDispositivo,
  escucharDispositivo,
} from '../firebase/dispositivos.js';
import { protegerPagina, paginaInicial } from '../util/guardia.js';
import { formatearFechaHora } from '../util/formato.js';

const elemento = (id) => document.getElementById(id);

elemento('codigo').textContent = codigoCorto();

elemento('salir').addEventListener('click', async () => {
  await cerrarSesion();
  window.location.replace('/index.html');
});

protegerPagina({
  requiereSesion: true,
  destino: '/index.html',
  exigirDispositivo: false,
}).then(async (sesion) => {
  if (!sesion) return;

  // Al programador no lo bloquea nada: es quien aprueba.
  if (sesion.rol === 'programador') {
    window.location.replace('/dispositivos.html');
    return;
  }

  const estado = await estadoDelDispositivo(sesion);
  if (estado.aprobado) {
    window.location.replace(paginaInicial(sesion.rol));
    return;
  }

  elemento('detalle').textContent =
    `Solicitado por ${sesion.nombre} · ${estado.datos?.navegador || 'este navegador'}`;

  // En cuanto el programador aprueba, la pantalla salta sola: nadie tiene que
  // avisar al cajero que ya puede entrar.
  escucharDispositivo(
    (dispositivo) => {
      if (dispositivo?.aprobado) {
        elemento('icono').textContent = '✅';
        elemento('titulo').textContent = 'Dispositivo autorizado';
        elemento('texto').textContent = 'Entrando al sistema…';
        elemento('estado').classList.add('oculto');
        setTimeout(() => window.location.replace(paginaInicial(sesion.rol)), 900);
      }
    },
    (fallo) => console.error('Error escuchando el dispositivo:', fallo)
  );

  if (estado.datos?.solicitadoEn) {
    elemento('detalle').textContent +=
      ` · ${formatearFechaHora(estado.datos.solicitadoEn)}`;
  }
});
