// Sesiones de caja: apertura, movimientos de efectivo y cierre con arqueo.
//
// La regla del negocio es que solo puede haber UNA caja abierta a la vez. Eso
// se sostiene con un documento de control (contadores/caja) que guarda el id de
// la sesion abierta; abrir y cerrar se hacen dentro de una transaccion que lo
// lee primero, asi dos terminales no pueden abrir dos cajas simultaneas.
//
// El efectivo esperado al cierre sale de:
//   fondo inicial + ventas en efectivo + ingresos - egresos
// y la diferencia contra lo contado a mano es el sobrante o faltante.

import {
  collection,
  doc,
  addDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from './config.js';

export const COLECCION = 'cajas';
const CONTROL = ['contadores', 'caja'];

export const MOTIVOS_EGRESO = [
  'Retiro a caja fuerte',
  'Pago a proveedor',
  'Compra de insumos',
  'Vuelto / cambio',
  'Otro',
];

export const MOTIVOS_INGRESO = ['Fondo adicional', 'Cambio de billetes', 'Otro'];

export function numeroDeCaja(correlativo) {
  return `C-${String(correlativo).padStart(5, '0')}`;
}

const redondear = (valor) => Math.round((Number(valor) || 0) * 100) / 100;

/**
 * Abre una sesion de caja con el fondo inicial declarado.
 * Falla si ya hay una abierta.
 */
export async function abrirCaja(fondoInicial, sesion) {
  const fondo = redondear(fondoInicial);
  if (!Number.isFinite(fondo) || fondo < 0) {
    throw new Error('El fondo inicial no es valido.');
  }

  return runTransaction(db, async (transaccion) => {
    const refControl = doc(db, ...CONTROL);
    const control = await transaccion.get(refControl);
    const datos = control.exists() ? control.data() : {};

    if (datos.abierta) {
      throw new Error('Ya hay una caja abierta. Cierrela antes de abrir otra.');
    }

    const correlativo = (Number(datos.correlativo) || 0) + 1;
    const refCaja = doc(collection(db, COLECCION));

    transaccion.set(refCaja, {
      numero: numeroDeCaja(correlativo),
      correlativo,
      estado: 'abierta',
      fondoInicial: fondo,
      abiertaPor: sesion.nombre,
      abiertaPorUid: sesion.uid,
      abiertaPorCorreo: sesion.correo,
      abiertaEn: serverTimestamp(),
    });

    transaccion.set(refControl, { abierta: refCaja.id, correlativo }, { merge: true });

    return { id: refCaja.id, numero: numeroDeCaja(correlativo) };
  });
}

/**
 * Cierra la caja con el efectivo contado a mano.
 * `resumen` son los totales calculados en pantalla, que quedan congelados en
 * el documento para que el corte sea auditable aunque despues cambie algo.
 */
export async function cerrarCaja({ cajaId, contado, nota, resumen }, sesion) {
  const efectivoContado = redondear(contado);
  if (!Number.isFinite(efectivoContado) || efectivoContado < 0) {
    throw new Error('El efectivo contado no es valido.');
  }

  return runTransaction(db, async (transaccion) => {
    const refControl = doc(db, ...CONTROL);
    const refCaja = doc(db, COLECCION, cajaId);

    const [control, caja] = await Promise.all([
      transaccion.get(refControl),
      transaccion.get(refCaja),
    ]);

    if (!caja.exists()) throw new Error('La caja no existe.');
    if (caja.data().estado !== 'abierta') throw new Error('Esta caja ya fue cerrada.');

    const esperado = redondear(resumen.esperado);
    const diferencia = redondear(efectivoContado - esperado);

    transaccion.update(refCaja, {
      estado: 'cerrada',
      contado: efectivoContado,
      esperado,
      diferencia,
      totales: {
        ventas: resumen.ventas,
        cantidadVentas: resumen.cantidadVentas,
        impuesto: resumen.impuesto,
        ingresos: resumen.ingresos,
        egresos: resumen.egresos,
      },
      nota: String(nota || '').trim(),
      cerradaPor: sesion.nombre,
      cerradaPorUid: sesion.uid,
      cerradaEn: serverTimestamp(),
    });

    if (control.exists() && control.data().abierta === cajaId) {
      transaccion.set(refControl, { abierta: null }, { merge: true });
    }

    return { esperado, contado: efectivoContado, diferencia };
  });
}

/** Entradas y salidas de efectivo que no son ventas. */
export function registrarEfectivo({ cajaId, tipo, monto, motivo }, sesion) {
  const valor = redondear(monto);
  if (!Number.isFinite(valor) || valor <= 0) {
    throw new Error('El monto debe ser mayor que cero.');
  }
  if (tipo !== 'ingreso' && tipo !== 'egreso') {
    throw new Error('Tipo de movimiento invalido.');
  }

  return addDoc(collection(db, COLECCION, cajaId, 'efectivo'), {
    tipo,
    monto: valor,
    motivo: String(motivo || '').trim() || 'Sin detalle',
    usuarioUid: sesion.uid,
    usuarioNombre: sesion.nombre,
    fecha: serverTimestamp(),
  });
}

// ------------------------------------------------------------ en vivo

/**
 * Avisa cual es la caja abierta (o null). Encadena dos escuchas: primero el
 * documento de control y despues la sesion en si, para que la pantalla reaccione
 * tanto a una apertura hecha en otra terminal como a un cierre.
 */
export function escucharCajaAbierta(alCambiar, alFallar) {
  let soltarCaja = null;

  const soltarControl = onSnapshot(
    doc(db, ...CONTROL),
    (control) => {
      const id = control.exists() ? control.data().abierta : null;

      if (soltarCaja) {
        soltarCaja();
        soltarCaja = null;
      }

      if (!id) {
        alCambiar(null);
        return;
      }

      soltarCaja = onSnapshot(
        doc(db, COLECCION, id),
        (caja) => {
          if (!caja.exists() || caja.data().estado !== 'abierta') {
            alCambiar(null);
            return;
          }
          alCambiar({ id: caja.id, ...caja.data() });
        },
        alFallar
      );
    },
    alFallar
  );

  return () => {
    soltarControl();
    if (soltarCaja) soltarCaja();
  };
}

/** Ventas cobradas dentro de la sesion, en vivo. */
export function escucharVentasDeCaja(cajaId, alCambiar, alFallar) {
  const consulta = query(collection(db, 'ventas'), where('cajaId', '==', cajaId));
  return onSnapshot(
    consulta,
    (instantanea) => alCambiar(instantanea.docs.map((d) => ({ id: d.id, ...d.data() }))),
    alFallar
  );
}

/** Ingresos y egresos de efectivo de la sesion, en vivo. */
export function escucharEfectivoDeCaja(cajaId, alCambiar, alFallar) {
  const consulta = query(collection(db, COLECCION, cajaId, 'efectivo'), orderBy('fecha', 'desc'));
  return onSnapshot(
    consulta,
    (instantanea) => alCambiar(instantanea.docs.map((d) => ({ id: d.id, ...d.data() }))),
    alFallar
  );
}

/**
 * Arqueo: cuanto deberia haber en la gaveta segun el sistema.
 * Como por ahora solo se cobra en efectivo, toda venta suma al esperado.
 */
export function calcularResumen(caja, ventas, efectivo) {
  const fondoInicial = redondear(caja?.fondoInicial);

  const totalVentas = redondear(ventas.reduce((suma, v) => suma + (Number(v.total) || 0), 0));
  const impuesto = redondear(ventas.reduce((suma, v) => suma + (Number(v.impuesto) || 0), 0));

  const ingresos = redondear(
    efectivo.filter((m) => m.tipo === 'ingreso').reduce((s, m) => s + (Number(m.monto) || 0), 0)
  );
  const egresos = redondear(
    efectivo.filter((m) => m.tipo === 'egreso').reduce((s, m) => s + (Number(m.monto) || 0), 0)
  );

  return {
    fondoInicial,
    ventas: totalVentas,
    cantidadVentas: ventas.length,
    impuesto,
    ingresos,
    egresos,
    esperado: redondear(fondoInicial + totalVentas + ingresos - egresos),
  };
}
