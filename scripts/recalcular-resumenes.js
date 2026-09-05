/**
 * Reconstruye los resumenes diarios a partir de las ventas.
 *
 *   npm run resumenes
 *
 * Se usa para dos cosas: rellenar las ventas anteriores a que existieran los
 * resumenes, y rehacerlos si alguna vez quedaran desfasados.
 *
 * Recalcula desde cero (no acumula sobre lo que haya), asi que es idempotente:
 * correrlo dos veces da el mismo resultado.
 */

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const rutaLlave = join(raiz, 'serviceAccountKey.json');

if (!existsSync(rutaLlave)) {
  console.error('\nFalta serviceAccountKey.json en la raiz.\n');
  process.exit(1);
}

const llave = JSON.parse(readFileSync(rutaLlave, 'utf8'));
initializeApp({ credential: cert(llave), projectId: llave.project_id });
const db = getFirestore();

const redondear = (v) => Math.round((Number(v) || 0) * 100) / 100;
const claveSegura = (v) => String(v || 'sin-codigo').replace(/[.~*/[\]]/g, '_');

function claveDia(fecha) {
  const mes = String(fecha.getMonth() + 1).padStart(2, '0');
  const dia = String(fecha.getDate()).padStart(2, '0');
  return `${fecha.getFullYear()}-${mes}-${dia}`;
}

async function principal() {
  console.log(`\nProyecto: ${llave.project_id}\n`);

  const ventas = await db.collection('ventas').get();
  console.log(`  ventas leidas: ${ventas.size}`);

  const dias = new Map();

  for (const d of ventas.docs) {
    const venta = d.data();
    const fecha = venta.fecha?.toDate?.();
    if (!fecha) continue;

    const clave = claveDia(fecha);
    if (!dias.has(clave)) {
      dias.set(clave, {
        fecha: clave, total: 0, impuesto: 0, tickets: 0, articulos: 0,
        porCajero: {}, porProducto: {},
      });
    }
    const dia = dias.get(clave);

    dia.total = redondear(dia.total + (Number(venta.total) || 0));
    dia.impuesto = redondear(dia.impuesto + (Number(venta.impuesto) || 0));
    dia.tickets += 1;

    const cajero = claveSegura(venta.cajero || venta.usuarioCorreo || 'sin-identificar');
    const c = dia.porCajero[cajero] || {
      nombre: venta.cajero || venta.usuarioCorreo || 'Sin identificar', tickets: 0, total: 0,
    };
    c.tickets += 1;
    c.total = redondear(c.total + (Number(venta.total) || 0));
    dia.porCajero[cajero] = c;

    for (const a of venta.articulos || []) {
      const cod = claveSegura(a.codigoBarras);
      const p = dia.porProducto[cod] || { nombre: a.nombre, codigoBarras: cod, cantidad: 0, total: 0 };
      p.cantidad += Number(a.cantidad) || 0;
      p.total = redondear(p.total + (Number(a.total) || 0));
      dia.porProducto[cod] = p;
      dia.articulos += Number(a.cantidad) || 0;
    }
  }

  const lote = db.batch();
  for (const [clave, dia] of dias) {
    lote.set(db.collection('resumenes').doc(clave), dia);
  }
  if (dias.size) await lote.commit();

  console.log(`  resumenes escritos: ${dias.size}\n`);
  for (const [clave, dia] of [...dias].sort()) {
    console.log(`    ${clave}  ${dia.tickets} tickets  L ${dia.total.toFixed(2)}`);
  }
  console.log('');
}

principal()
  .then(() => process.exit(0))
  .catch((fallo) => { console.error('\nFallo el recalculo:', fallo); process.exit(1); });
