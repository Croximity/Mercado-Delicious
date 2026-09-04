// Configuracion del proyecto Firebase "delicius-condimentos".
// Estas claves son publicas por diseno (viajan en el bundle del navegador);
// la seguridad real vive en firestore.rules y en las restricciones de la API key.
import { initializeApp } from 'firebase/app';
import { getAuth, browserLocalPersistence, setPersistence } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyAEVWNlClFQ1Y-80yDYKxk12jc3q_gRJUQ',
  authDomain: 'delicius-condimentos.firebaseapp.com',
  projectId: 'delicius-condimentos',
  storageBucket: 'delicius-condimentos.firebasestorage.app',
  messagingSenderId: '942285624602',
  appId: '1:942285624602:web:fd72d6c1b13b81b4f208a3',
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
/*
 * Cache persistente en IndexedDB. Hace dos cosas que importan en una tienda:
 *
 * 1. Las consultas se sirven del disco y Firestore solo cobra los documentos
 *    que cambiaron desde la ultima vez. Sin esto, cada recarga volvia a leer
 *    el catalogo entero, que es lo que revienta la cuota con muchos productos.
 *
 * 2. La caja sigue funcionando sin internet: se cobra igual, las escrituras
 *    quedan en cola y se sincronizan solas cuando vuelve la conexion.
 *
 * El gestor multipestana permite tener inventario y cobro abiertos a la vez
 * compartiendo la misma cache.
 */
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

// La caja debe seguir logueada aunque se reinicie el navegador o se vaya la luz.
setPersistence(auth, browserLocalPersistence).catch((error) => {
  console.warn('No se pudo fijar la persistencia de sesion:', error);
});
