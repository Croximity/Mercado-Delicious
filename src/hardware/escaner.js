// Lectora de codigo de barras (USB / Bluetooth en modo "keyboard wedge").
//
// El 99% de las lectoras del mercado se comportan como un teclado: teclean el
// codigo caracter por caracter y cierran con Enter. La diferencia con una
// persona es la VELOCIDAD: una lectora manda todo el codigo en 10-40 ms,
// un humano tarda cientos de ms por tecla. Sobre esa diferencia trabajamos.
//
// No necesita drivers ni permisos del navegador: funciona en cualquier
// navegador y tambien en tablets con lectora Bluetooth.

const CONFIGURACION = {
  // Milisegundos maximos entre tecla y tecla para seguir considerandolo una lectura.
  pausaMaxima: 60,
  // Milisegundos maximos que puede durar la lectura completa.
  duracionMaxima: 700,
  // Longitud minima del codigo (EAN-8 es el mas corto de uso comun).
  largoMinimo: 4,
  // Algunas lectoras se configuran con prefijo/sufijo; se recortan si aparecen.
  prefijos: ['\u0002'],
};

let buffer = '';
let inicio = 0;
let ultimaTecla = 0;
let escuchando = false;
const suscriptores = new Set();

function reiniciar() {
  buffer = '';
  inicio = 0;
  ultimaTecla = 0;
}

function esCampoDeTexto(elemento) {
  if (!elemento) return false;
  const etiqueta = elemento.tagName;
  return etiqueta === 'INPUT' || etiqueta === 'TEXTAREA' || elemento.isContentEditable;
}

// El campo marcado con data-escaner="destino" recibe la lectura tal cual;
// en cualquier otro campo limpiamos lo que la lectora haya tecleado por error.
function esDestinoDeclarado(elemento) {
  return Boolean(elemento?.dataset?.escaner === 'destino');
}

function limpiarCampoInvadido(elemento, codigo) {
  if (!esCampoDeTexto(elemento) || esDestinoDeclarado(elemento)) return;
  if (typeof elemento.value === 'string' && elemento.value.endsWith(codigo)) {
    elemento.value = elemento.value.slice(0, -codigo.length);
    elemento.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function normalizar(texto) {
  let codigo = texto;
  for (const prefijo of CONFIGURACION.prefijos) {
    if (codigo.startsWith(prefijo)) codigo = codigo.slice(prefijo.length);
  }
  return codigo.trim();
}

function emitir(codigo, elementoActivo) {
  for (const suscriptor of suscriptores) {
    try {
      suscriptor(codigo, { elementoActivo });
    } catch (error) {
      console.error('Error atendiendo la lectura del escaner:', error);
    }
  }
}

function alPresionarTecla(evento) {
  if (evento.ctrlKey || evento.altKey || evento.metaKey) return;

  const ahora = performance.now();

  // Pausa larga => lo anterior era escritura humana, empezamos de cero.
  if (ahora - ultimaTecla > CONFIGURACION.pausaMaxima) {
    buffer = '';
    inicio = ahora;
  }

  if (evento.key === 'Enter') {
    const codigo = normalizar(buffer);
    const rapido = ahora - inicio <= CONFIGURACION.duracionMaxima;
    const suficiente = codigo.length >= CONFIGURACION.largoMinimo;
    reiniciar();

    if (rapido && suficiente) {
      // Evitamos que el Enter de la lectora envie un formulario a medias.
      evento.preventDefault();
      evento.stopPropagation();
      const activo = document.activeElement;
      limpiarCampoInvadido(activo, codigo);
      emitir(codigo, activo);
    }
    return;
  }

  if (evento.key.length === 1) {
    if (!buffer) inicio = ahora;
    buffer += evento.key;
    ultimaTecla = ahora;
  }
}

export function iniciarEscaner() {
  if (escuchando) return;
  document.addEventListener('keydown', alPresionarTecla, true);
  escuchando = true;
}

export function detenerEscaner() {
  if (!escuchando) return;
  document.removeEventListener('keydown', alPresionarTecla, true);
  escuchando = false;
  reiniciar();
}

/** Registra un manejador de lecturas. Devuelve la funcion para darse de baja. */
export function alEscanear(manejador) {
  suscriptores.add(manejador);
  iniciarEscaner();
  return () => suscriptores.delete(manejador);
}

export function escanerActivo() {
  return escuchando;
}

/** Simula una lectura; util para probar la interfaz sin la lectora conectada. */
export function simularLectura(codigo) {
  emitir(normalizar(codigo), document.activeElement);
}

export function configurarEscaner(opciones = {}) {
  Object.assign(CONFIGURACION, opciones);
}
