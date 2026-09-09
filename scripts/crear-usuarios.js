/**
 * Crea (o actualiza) los dos usuarios fijos del sistema.
 *
 *   npm run usuarios
 *
 * Requiere una llave de cuenta de servicio en la raiz del proyecto
 * (serviceAccountKey.json) o la variable GOOGLE_APPLICATION_CREDENTIALS.
 * Se descarga en: Consola de Firebase -> Configuracion del proyecto ->
 * Cuentas de servicio -> Generar nueva clave privada.
 *
 * El script es idempotente: se puede correr las veces que haga falta, y
 * sirve tambien para reponer una contrasena olvidada.
 */

import { readFileSync, existsSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { leerLlave } from './llave.js';
import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');

const DOMINIO = 'deliciuscondimentos.com';

/*
 * Nunca hay contrasenas escritas en el codigo: este archivo se versiona y el
 * repositorio es publico. O se pasan por variable de entorno, o se generan
 * al azar y se muestran una sola vez en la consola.
 *
 *   CLAVE_ADMIN='...' CLAVE_CAJERO='...' npm run usuarios
 */
const PALABRAS = [
  'Roble', 'Cedro', 'Maiz', 'Canela', 'Laurel', 'Almendra', 'Comino', 'Tomillo',
  'Naranja', 'Jengibre', 'Pimienta', 'Vainilla', 'Cacao', 'Romero', 'Anis', 'Nuez',
];
const SIMBOLOS = ['#', '$', '%', '&', '@', '?', '!', '+'];

/** Contrasena tecleable pero no adivinable: dos palabras, numero y simbolo. */
function generarClave() {
  let a = PALABRAS[randomInt(PALABRAS.length)];
  let b = PALABRAS[randomInt(PALABRAS.length)];
  while (b === a) b = PALABRAS[randomInt(PALABRAS.length)];

  const numero = String(randomInt(10, 100));
  const simbolo = SIMBOLOS[randomInt(SIMBOLOS.length)];
  return `${a}${simbolo}${numero}${b.toLowerCase()}`;
}

const USUARIOS = [
  {
    // Por encima del administrador: autoriza los dispositivos que pueden operar.
    correo: `programador@${DOMINIO}`,
    clave: process.env.CLAVE_PROGRAMADOR || generarClave(),
    nombre: 'Programador',
    rol: 'programador',
  },
  {
    correo: `admin@${DOMINIO}`,
    clave: process.env.CLAVE_ADMIN || generarClave(),
    nombre: 'Administrador',
    rol: 'administrador',
  },
  {
    correo: `cajero@${DOMINIO}`,
    clave: process.env.CLAVE_CAJERO || generarClave(),
    nombre: 'Cajero',
    rol: 'cajero',
  },
];

initializeApp({ credential: llave.credencial, projectId: llave.proyecto });

const auth = getAuth();
const db = getFirestore();

async function asegurarUsuario({ correo, clave, nombre, rol }) {
  let usuario;

  try {
    usuario = await auth.getUserByEmail(correo);
    await auth.updateUser(usuario.uid, { password: clave, displayName: nombre, disabled: false });
    console.log(`  ~ ${correo} ya existia: contrasena y datos actualizados.`);
  } catch (fallo) {
    if (fallo.code !== 'auth/user-not-found') throw fallo;
    usuario = await auth.createUser({
      email: correo,
      password: clave,
      displayName: nombre,
      emailVerified: true,
    });
    console.log(`  + ${correo} creado.`);
  }

  // El rol viaja en el token: las reglas de Firestore lo leen sin consultar la base.
  await auth.setCustomUserClaims(usuario.uid, { rol, nombre });

  await db.collection('usuarios').doc(usuario.uid).set(
    {
      correo,
      nombre,
      rol,
      activo: true,
      actualizadoEn: new Date(),
    },
    { merge: true }
  );

  return { correo, clave, rol, uid: usuario.uid };
}

async function principal() {
  console.log('\nCreando usuarios de El Ahorro Familiar...\n');

  const creados = [];
  for (const usuario of USUARIOS) {
    creados.push(await asegurarUsuario(usuario));
  }

  console.log('\n  Credenciales de acceso');
  console.log('  ' + '-'.repeat(58));
  for (const { correo, clave, rol } of creados) {
    console.log(`  ${rol.padEnd(15)} ${correo.padEnd(30)} ${clave}`);
  }
  console.log('  ' + '-'.repeat(58));
  console.log('\n  En la pantalla de acceso basta escribir "admin" o "cajero".');
  console.log('  Cambie estas contrasenas cuando el sistema entre en produccion.\n');
}

principal()
  .then(() => process.exit(0))
  .catch((fallo) => {
    console.error('\nFallo la creacion de usuarios:', fallo);
    process.exit(1);
  });
