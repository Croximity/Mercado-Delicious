// Aviso de conexion.
//
// Con la cache persistente de Firestore la caja sigue cobrando sin internet:
// las ventas se guardan localmente y se sincronizan al volver la senal. Eso es
// bueno, pero peligroso si nadie lo sabe: alguien podria trabajar una hora
// desconectado creyendo que todo esta en el servidor. El aviso lo hace visible.

let cartel = null;

function crear() {
  if (cartel) return cartel;

  cartel = document.createElement('div');
  cartel.className = 'sin-conexion';
  cartel.setAttribute('role', 'status');
  cartel.innerHTML =
    '<span>📡</span><div><strong>Sin conexion a internet.</strong> ' +
    'Puede seguir cobrando: las ventas se guardan y se sincronizan solas al volver la senal.</div>';

  document.body.appendChild(cartel);
  return cartel;
}

function pintar() {
  const conectado = navigator.onLine;
  crear().classList.toggle('visible', !conectado);
  document.body.classList.toggle('desconectado', !conectado);
}

/** Se llama una vez por pagina. */
export function vigilarConexion() {
  window.addEventListener('online', pintar);
  window.addEventListener('offline', pintar);
  pintar();
}
