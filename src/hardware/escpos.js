// Constructor de comandos ESC/POS (Epson y todas las termicas compatibles:
// Epson TM-T20/T88, Bixolon, Xprinter, EPT, 3nStar, etc.).

export const ESC = 0x1b;
export const GS = 0x1d;

// CP850 (Multilingual Latin-1): es la pagina de codigos que traen casi todas
// las termicas y la unica manera de que salgan las tildes y la enie.
const CP850 = {
  'á': 0xa0, 'é': 0x82, 'í': 0xa1, 'ó': 0xa2, 'ú': 0xa3,
  'Á': 0xb5, 'É': 0x90, 'Í': 0xd6, 'Ó': 0xe0, 'Ú': 0xe9,
  'ñ': 0xa4, 'Ñ': 0xa5, 'ü': 0x81, 'Ü': 0x9a,
  'ç': 0x87, 'Ç': 0x80, 'à': 0x85, 'è': 0x8a, 'ì': 0x8d, 'ò': 0x95, 'ù': 0x97,
  '¿': 0xa8, '¡': 0xad, 'º': 0xa7, 'ª': 0xa6, '°': 0xf8, '±': 0xf1, '·': 0xfa,
};

export function codificar(texto) {
  const salida = [];
  for (const caracter of String(texto)) {
    if (CP850[caracter] !== undefined) {
      salida.push(CP850[caracter]);
    } else {
      const codigo = caracter.charCodeAt(0);
      salida.push(codigo < 128 ? codigo : 0x3f); // "?" para lo que no exista
    }
  }
  return salida;
}

export class Comandos {
  constructor() {
    this.bytes = [];
  }

  crudo(...valores) {
    this.bytes.push(...valores.flat());
    return this;
  }

  /** ESC @ + seleccion de pagina de codigos CP850. */
  inicializar() {
    return this.crudo(ESC, 0x40).crudo(ESC, 0x74, 0x02);
  }

  texto(valor) {
    return this.crudo(codificar(valor));
  }

  linea(valor = '') {
    return this.texto(valor).crudo(0x0a);
  }

  /** 0 = izquierda, 1 = centro, 2 = derecha. */
  alinear(posicion) {
    return this.crudo(ESC, 0x61, posicion);
  }

  negrita(activo = true) {
    return this.crudo(ESC, 0x45, activo ? 1 : 0);
  }

  subrayado(activo = true) {
    return this.crudo(ESC, 0x2d, activo ? 1 : 0);
  }

  /** Multiplicador 1-8 de ancho y alto. */
  tamano(ancho = 1, alto = 1) {
    const valor = ((Math.min(ancho, 8) - 1) << 4) | (Math.min(alto, 8) - 1);
    return this.crudo(GS, 0x21, valor);
  }

  avanzar(lineas = 1) {
    return this.crudo(ESC, 0x64, lineas);
  }

  /** Corte parcial dejando avanzar el papel. */
  cortar(avance = 4) {
    return this.crudo(GS, 0x56, 0x42, avance);
  }

  /**
   * Pulso al cajon de dinero. El cajon se conecta al puerto RJ11/DK de la
   * impresora, asi que "abrir la caja" es en realidad mandarle este comando
   * a la impresora. pin 0 = conector 2 (el habitual), pin 1 = conector 5.
   */
  abrirCajon(pin = 0, encendido = 25, apagado = 250) {
    return this.crudo(ESC, 0x70, pin, encendido, apagado);
  }

  /** Codigo de barras CODE128 (el que lee cualquier lectora). */
  codigoBarras(codigo, { altura = 60, ancho = 2, textoVisible = 2 } = {}) {
    const datos = [0x7b, 0x42, ...codificar(codigo)]; // {B = juego de caracteres B
    return this.crudo(GS, 0x68, altura)
      .crudo(GS, 0x77, ancho)
      .crudo(GS, 0x48, textoVisible)
      .crudo(GS, 0x6b, 73, datos.length, ...datos)
      .crudo(0x0a);
  }

  /** Dos columnas justificadas al ancho del papel. */
  columnas(izquierda, derecha, ancho = 42) {
    const a = String(izquierda);
    const b = String(derecha);
    const relleno = Math.max(1, ancho - a.length - b.length);
    return this.linea(a + ' '.repeat(relleno) + b);
  }

  separador(caracter = '-', ancho = 42) {
    return this.linea(caracter.repeat(ancho));
  }

  aUint8Array() {
    return new Uint8Array(this.bytes);
  }
}

export function comandos() {
  return new Comandos();
}
