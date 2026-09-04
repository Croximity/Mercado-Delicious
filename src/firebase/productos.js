import {
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp,
  addDoc,
  increment,
  Timestamp,
} from 'firebase/firestore';
import { db } from './config.js';

export const COLECCION = 'productos';

export const UNIDADES = ['Unidad', 'Libra', 'Kilo', 'Litro', 'Galon', 'Paquete', 'Caja', 'Docena'];

export const CATEGORIAS = [
  'Abarrotes',
  'Bebidas',
  'Lacteos',
  'Carnes y embutidos',
  'Frutas y verduras',
  'Panaderia',
  'Limpieza',
  'Higiene personal',
  'Golosinas',
  'Otros',
];

// El codigo de barras es el ID del documento: la lectora encuentra el producto
// con una sola lectura directa, sin consultas ni indices de por medio.
export function normalizarCodigo(codigo) {
  return String(codigo || '').trim().replace(/\s+/g, '');
}

// Para producto a granel o sin codigo impreso generamos uno interno.
export function generarCodigoInterno() {
  const aleatorio = Math.floor(Math.random() * 100000).toString().padStart(5, '0');
  return `INT${Date.now().toString().slice(-7)}${aleatorio}`;
}

export function referenciaProducto(codigo) {
  return doc(db, COLECCION, normalizarCodigo(codigo));
}

export async function obtenerProducto(codigo) {
  const instantanea = await getDoc(referenciaProducto(codigo));
  return instantanea.exists() ? { codigoBarras: instantanea.id, ...instantanea.data() } : null;
}

export async function existeProducto(codigo) {
  const instantanea = await getDoc(referenciaProducto(codigo));
  return instantanea.exists();
}

export async function crearProducto(datos, sesion) {
  const codigo = normalizarCodigo(datos.codigoBarras);
  if (!codigo) throw new Error('El codigo de barras es obligatorio.');
  if (await existeProducto(codigo)) {
    throw new Error(`Ya existe un producto con el codigo ${codigo}.`);
  }

  await setDoc(referenciaProducto(codigo), {
    ...limpiar(datos),
    creadoEn: serverTimestamp(),
    creadoPor: sesion.correo,
    actualizadoEn: serverTimestamp(),
    actualizadoPor: sesion.correo,
  });

  await registrarMovimiento({
    codigoBarras: codigo,
    tipo: 'alta',
    cantidad: Number(datos.existencia) || 0,
    nota: 'Producto registrado',
  }, sesion);

  return codigo;
}

export async function actualizarProducto(codigo, datos, sesion) {
  await updateDoc(referenciaProducto(codigo), {
    ...limpiar(datos),
    actualizadoEn: serverTimestamp(),
    actualizadoPor: sesion.correo,
  });
}

export async function eliminarProducto(codigo) {
  await deleteDoc(referenciaProducto(codigo));
}

// Entradas y salidas de bodega. Usa increment() para que dos cajas
// que mueven el mismo producto a la vez no se pisen entre si.
export async function ajustarExistencia(codigo, cantidad, sesion, nota = '') {
  const delta = Number(cantidad);
  if (!Number.isFinite(delta) || delta === 0) {
    throw new Error('La cantidad del ajuste debe ser distinta de cero.');
  }

  await updateDoc(referenciaProducto(codigo), {
    existencia: increment(delta),
    actualizadoEn: serverTimestamp(),
    actualizadoPor: sesion.correo,
  });

  await registrarMovimiento({
    codigoBarras: codigo,
    tipo: delta > 0 ? 'entrada' : 'salida',
    cantidad: Math.abs(delta),
    nota,
  }, sesion);
}

/*
 * Meses que se conserva la bitacora de inventario. Firestore borra solo los
 * documentos cuyo campo `expiraEn` ya paso (politica TTL configurada en el
 * proyecto). Dieciocho meses cubre un cierre anual completo con margen: una
 * entrada de enero sigue disponible durante la revision del enero siguiente.
 *
 * Ojo: esto vale para la bitacora de existencias, NO para las ventas. Los
 * tickets son respaldo fiscal y no llevan vencimiento.
 */
export const MESES_BITACORA = 18;

function vencimientoBitacora() {
  const fecha = new Date();
  fecha.setMonth(fecha.getMonth() + MESES_BITACORA);
  return Timestamp.fromDate(fecha);
}

export function registrarMovimiento(movimiento, sesion) {
  return addDoc(collection(db, 'movimientos'), {
    ...movimiento,
    usuarioUid: sesion.uid,
    usuarioCorreo: sesion.correo,
    fecha: serverTimestamp(),
    expiraEn: vencimientoBitacora(),
  });
}

// Escucha en vivo: si el administrador da de alta un producto en la bodega,
// la caja lo ve aparecer sin recargar la pagina.
export function escucharProductos(alCambiar, alFallar) {
  const consulta = query(collection(db, COLECCION), orderBy('nombre'));
  return onSnapshot(
    consulta,
    (instantanea) => {
      alCambiar(instantanea.docs.map((d) => ({ codigoBarras: d.id, ...d.data() })));
    },
    alFallar
  );
}

const CAMPOS_NUMERICOS = ['precioCompra', 'precioVenta', 'existencia', 'impuesto'];

function limpiar(datos) {
  const salida = {
    nombre: String(datos.nombre || '').trim(),
    descripcion: String(datos.descripcion || '').trim(),
    categoria: datos.categoria || 'Otros',
    unidad: datos.unidad || 'Unidad',
    activo: datos.activo !== false,
  };

  for (const campo of CAMPOS_NUMERICOS) {
    const valor = Number(datos[campo]);
    salida[campo] = Number.isFinite(valor) ? valor : 0;
  }

  // El codigo de barras es el ID: no se guarda tambien como campo.
  return salida;
}

// Sin stock minimo por producto: un umbral unico para todo el negocio.
export const UMBRAL_ESCASO = 5;

export function estaAgotado(producto) {
  return Number(producto.existencia) <= 0;
}

export function estaEscaso(producto) {
  const existencia = Number(producto.existencia);
  return existencia > 0 && existencia <= UMBRAL_ESCASO;
}

export function margen(producto) {
  const compra = Number(producto.precioCompra) || 0;
  const venta = Number(producto.precioVenta) || 0;
  if (!compra) return null;
  return ((venta - compra) / compra) * 100;
}
