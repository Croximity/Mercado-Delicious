// Fotos de producto.
//
// El proyecto esta en plan Spark, donde Cloud Storage no esta disponible sin
// tarjeta, asi que la foto se comprime en el navegador y se guarda como data
// URI dentro de Firestore.
//
// Van en su propia coleccion (no dentro del documento del producto) para que
// las listas de inventario y de cobro sigan leyendo documentos pequenos: la
// foto se pide solo cuando de verdad se va a mostrar en pantalla.
//
// Si algun dia el proyecto pasa a plan Blaze, basta reescribir guardarImagen y
// obtenerImagen para que suban a Storage y devuelvan la URL de descarga.

import { doc, getDoc, setDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { db } from './config.js';

export const COLECCION = 'imagenes';

// Un documento de Firestore no puede pasar de 1 MiB. Comprimiendo a 320 px
// una foto tipica queda entre 15 y 40 KB, muy por debajo del limite.
export const LADO_MAXIMO = 320;
export const CALIDAD = 0.72;
export const PESO_MAXIMO = 700 * 1024;

const cache = new Map();

/** Reduce y recomprime la foto a JPEG. Devuelve un data URI. */
export async function comprimirImagen(archivo, { lado = LADO_MAXIMO, calidad = CALIDAD } = {}) {
  if (!archivo.type.startsWith('image/')) {
    throw new Error('El archivo seleccionado no es una imagen.');
  }

  // 'from-image' respeta la orientacion EXIF: si no, las fotos de celular
  // salen acostadas.
  const mapa = await createImageBitmap(archivo, { imageOrientation: 'from-image' });

  const escala = Math.min(1, lado / Math.max(mapa.width, mapa.height));
  const ancho = Math.round(mapa.width * escala);
  const alto = Math.round(mapa.height * escala);

  const lienzo = document.createElement('canvas');
  lienzo.width = ancho;
  lienzo.height = alto;

  const pincel = lienzo.getContext('2d');
  // Fondo blanco: los PNG con transparencia quedarian negros al pasar a JPEG.
  pincel.fillStyle = '#ffffff';
  pincel.fillRect(0, 0, ancho, alto);
  pincel.drawImage(mapa, 0, 0, ancho, alto);
  mapa.close();

  const datos = lienzo.toDataURL('image/jpeg', calidad);

  if (datos.length > PESO_MAXIMO) {
    throw new Error('La imagen es demasiado pesada aun despues de comprimirla.');
  }

  return datos;
}

export async function guardarImagen(codigo, datos) {
  await setDoc(doc(db, COLECCION, codigo), { datos, actualizadoEn: serverTimestamp() });
  cache.set(codigo, datos);
}

export async function eliminarImagen(codigo) {
  await deleteDoc(doc(db, COLECCION, codigo));
  cache.set(codigo, null);
}

/** Devuelve el data URI, o null si el producto no tiene foto. */
export async function obtenerImagen(codigo) {
  if (cache.has(codigo)) return cache.get(codigo);

  try {
    const instantanea = await getDoc(doc(db, COLECCION, codigo));
    const datos = instantanea.exists() ? instantanea.data().datos : null;
    cache.set(codigo, datos);
    return datos;
  } catch (error) {
    console.warn(`No se pudo leer la imagen de ${codigo}:`, error);
    return null;
  }
}

export function olvidarImagen(codigo) {
  cache.delete(codigo);
}

/**
 * Carga la foto en un <img> solo cuando entra en pantalla.
 * Evita traerse cientos de imagenes de golpe al abrir la caja.
 */
const observador = new IntersectionObserver(
  (entradas) => {
    for (const entrada of entradas) {
      if (!entrada.isIntersecting) continue;
      const img = entrada.target;
      observador.unobserve(img);
      obtenerImagen(img.dataset.codigo).then((datos) => {
        if (datos) {
          img.src = datos;
          img.classList.add('con-foto');
        }
      });
    }
  },
  { rootMargin: '200px' }
);

export function cargarCuandoSeVea(img) {
  if (!img?.dataset.codigo) return;
  const enCache = cache.get(img.dataset.codigo);
  if (enCache) {
    img.src = enCache;
    img.classList.add('con-foto');
    return;
  }
  observador.observe(img);
}
