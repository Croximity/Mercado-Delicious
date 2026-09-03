import { observarAutenticacion, obtenerSesion, cerrarSesion } from '../firebase/auth.js';

/** El administrador trabaja en inventario; el cajero vive en la caja. */
export function paginaInicial(rol) {
  return rol === 'administrador' ? '/inventario.html' : '/cobro.html';
}

/**
 * Bloquea la pagina hasta saber si hay sesion.
 * - Paginas privadas: sin sesion -> manda al login.
 * - Login: con sesion -> manda al inventario.
 * Devuelve la sesion (o null en el login cuando no hay sesion abierta).
 */
export function protegerPagina({ requiereSesion = true, destino = '/index.html' } = {}) {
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
      resolver(sesion);
    });

    if (atendido) dejarDeObservar();
  });
}
