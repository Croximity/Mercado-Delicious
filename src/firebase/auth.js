import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from './config.js';

// Si el usuario escribe solo "admin" o "cajero" completamos el dominio,
// para que en la caja no tengan que teclear el correo completo.
export const DOMINIO = 'deliciuscondimentos.com';

export function normalizarCorreo(entrada) {
  const valor = String(entrada || '').trim().toLowerCase();
  if (!valor) return '';
  return valor.includes('@') ? valor : `${valor}@${DOMINIO}`;
}

export async function iniciarSesion(usuario, clave) {
  const correo = normalizarCorreo(usuario);
  const credencial = await signInWithEmailAndPassword(auth, correo, clave);
  return credencial.user;
}

export function cerrarSesion() {
  return signOut(auth);
}

// El rol viaja como custom claim. Si por algo no esta, caemos al doc usuarios/{uid}.
export async function obtenerSesion(usuario, { refrescar = false } = {}) {
  let token = await usuario.getIdTokenResult(refrescar);
  let rol = token.claims.rol || null;
  let nombre = token.claims.nombre || null;

  // El rol se asigna del lado del servidor: un token emitido antes de esa
  // asignacion no lo trae. Antes de darlo por perdido forzamos una renovacion,
  // porque sin rol las reglas de Firestore niegan todo.
  if (!rol) {
    token = await usuario.getIdTokenResult(true);
    rol = token.claims.rol || null;
    nombre = nombre || token.claims.nombre || null;
  }

  if (!rol || !nombre) {
    try {
      const perfil = await getDoc(doc(db, 'usuarios', usuario.uid));
      if (perfil.exists()) {
        rol = rol || perfil.data().rol || null;
        nombre = nombre || perfil.data().nombre || null;
      }
    } catch (error) {
      console.warn('No se pudo leer el perfil del usuario:', error);
    }
  }

  return {
    uid: usuario.uid,
    correo: usuario.email,
    nombre: nombre || usuario.email.split('@')[0],
    rol,
    esAdministrador: rol === 'administrador',
  };
}

export function observarAutenticacion(callback) {
  return onAuthStateChanged(auth, callback);
}

// Mensajes de Firebase traducidos para que el cajero entienda que paso.
const MENSAJES = {
  'auth/invalid-email': 'El usuario no tiene un formato valido.',
  'auth/user-disabled': 'Este usuario esta deshabilitado. Consulte al administrador.',
  'auth/user-not-found': 'Usuario o contrasena incorrectos.',
  'auth/wrong-password': 'Usuario o contrasena incorrectos.',
  'auth/invalid-credential': 'Usuario o contrasena incorrectos.',
  'auth/too-many-requests': 'Demasiados intentos fallidos. Espere un momento e intente de nuevo.',
  'auth/network-request-failed': 'Sin conexion a internet. Verifique la red.',
  'auth/operation-not-allowed': 'El metodo correo/contrasena no esta habilitado en Firebase.',
};

export function mensajeDeError(error) {
  return MENSAJES[error?.code] || 'No se pudo iniciar sesion. Intente nuevamente.';
}
