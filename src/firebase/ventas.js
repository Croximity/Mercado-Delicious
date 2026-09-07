import {
  collection,
  doc,
  runTransaction,
  serverTimestamp,
  increment,
  query,
  where,
  orderBy,
  getDocs,
  Timestamp,
} from 'firebase/firestore';
import { db } from './config.js';
import { referenciaDia, aporteDeVenta } from './resumenes.js';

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
export async function registrarVenta({ articulos, recibido, cajaId }, sesion) {
  if (!articulos.length) throw new Error('No hay articulos en el cobro.');

  // Sin caja abierta no se cobra: de lo contrario el efectivo entrante no
  // pertenece a ningun arqueo y el cierre nunca cuadra.
  if (!cajaId) throw new Error('No hay una caja abierta. Abra la caja antes de cobrar.');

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
    const datosVenta = {
      numero,
      correlativo,
      cajaId,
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
    };

    transaccion.set(refVenta, datosVenta);

    /*
     * El resumen del dia se actualiza aqui dentro, no despues: al ir en la
     * misma transaccion, o se guardan la venta y su resumen o no se guarda
     * ninguno. Es lo que impide que el reporte quede desfasado de las ventas.
     */
    transaccion.set(referenciaDia(new Date()), aporteDeVenta(datosVenta), { merge: true });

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
      // El correlativo va explicito: es lo que arma el numero de factura del
      // SAR, y deducirlo del texto de `numero` seria fragil.
      correlativo,
      cajaId,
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

/**
 * Ventas de un dia, acotadas por rango de fecha en el servidor.
 *
 * Antes esto pedia las ultimas 50 y filtraba por fecha en el navegador, asi
 * que el dia que se pasaran las 50 ventas el total salia incompleto sin avisar.
 * El rango no necesita indice compuesto: filtra y ordena por el mismo campo.
 */
export async function ventasDelDia(fecha = new Date()) {
  const inicio = new Date(fecha);
  inicio.setHours(0, 0, 0, 0);

  const fin = new Date(inicio);
  fin.setDate(fin.getDate() + 1);

  return ventasEntre(inicio, fin);
}

/** Ventas en [desde, hasta). Base para los reportes que vengan. */
export async function ventasEntre(desde, hasta) {
  const consulta = query(
    collection(db, COLECCION),
    where('fecha', '>=', Timestamp.fromDate(desde)),
    where('fecha', '<', Timestamp.fromDate(hasta)),
    orderBy('fecha', 'desc')
  );

  const instantanea = await getDocs(consulta);
  return instantanea.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * Anula una venta ya cobrada y deja todo como si no hubiera ocurrido:
 * repone las existencias y resta del resumen del dia en que se cobro.
 *
 * El documento NO se borra: se marca. Un ticket cobrado es respaldo fiscal, y
 * ademas conviene que quede rastro de quien anulo y cuando. Los reportes no lo
 * cuentan porque el resumen ya fue descontado.
 *
 * Es idempotente: si la venta ya estaba anulada no vuelve a descontar.
 */
export async function anularVenta(ventaId, sesion, motivo = 'Correccion en caja') {
  return runTransaction(db, async (transaccion) => {
    const refVenta = doc(db, COLECCION, ventaId);
    const instantanea = await transaccion.get(refVenta);

    if (!instantanea.exists()) throw new Error('La venta no existe.');

    const venta = instantanea.data();
    if (venta.anulada) return { numero: venta.numero, yaEstaba: true };

    const fechaVenta = venta.fecha?.toDate?.() || new Date();

    transaccion.update(refVenta, {
      anulada: true,
      anuladaEn: serverTimestamp(),
      anuladaPor: sesion.nombre,
      anuladaPorUid: sesion.uid,
      motivoAnulacion: String(motivo || '').trim(),
    });

    // Resta del resumen del dia original, no del de hoy.
    transaccion.set(
      referenciaDia(fechaVenta),
      aporteDeVenta(venta, { signo: -1, dia: fechaVenta }),
      { merge: true }
    );

    // Lo vendido vuelve al inventario.
    for (const articulo of venta.articulos || []) {
      transaccion.update(doc(db, 'productos', articulo.codigoBarras), {
        existencia: increment(Number(articulo.cantidad) || 0),
        actualizadoEn: serverTimestamp(),
        actualizadoPor: sesion.correo,
      });
    }

    return { numero: venta.numero, yaEstaba: false };
  });
}
