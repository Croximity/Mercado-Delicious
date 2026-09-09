import { observarAutenticacion, obtenerSesion, cerrarSesion } from '../firebase/auth.js';
import { estadoDelDispositivo, marcarAcceso } from '../firebase/dispositivos.js';

/** El programador entra a gestionar dispositivos; el admin a inventario; el cajero a la caja. */
export function paginaInicial(rol) {
  if (rol === 'programador') return '/dispositivos.html';
  return rol === 'administrador' ? '/inventario.html' : '/cobro.html';
}

/**
 * Bloquea la pagina hasta saber si hay sesion.
 * - Paginas privadas: sin sesion -> manda al login.
 * - Login: con sesion -> manda al inventario.
 * Devuelve la sesion (o null en el login cuando no hay sesion abierta).
 */
export function protegerPagina({
  requiereSesion = true,
  destino = '/index.html',
  // La pantalla de espera se declara exenta: si tuviera que pasar el mismo
  // control, se redirigiria a si misma sin fin.
  exigirDispositivo = true,
} = {}) {
  return new Promise((resolver) => {
    let dejarDeObservar = null;
    let atendido = false;

    const cerrarObservador = () => {
      // onAuthStateChanged puede responder antes de que se asigne la baja.
      if (dejarDeObservar) dejarDeObservar();
      else atendido = true;
    };

    dejarDeObservar = observarAutenticacion(async (usuario) => {
      cerrarObservador();

      if (!usuario) {
        if (requiereSesion) {
          window.location.replace(destino);
          return;
        }
        resolver(null);
        return;
      }

      const sesion = await obtenerSesion(usuario);

      // Sin rol asignado no se puede operar: las reglas niegan todo. Pasa con
      // cuentas creadas por fuera del alta del administrador.
      if (!sesion.rol) {
        await cerrarSesion();
        window.location.replace('/index.html?sinrol=1');
        return;
      }

      if (!requiereSesion) {
        window.location.replace(paginaInicial(sesion.rol));
        return;
      }

      document.body.dataset.rol = sesion.rol;

      /*
       * El dispositivo tiene que estar autorizado. El programador se exceptua:
       * si tambien necesitara aprobacion, nadie podria aprobar el primero.
       *
       * La exencion va por parametro y no mirando la URL: Hosting reescribe
       * /dispositivo.html a /dispositivo, asi que comparar contra el nombre del
       * archivo fallaba en produccion y la pantalla de espera se redirigia a si
       * misma en bucle. En desarrollo no se notaba porque ahi la URL conserva
       * la extension.
       */
      if (exigirDispositivo && sesion.rol !== 'programador') {
        const dispositivo = await estadoDelDispositivo(sesion);
        if (!dispositivo.aprobado) {
          window.location.replace('/dispositivo.html');
          return;
        }
        marcarAcceso(sesion);
      }

      resolver(sesion);
    });

    if (atendido) dejarDeObservar();
  });
}
