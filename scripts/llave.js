// Localiza la llave de cuenta de servicio, fuera del directorio que se publica.
//
// Por que importa: el servidor de desarrollo de Vite sirve por HTTP todo lo que
// haya en la raiz del proyecto. Con la llave ahi, `npm run dev` la dejaba
// descargable en http://localhost:5173/serviceAccountKey.json — una clave
// privada con control total del proyecto en Google Cloud.
//
// Orden de busqueda:
//   1. La variable FIREBASE_LLAVE (util en CI o si se guarda en otro sitio).
//   2. ~/.delicius/serviceAccountKey.json  <- el lugar recomendado.
//   3. La raiz del proyecto, avisando, para no romper instalaciones existentes.

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');

export const CARPETA_SEGURA = join(homedir(), '.delicius');
export const RUTA_SEGURA = join(CARPETA_SEGURA, 'serviceAccountKey.json');
const RUTA_RAIZ = join(raiz, 'serviceAccountKey.json');

export function rutaDeLlave() {
  if (process.env.FIREBASE_LLAVE && existsSync(process.env.FIREBASE_LLAVE)) {
    return { ruta: process.env.FIREBASE_LLAVE, segura: true };
  }
  if (existsSync(RUTA_SEGURA)) return { ruta: RUTA_SEGURA, segura: true };
  if (existsSync(RUTA_RAIZ)) return { ruta: RUTA_RAIZ, segura: false };
  return { ruta: null, segura: false };
}

/** Devuelve la llave leida, o corta el script explicando que falta. */
export function leerLlave() {
  const { ruta, segura } = rutaDeLlave();

  if (!ruta) {
    console.error(`
No se encontro la llave de cuenta de servicio.

  1. Descarguela en la consola de Firebase:
     Configuracion del proyecto > Cuentas de servicio > Generar nueva clave privada
  2. Guardela como:
     ${RUTA_SEGURA}
  3. Vuelva a ejecutar el comando.
`);
    process.exit(1);
  }

  if (!segura) {
    console.warn(`
  AVISO DE SEGURIDAD
  La llave esta en la raiz del proyecto, que "npm run dev" sirve por HTTP.
  Muevala fuera del proyecto:

      mkdir "${CARPETA_SEGURA}"
      move serviceAccountKey.json "${RUTA_SEGURA}"
`);
  }

  return JSON.parse(readFileSync(ruta, 'utf8'));
}
