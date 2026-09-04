/**
 * Borra los movimientos de inventario mas viejos que el plazo de retencion.
 *
 *   npm run limpiar            -> solo muestra que se borraria (no toca nada)
 *   npm run limpiar -- --si    -> borra de verdad
 *
 * Hace a mano lo que haria una politica TTL de Firestore, que solo esta
 * disponible en plan Blaze. Si algun dia el proyecto pasa a Blaze, se activa
 * el TTL sobre el campo `expiraEn` (que los documentos ya traen) y este script
 * deja de hacer falta.
 *
 * Consulta por `fecha`, no por `expiraEn`, porque `fecha` esta indexado y
 * `expiraEn` esta exento de indices.
 *
 * IMPORTANTE: esto es solo para la bitacora de existencias. Las ventas NO se
 * borran nunca: son respaldo fiscal.
 */

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

const MESES_RETENCION = 18;
const POR_LOTE = 400;

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const rutaLlave = join(raiz, 'serviceAccountKey.json');

if (!existsSync(rutaLlave)) {
  console.error('\nFalta serviceAccountKey.json en la raiz del proyecto.\n');
  process.exit(1);
}

const llave = JSON.parse(readFileSync(rutaLlave, 'utf8'));
initializeApp({ credential: cert(llave), projectId: llave.project_id });
const db = getFirestore();

const borrarDeVerdad = process.argv.includes('--si');

const corte = new Date();
corte.setMonth(corte.getMonth() - MESES_RETENCION);

async function principal() {
  console.log(`\nProyecto: ${llave.project_id}`);
  console.log(`Retencion: ${MESES_RETENCION} meses`);
  console.log(`Se borra lo anterior al ${corte.toLocaleDateString('es-HN')}\n`);

  const total = (await db.collection('movimientos').count().get()).data().count;

  let borrados = 0;
  for (;;) {
    const tanda = await db
      .collection('movimientos')
      .where('fecha', '<', Timestamp.fromDate(corte))
      .limit(POR_LOTE)
      .get();

    if (tanda.empty) break;

    if (!borrarDeVerdad) {
      borrados = tanda.size;
      console.log('  Ejemplos de lo que se borraria:');
      for (const d of tanda.docs.slice(0, 3)) {
        const m = d.data();
        console.log(`    ${m.fecha?.toDate().toLocaleDateString('es-HN')}  ${m.tipo}  ${m.codigoBarras}`);
      }
      break;
    }

    const lote = db.batch();
    tanda.docs.forEach((d) => lote.delete(d.ref));
    await lote.commit();

    borrados += tanda.size;
    console.log(`  ${borrados} borrados...`);
  }

  console.log(`\n  Bitacora actual: ${total} movimientos`);

  if (!borrarDeVerdad) {
    console.log(`  Candidatos a borrar: ${borrados === POR_LOTE ? POR_LOTE + '+' : borrados}`);
    console.log('\n  Esto fue una simulacion. Para borrar de verdad:\n    npm run limpiar -- --si\n');
  } else {
    console.log(`  Borrados: ${borrados}\n`);
  }
}

principal()
  .then(() => process.exit(0))
  .catch((fallo) => {
    console.error('\nFallo la limpieza:', fallo);
    process.exit(1);
  });
