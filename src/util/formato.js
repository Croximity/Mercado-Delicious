// Cambiar estas dos constantes si el negocio opera en otra moneda o pais.
export const MONEDA = 'HNL';
export const LOCALE = 'es-HN';

const formateadorDinero = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: MONEDA,
  minimumFractionDigits: 2,
});

const formateadorFecha = new Intl.DateTimeFormat(LOCALE, {
  dateStyle: 'short',
  timeStyle: 'short',
});

export function formatearDinero(valor) {
  const numero = Number(valor);
  return formateadorDinero.format(Number.isFinite(numero) ? numero : 0);
}

export function formatearNumero(valor, decimales = 2) {
  const numero = Number(valor);
  return (Number.isFinite(numero) ? numero : 0).toFixed(decimales);
}

/** Acepta Date, timestamp de Firestore o numero de milisegundos. */
export function formatearFechaHora(valor) {
  if (!valor) return '';
  const fecha = typeof valor?.toDate === 'function' ? valor.toDate() : new Date(valor);
  return Number.isNaN(fecha.getTime()) ? '' : formateadorFecha.format(fecha);
}

export function escaparHtml(valor) {
  const mapa = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(valor ?? '').replace(/[&<>"']/g, (caracter) => mapa[caracter]);
}

/** Quita tildes para poder buscar "cafe" y encontrar "café". */
export function sinTildes(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Plural en espanol para las unidades de venta: las terminadas en vocal
 * suman "s" (libra -> libras) y el resto "es" (unidad -> unidades,
 * galon -> galones).
 */
export function pluralizarUnidad(cantidad, unidad) {
  const palabra = String(unidad || 'Unidad').toLowerCase();
  if (Math.abs(Number(cantidad)) === 1) return palabra;
  return /[aeiou]$/.test(palabra) ? `${palabra}s` : `${palabra}es`;
}
