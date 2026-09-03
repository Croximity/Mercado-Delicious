// Avisos flotantes. En una caja el mensaje tiene que verse sin quitar la vista
// del cliente, por eso son grandes y con color fuerte.

let contenedor = null;

function obtenerContenedor() {
  if (!contenedor) {
    contenedor = document.createElement('div');
    contenedor.className = 'avisos';
    document.body.appendChild(contenedor);
  }
  return contenedor;
}

export function avisar(mensaje, tipo = 'info', duracion = 3500) {
  const aviso = document.createElement('div');
  aviso.className = `aviso aviso--${tipo}`;
  aviso.setAttribute('role', tipo === 'error' ? 'alert' : 'status');
  aviso.textContent = mensaje;
  obtenerContenedor().appendChild(aviso);

  setTimeout(() => {
    aviso.classList.add('aviso--saliendo');
    setTimeout(() => aviso.remove(), 250);
  }, duracion);

  return aviso;
}

export const exito = (mensaje) => avisar(mensaje, 'exito');
export const error = (mensaje) => avisar(mensaje, 'error', 5000);
export const advertencia = (mensaje) => avisar(mensaje, 'advertencia', 4500);

/** Confirmacion modal simple (Promise<boolean>). */
export function confirmar(titulo, detalle = '', textoAceptar = 'Aceptar') {
  return new Promise((resolver) => {
    const fondo = document.createElement('div');
    fondo.className = 'modal-fondo';
    fondo.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <h3 class="modal__titulo"></h3>
        <p class="modal__detalle"></p>
        <div class="modal__acciones">
          <button type="button" class="boton boton--suave" data-accion="cancelar">Cancelar</button>
          <button type="button" class="boton boton--peligro" data-accion="aceptar"></button>
        </div>
      </div>`;

    fondo.querySelector('.modal__titulo').textContent = titulo;
    fondo.querySelector('.modal__detalle').textContent = detalle;
    fondo.querySelector('[data-accion="aceptar"]').textContent = textoAceptar;

    const cerrar = (respuesta) => {
      fondo.remove();
      document.removeEventListener('keydown', alTeclear);
      resolver(respuesta);
    };

    const alTeclear = (evento) => {
      if (evento.key === 'Escape') cerrar(false);
    };

    fondo.addEventListener('click', (evento) => {
      const accion = evento.target.dataset.accion;
      if (accion === 'aceptar') cerrar(true);
      if (accion === 'cancelar' || evento.target === fondo) cerrar(false);
    });

    document.addEventListener('keydown', alTeclear);
    document.body.appendChild(fondo);
    fondo.querySelector('[data-accion="aceptar"]').focus();
  });
}
