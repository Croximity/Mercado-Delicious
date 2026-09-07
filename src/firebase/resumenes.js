// Resumenes diarios de ventas (rollups).
//
// El reporte no lee las ventas una por una: lee un documento por dia, que se
// mantiene al dia solo. La diferencia es de dos ordenes de magnitud —un mes
// con 300 ventas diarias pasa de ~9.000 lecturas a 30— y no depende de cuanto
// crezca el historico.
//
// El resumen se escribe DENTRO de la misma transaccion que registra la venta,
// asi que o se guardan los dos o ninguno: el reporte no puede quedar desfasado
// respecto de las ventas.
//
// El id del documento es la fecha en formato AAAA-MM-DD. Ordenar por id es
// ordenar cronologicamente, asi que un rango de fechas se consulta por
// documentId() sin necesitar indices. Los dias sin ventas no existen como
// documento: no cuestan ninguna lectura.

import {
  collection,
  doc,
  getDocs,
  query,
  where,
  documentId,
  increment,
} from 'firebase/firestore';
import { db } from './config.js';

export const COLECCION = 'resumenes';

/** AAAA-MM-DD en hora local (no UTC: el corte del dia es el del negocio). */
export function claveDia(fecha) {
  const f = new Date(fecha);
  const mes = String(f.getMonth() + 1).padStart(2, '0');
  const dia = String(f.getDate()).padStart(2, '0');
  return `${f.getFullYear()}-${mes}-${dia}`;
}

export function referenciaDia(fecha) {
  return doc(db, COLECCION, claveDia(fecha));
}

/*
 * Las claves de un mapa en Firestore no admiten . ~ * / [ ]. Los codigos de
 * barras son alfanumericos, pero un codigo interno mal formado romperia la
 * escritura de la venta entera, asi que se sanean.
 */
function claveSegura(valor) {
  return String(valor || 'sin-codigo').replace(/[.~*/[\]]/g, '_');
}

/**
 * Construye el objeto que suma (signo 1) o resta (signo -1) una venta al
 * resumen de su dia. Se aplica con set(..., { merge: true }): los increment()
 * se acumulan sobre lo que ya haya y los mapas anidados se fusionan.
 *
 * `dia` es obligatorio al anular: hay que descontar del resumen del dia en que
 * se cobro la venta, no del de hoy. Anular ayer una venta de anteayer y restarla
 * del dia equivocado dejaria los dos reportes mal.
 */
export function aporteDeVenta(venta, { signo = 1, dia = new Date() } = {}) {
  const articulos = venta.articulos || [];

  const unidades = articulos.reduce((s, a) => s + (Number(a.cantidad) || 0), 0);
  const cajero = claveSegura(venta.cajero || venta.usuarioCorreo || 'sin-identificar');

  const productos = {};
  for (const a of articulos) {
    const clave = claveSegura(a.codigoBarras);
    if (!productos[clave]) {
      productos[clave] = { nombre: a.nombre, cantidad: 0, total: 0 };
    }
    productos[clave].cantidad += (Number(a.cantidad) || 0) * signo;
    productos[clave].total += (Number(a.total) || 0) * signo;
  }

  const porProducto = {};
  for (const [clave, p] of Object.entries(productos)) {
    porProducto[clave] = {
      nombre: p.nombre,
      codigoBarras: clave,
      cantidad: increment(p.cantidad),
      total: increment(Math.round(p.total * 100) / 100),
    };
  }

  return {
    fecha: claveDia(dia),
    total: increment((Number(venta.total) || 0) * signo),
    impuesto: increment((Number(venta.impuesto) || 0) * signo),
    tickets: increment(signo),
    articulos: increment(unidades * signo),
    porCajero: {
      [cajero]: {
        nombre: venta.cajero || venta.usuarioCorreo || 'Sin identificar',
        tickets: increment(signo),
        total: increment((Number(venta.total) || 0) * signo),
      },
    },
    porProducto,
  };
}

// ------------------------------------------------------------------ lectura

/**
 * Resumenes de [desde, hasta). Una sola consulta por rango de id: los dias sin
 * ventas simplemente no vienen, y el reporte los rellena con ceros.
 */
export async function resumenesEntre(desde, hasta) {
  const ultimo = new Date(hasta);
  ultimo.setDate(ultimo.getDate() - 1);

  const consulta = query(
    collection(db, COLECCION),
    where(documentId(), '>=', claveDia(desde)),
    where(documentId(), '<=', claveDia(ultimo))
  );

  const instantanea = await getDocs(consulta);
  return instantanea.docs.map((d) => ({ fecha: d.id, ...d.data() }));
}

// --------------------------------------------------------------- agregacion

const redondear = (valor) => Math.round((Number(valor) || 0) * 100) / 100;

export function totales(resumenes) {
  const total = redondear(resumenes.reduce((s, r) => s + (Number(r.total) || 0), 0));
  const impuesto = redondear(resumenes.reduce((s, r) => s + (Number(r.impuesto) || 0), 0));
  const tickets = resumenes.reduce((s, r) => s + (Number(r.tickets) || 0), 0);

  return {
    total,
    impuesto,
    subtotal: redondear(total - impuesto),
    tickets,
    articulos: resumenes.reduce((s, r) => s + (Number(r.articulos) || 0), 0),
    promedio: tickets ? redondear(total / tickets) : 0,
  };
}

/** Una entrada por dia del rango, incluidos los que no tuvieron ventas. */
export function serieDiaria(resumenes, { desde, hasta }) {
  const porClave = new Map(resumenes.map((r) => [r.fecha, r]));
  const dias = [];

  for (const d = new Date(desde); d < hasta; d.setDate(d.getDate() + 1)) {
    const encontrado = porClave.get(claveDia(d));
    dias.push({
      fecha: new Date(d),
      total: redondear(encontrado?.total),
      tickets: Number(encontrado?.tickets) || 0,
    });
  }

  return dias;
}

/** Se ordena por importe: lo que sostiene el negocio es lo que mas deja. */
export function productos(resumenes) {
  const mapa = new Map();

  for (const resumen of resumenes) {
    for (const [clave, p] of Object.entries(resumen.porProducto || {})) {
      const actual = mapa.get(clave) || {
        codigoBarras: p.codigoBarras || clave,
        nombre: p.nombre,
        cantidad: 0,
        total: 0,
      };
      actual.cantidad += Number(p.cantidad) || 0;
      actual.total = redondear(actual.total + (Number(p.total) || 0));
      mapa.set(clave, actual);
    }
  }

  return [...mapa.values()].sort((a, b) => b.total - a.total);
}

export function cajeros(resumenes) {
  const mapa = new Map();

  for (const resumen of resumenes) {
    for (const [clave, c] of Object.entries(resumen.porCajero || {})) {
      const actual = mapa.get(clave) || { cajero: c.nombre || clave, tickets: 0, total: 0 };
      actual.tickets += Number(c.tickets) || 0;
      actual.total = redondear(actual.total + (Number(c.total) || 0));
      mapa.set(clave, actual);
    }
  }

  return [...mapa.values()].sort((a, b) => b.total - a.total);
}
