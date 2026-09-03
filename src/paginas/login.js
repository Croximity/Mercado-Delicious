import '../firebase/config.js';
import { iniciarSesion, obtenerSesion, mensajeDeError } from '../firebase/auth.js';
import { protegerPagina, paginaInicial } from '../util/guardia.js';

const formulario = document.getElementById('formulario-acceso');
const campoUsuario = document.getElementById('usuario');
const campoClave = document.getElementById('clave');
const botonEntrar = document.getElementById('boton-entrar');
const botonVer = document.getElementById('ver-clave');
const cajaError = document.getElementById('mensaje-error');

// Si ya hay sesion abierta, no tiene sentido pedir la contrasena otra vez.
protegerPagina({ requiereSesion: false });

// La guardia devuelve aqui con ?sinrol=1 a las cuentas sin rol asignado.
if (new URLSearchParams(window.location.search).has('sinrol')) {
  mostrarError(
    'Esta cuenta no tiene un rol asignado y no puede operar el sistema. ' +
      'Solicite al administrador que la registre.'
  );
}

botonVer.addEventListener('click', () => {
  const oculta = campoClave.type === 'password';
  campoClave.type = oculta ? 'text' : 'password';
  botonVer.textContent = oculta ? 'Ocultar' : 'Ver';
  botonVer.setAttribute('aria-label', oculta ? 'Ocultar contrasena' : 'Mostrar contrasena');
  campoClave.focus();
});

function mostrarError(mensaje) {
  cajaError.textContent = mensaje;
  cajaError.classList.add('visible');
}

function limpiarError() {
  cajaError.classList.remove('visible');
}

[campoUsuario, campoClave].forEach((campo) => campo.addEventListener('input', limpiarError));

formulario.addEventListener('submit', async (evento) => {
  evento.preventDefault();
  limpiarError();

  const usuario = campoUsuario.value.trim();
  const clave = campoClave.value;

  if (!usuario) {
    mostrarError('Escriba su usuario.');
    campoUsuario.focus();
    return;
  }
  if (!clave) {
    mostrarError('Escriba su contrasena.');
    campoClave.focus();
    return;
  }

  botonEntrar.disabled = true;
  botonEntrar.classList.add('cargando');

  try {
    const cuenta = await iniciarSesion(usuario, clave);
    const datos = await obtenerSesion(cuenta);
    window.location.replace(paginaInicial(datos.rol));
  } catch (error) {
    console.error('Fallo el inicio de sesion:', error);
    mostrarError(mensajeDeError(error));
    campoClave.value = '';
    campoClave.focus();
    botonEntrar.disabled = false;
    botonEntrar.classList.remove('cargando');
  }
});
