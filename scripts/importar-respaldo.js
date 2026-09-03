/**
 * Restaura en el proyecto actual el volcado generado en respaldo/datos.json.
 *
 *   npm run importar
 *
 * Se uso para mudar los datos de "mercado-delicious" a "delicius-condimentos",
 * y sirve igual para reponer una base despues de un accidente.
 *
 * Los usuarios NO van aca: se recrean con `npm run usuarios`, porque las
 * contrasenas no se pueden exportar de Firebase Authentication.
 */

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const rutaLlave = join(raiz, 'serviceAccountKey.json');
const rutaDatos = join(raiz, 'respaldo', 'datos.json');

if (!existsSync(rutaLlave)) {
  console.error('\nFalta serviceAccountKey.json en la raiz del proyecto.\n');
  process.exit(1);
}
if (!existsSync(rutaDatos)) {
  console.error('\nFalta respaldo/datos.json.\n');
  process.exit(1);
}

const llave = JSON.parse(readFileSync(rutaLlave, 'utf8'));
initializeApp({ credential: cert(llave), projectId: llave.project_id });
const db = getFirestore();

const volcado = JSON.parse(readFileSync(rutaDatos, 'utf8'));

/** Rearma los Timestamp que el volcado guardo como { __fecha: ISO }. */
function rehidratar(valor) {
  if (Array.isArray(valor)) return valor.map(rehidratar);
  if (valor && typeof valor === 'object') {
    if (valor.__fecha) return Timestamp.fromDate(new Date(valor.__fecha));
    return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, rehidratar(v)]));
  }
  return valor;
}

async function principal() {
  console.log(`\nImportando en "${llave.project_id}"`);
  console.log(`Origen del respaldo: ${volcado.origen} (${volcado.fecha})\n`);

  for (const [coleccion, documentos] of Object.entries(volcado.colecciones)) {
    if (!documentos.length) continue;

    // Los lotes de Firestore admiten hasta 500 operaciones.
    for (let i = 0; i < documentos.length; i += 400) {
      const lote = db.batch();
      for (const { id, datos } of documentos.slice(i, i + 400)) {
        lote.set(db.collection(coleccion).doc(id), rehidratar(datos));
      }
      await lote.commit();
    }

    console.log(`  ${coleccion.padEnd(13)} ${documentos.length} documentos`);
  }

  console.log('\nListo. Los usuarios se crean aparte con: npm run usuarios\n');
}

principal()
  .then(() => process.exit(0))
  .catch((fallo) => {
    console.error('\nFallo la importacion:', fallo);
    process.exit(1);
  });
