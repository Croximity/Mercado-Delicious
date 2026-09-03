// Configuracion del proyecto Firebase "mercado-delicious".
// Estas claves son publicas por diseno (viajan en el bundle del navegador);
// la seguridad real vive en firestore.rules y en las restricciones de la API key.
import { initializeApp } from 'firebase/app';
import { getAuth, browserLocalPersistence, setPersistence } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyC7EqMcb52zfE4GCk4crK-2tJFgpV_6l38',
  authDomain: 'mercado-delicious.firebaseapp.com',
  projectId: 'mercado-delicious',
  storageBucket: 'mercado-delicious.firebasestorage.app',
  messagingSenderId: '844421441082',
  appId: '1:844421441082:web:ecd218944be5814dccb703',
  measurementId: 'G-8GRWVBV9GP',
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

// La caja debe seguir logueada aunque se reinicie el navegador o se vaya la luz.
setPersistence(auth, browserLocalPersistence).catch((error) => {
  console.warn('No se pudo fijar la persistencia de sesion:', error);
});
