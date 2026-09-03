// Configuracion del proyecto Firebase "delicius-condimentos".
// Estas claves son publicas por diseno (viajan en el bundle del navegador);
// la seguridad real vive en firestore.rules y en las restricciones de la API key.
import { initializeApp } from 'firebase/app';
import { getAuth, browserLocalPersistence, setPersistence } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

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
export const db = getFirestore(app);

// La caja debe seguir logueada aunque se reinicie el navegador o se vaya la luz.
setPersistence(auth, browserLocalPersistence).catch((error) => {
  console.warn('No se pudo fijar la persistencia de sesion:', error);
});
