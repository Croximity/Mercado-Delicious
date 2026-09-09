// Autorizacion de dispositivos.
//
// Cada navegador donde se abre el sistema se identifica con un id propio,
// guardado en su almacenamiento local. La primera vez queda como solicitud
// pendiente y no puede operar hasta que el programador lo apruebe desde su
// cuenta.
//
// El programador queda exento de esta comprobacion a proposito: si tambien
// necesitara aprobacion, nadie podria aprobar el primer dispositivo.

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
} from 'firebase/firestore';
import { db } from './config.js';

export const COLECCION = 'dispositivos';
const CLAVE_ID = 'mercado.dispositivo.id';

/**
 * Id de este navegador. Se crea una vez y sobrevive a recargas y reinicios.
 *
 * Si el navegador bloquea el almacenamiento (modo privado), se cae a un id de
 * sesion: el dispositivo pedira aprobacion cada vez, que es el comportamiento
 * prudente para una ventana que no deja rastro.
 */
export function idDispositivo() {
  try {
    let id = localStorage.getItem(CLAVE_ID);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(CLAVE_ID, id);
    }
    return id;
  } catch {
    return `temporal-${crypto.randomUUID()}`;
  }
}

/** Version corta para que el usuario se la dicte al programador. */
export function codigoCorto(id = idDispositivo()) {
  return id.replace(/-/g, '').slice(0, 6).toUpperCase();
}

function describirNavegador() {
  const ua = navigator.userAgent;
  const navegador =
    /Edg\//.test(ua) ? 'Edge' :
    /Chrome\//.test(ua) ? 'Chrome' :
    /Firefox\//.test(ua) ? 'Firefox' :
    /Safari\//.test(ua) ? 'Safari' : 'Navegador';

  const sistema =
    /Windows/.test(ua) ? 'Windows' :
    /Android/.test(ua) ? 'Android' :
    /iPhone|iPad/.test(ua) ? 'iOS' :
    /Mac OS/.test(ua) ? 'Mac' :
    /Linux/.test(ua) ? 'Linux' : 'Sistema desconocido';

  return `${navegador} en ${sistema}`;
}

export function referencia(id = idDispositivo()) {
  return doc(db, COLECCION, id);
}

/**
 * Estado del dispositivo actual. Si nunca pidio permiso, lo solicita.
 * Devuelve { aprobado, pendiente, datos }.
 */
export async function estadoDelDispositivo(sesion) {
  const id = idDispositivo();
  const ref = referencia(id);
  const instantanea = await getDoc(ref);

  if (!instantanea.exists()) {
    await setDoc(ref, {
      aprobado: false,
      navegador: describirNavegador(),
      solicitadoEn: serverTimestamp(),
      solicitadoPorUid: sesion.uid,
      solicitadoPorCorreo: sesion.correo,
      solicitadoPorNombre: sesion.nombre,
      solicitadoConRol: sesion.rol,
    });
    return { id, aprobado: false, pendiente: true, datos: null };
  }

  const datos = instantanea.data();
  return { id, aprobado: datos.aprobado === true, pendiente: !datos.aprobado, datos };
}

/** Marca de vida, para que el programador vea cual se usa y cual quedo muerto. */
export function marcarAcceso(sesion) {
  return updateDoc(referencia(), {
    ultimoAccesoEn: serverTimestamp(),
    ultimoAccesoPor: sesion.nombre,
  }).catch(() => {});
}

/** Avisa en cuanto cambia la aprobacion, para que la pantalla de espera avance sola. */
export function escucharDispositivo(alCambiar, alFallar) {
  return onSnapshot(
    referencia(),
    (d) => alCambiar(d.exists() ? { id: d.id, ...d.data() } : null),
    alFallar
  );
}

// ------------------------------------------------- gestion del programador

export function escucharDispositivos(alCambiar, alFallar) {
  const consulta = query(collection(db, COLECCION), orderBy('solicitadoEn', 'desc'));
  return onSnapshot(
    consulta,
    (s) => alCambiar(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
    alFallar
  );
}

export function aprobarDispositivo(id, nombre, sesion) {
  return updateDoc(doc(db, COLECCION, id), {
    aprobado: true,
    nombre: String(nombre || '').trim(),
    aprobadoEn: serverTimestamp(),
    aprobadoPor: sesion.nombre,
  });
}

export function revocarDispositivo(id, sesion) {
  return updateDoc(doc(db, COLECCION, id), {
    aprobado: false,
    revocadoEn: serverTimestamp(),
    revocadoPor: sesion.nombre,
  });
}

export function olvidarDispositivo(id) {
  return deleteDoc(doc(db, COLECCION, id));
}
