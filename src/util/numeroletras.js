// Importes en letras para la factura.
//
// En Honduras el monto escrito con palabras es lo que da fe si el impreso se
// borra o se altera: el papel termico se desvanece con el calor y los digitos
// son lo primero que se pierde.

const UNIDADES = [
  '', 'UNO', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE',
  'DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISEIS',
  'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE', 'VEINTE', 'VEINTIUNO', 'VEINTIDOS',
  'VEINTITRES', 'VEINTICUATRO', 'VEINTICINCO', 'VEINTISEIS', 'VEINTISIETE',
  'VEINTIOCHO', 'VEINTINUEVE',
];

const DECENAS = [
  '', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA',
  'OCHENTA', 'NOVENTA',
];

const CENTENAS = [
  '', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS',
  'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS',
];

/** 0-999. `apocope` convierte UNO en UN, como pide "VEINTIUN MIL". */
function menosDeMil(n, apocope = false) {
  if (n === 0) return '';
  if (n === 100) return 'CIEN';

  const centena = Math.floor(n / 100);
  const resto = n % 100;

  const partes = [];
  if (centena) partes.push(CENTENAS[centena]);

  if (resto) {
    if (resto < 30) {
      partes.push(UNIDADES[resto]);
    } else {
      const decena = Math.floor(resto / 10);
      const unidad = resto % 10;
      partes.push(unidad ? `${DECENAS[decena]} Y ${UNIDADES[unidad]}` : DECENAS[decena]);
    }
  }

  const texto = partes.join(' ');
  // VEINTIUNO -> VEINTIUN, TREINTA Y UNO -> TREINTA Y UN, UNO -> UN
  return apocope ? texto.replace(/VEINTIUNO$/, 'VEINTIUN').replace(/\bUNO$/, 'UN') : texto;
}

/** Parte entera en letras. Soporta hasta 999.999.999. */
export function enteroEnLetras(numero) {
  const n = Math.floor(Math.abs(Number(numero) || 0));
  if (n === 0) return 'CERO';

  const millones = Math.floor(n / 1000000);
  const miles = Math.floor((n % 1000000) / 1000);
  const resto = n % 1000;

  const partes = [];

  if (millones === 1) partes.push('UN MILLON');
  else if (millones > 1) partes.push(`${menosDeMil(millones, true)} MILLONES`);

  // Mil se dice "MIL", nunca "UN MIL".
  if (miles === 1) partes.push('MIL');
  else if (miles > 1) partes.push(`${menosDeMil(miles, true)} MIL`);

  if (resto) partes.push(menosDeMil(resto));

  return partes.join(' ');
}

/**
 * Importe completo como va en la factura.
 *
 *   25      -> VEINTICINCO LPS
 *   25.50   -> VEINTICINCO LPS CON 50/100
 *
 * Los centavos van en cifras sobre 100, que es la convencion en documentos
 * fiscales y evita ambiguedad al leerlos.
 */
export function importeEnLetras(monto, moneda = 'LPS') {
  const valor = Math.abs(Number(monto) || 0);
  const entero = Math.floor(valor);
  const centavos = Math.round((valor - entero) * 100);

  // El redondeo de centavos puede desbordar a la unidad siguiente (0.999 -> 100).
  const enteroFinal = centavos === 100 ? entero + 1 : entero;
  const centavosFinal = centavos === 100 ? 0 : centavos;

  const letras = `${enteroEnLetras(enteroFinal)} ${moneda}`;
  return centavosFinal
    ? `${letras} CON ${String(centavosFinal).padStart(2, '0')}/100`
    : letras;
}
