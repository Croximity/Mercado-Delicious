// Generacion de codigos de barras escaneables para las etiquetas.
//
// La ruta ESC/POS directa deja que la impresora dibuje el codigo (comando
// GS k), pero cuando se imprime por el driver de Windows la pagina tiene que
// dibujarlo. Aca se genera un SVG, que es lo unico que escala sin perder
// definicion: un PNG reescalado emborrona los bordes de las barras y el lector
// deja de reconocerlas.

import JsBarcode from 'jsbarcode';

/**
 * Elige el simbolo segun la pinta del codigo.
 *
 * Importa acertar: EAN-13 y UPC-A llevan barras de guarda y una estructura
 * que los lectores de supermercado reconocen mas rapido y a mayor distancia
 * que CODE128, que queda como comodin para lo alfanumerico (los codigos
 * internos tipo INT... que genera el sistema).
 */
export function formatoDe(codigo) {
  const limpio = String(codigo || '').trim();
  if (/^\d{13}$/.test(limpio)) return 'EAN13';
  if (/^\d{12}$/.test(limpio)) return 'UPC';
  if (/^\d{8}$/.test(limpio)) return 'EAN8';
  return 'CODE128';
}

/*
 * Medidas pensadas para termica de 203 ppp, donde un punto mide 0,125 mm.
 *
 * El ancho de barra (2 px ~ 0,26 mm) es el minimo que la norma considera
 * fiable; por debajo, la impresora funde barras contiguas. El margen lateral
 * es la "zona muda": sin ella el lector no encuentra donde empieza el codigo,
 * y es el motivo mas comun de una etiqueta que no escanea.
 */
const MEDIDAS = {
  width: 2,
  height: 55,
  margin: 12,
  fontSize: 15,
  textMargin: 2,
  background: '#ffffff',
  lineColor: '#000000',
};

/**
 * Devuelve el SVG del codigo como texto, listo para incrustar en el HTML de
 * la etiqueta. Si el codigo no cumple el formato detectado (por ejemplo un
 * EAN-13 con digito verificador incorrecto) reintenta con CODE128, que acepta
 * cualquier cosa: mas vale una etiqueta escaneable que ninguna.
 */
export function svgCodigoBarras(codigo, opciones = {}) {
  const valor = String(codigo || '').trim();
  if (!valor) return '';

  const dibujar = (formato) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    JsBarcode(svg, valor, { format: formato, ...MEDIDAS, ...opciones });
    return svg.outerHTML;
  };

  try {
    return dibujar(formatoDe(valor));
  } catch (error) {
    console.warn(`El codigo "${valor}" no cumple su formato; se usa CODE128.`, error);
    try {
      return dibujar('CODE128');
    } catch (fallo) {
      console.error('No se pudo generar el codigo de barras:', fallo);
      return '';
    }
  }
}
