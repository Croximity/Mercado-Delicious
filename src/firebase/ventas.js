import {
  collection,
  doc,
  runTransaction,
  serverTimestamp,
  increment,
  query,
  orderBy,
  limit,
  getDocs,
} from 'firebase/firestore';
import { db } from './config.js';

export const COLECCION = 'ventas';

/**
 * Los precios de gondola de una abarroteria ya llevan el ISV incluido, asi que
 * el impuesto no se suma al total: se desglosa de adentro del precio.
 * Sobre un precio P con tasa t: base = P / (1 + t/100), impuesto = P - base.
 */
export function calcularTotales(articulos) {
  let total = 0;
  let impuesto = 0;

  for (const articulo of articulos) {
    const linea = Number(articulo.precio) * Number(articulo.cantidad);
    const tasa = Number(articulo.impuesto) || 0;
    total += linea;
    impuesto += linea - linea / (1 + tasa / 100);
  }

  const redondear = (valor) => Math.round(valor * 100) / 100;
  total = redondear(total);
  impuesto = redondear(impuesto);

  return { subtotal: redondear(total - impuesto), impuesto, total };
}

export function numeroDeVenta(correlativo) {
  return `V-${String(correlativo).padStart(6, '0')}`;
}

/**
 * Registra la venta y descuenta las existencias en una sola transaccion:
 * o se guarda todo, o no se guarda nada. Asi dos cajas cobrando a la vez no
 * pueden repetir el numero de ticket ni descuadrar el inventario.
 */
export async function registrarVenta({ articulos, recibido }, sesion) {
  if (!articulos.length) throw new Error('No hay articulos en el cobro.');

  const totales = calcularTotales(articulos);
  const entregado = Number(recibido);

  if (!Number.isFinite(entregado) || entregado < totales.total) {
    throw new Error('El efectivo recibido no cubre el total.');
  }

  return runTransaction(db, async (transaccion) => {
    const refContador = doc(db, 'contadores', 'ventas');
    const contador = await transaccion.get(refContador);
    const correlativo = (contador.exists() ? Number(contador.data().ultimo) || 0 : 0) + 1;
    const numero = numeroDeVenta(correlativo);

    transaccion.set(
      refContador,
      { ultimo: correlativo, actualizadoEn: serverTimestamp() },
      { merge: true }
    );

    const refVenta = doc(collection(db, COLECCION));
    transaccion.set(refVenta, {
      numero,
      correlativo,
      articulos: articulos.map((a) => ({
        codigoBarras: a.codigoBarras,
        nombre: a.nombre,
        cantidad: Number(a.cantidad),
        precio: Number(a.precio),
        impuesto: Number(a.impuesto) || 0,
        total: Math.round(Number(a.precio) * Number(a.cantidad) * 100) / 100,
      })),
      ...totales,
      recibido: entregado,
      cambio: Math.round((entregado - totales.total) * 100) / 100,
      metodoPago: 'Efectivo',
      usuarioUid: sesion.uid,
      usuarioCorreo: sesion.correo,
      cajero: sesion.nombre,
      fecha: serverTimestamp(),
    });

    for (const articulo of articulos) {
      transaccion.update(doc(db, 'productos', articulo.codigoBarras), {
        existencia: increment(-Number(articulo.cantidad)),
        actualizadoEn: serverTimestamp(),
        actualizadoPor: sesion.correo,
      });
    }

    return {
      id: refVenta.id,
      numero,
      fecha: new Date(),
      cajero: sesion.nombre,
      articulos,
      ...totales,
      recibido: entregado,
      cambio: Math.round((entregado - totales.total) * 100) / 100,
      metodoPago: 'Efectivo',
    };
  });
}

export async function ventasDelDia() {
  const consulta = query(collection(db, COLECCION), orderBy('fecha', 'desc'), limit(50));
  const instantanea = await getDocs(consulta);
  const hoy = new Date().toDateString();

  return instantanea.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((venta) => venta.fecha?.toDate?.().toDateString() === hoy);
}
