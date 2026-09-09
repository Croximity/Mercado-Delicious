import { defineConfig } from 'vite';
import { fileURLToPath, URL } from 'node:url';

const pagina = (archivo) => fileURLToPath(new URL(archivo, import.meta.url));

export default defineConfig({
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: {
        login: pagina('./index.html'),
        inventario: pagina('./inventario.html'),
        cobro: pagina('./cobro.html'),
        caja: pagina('./caja.html'),
        reportes: pagina('./reportes.html'),
        dispositivo: pagina('./dispositivo.html'),
        dispositivos: pagina('./dispositivos.html'),
      },
    },
  },
  server: {
    port: 5173,
    open: '/index.html',

    /*
     * El servidor de desarrollo sirve por HTTP todo lo que hay en la raiz del
     * proyecto. Sin esto, una llave de cuenta de servicio olvidada ahi queda
     * descargable en http://localhost:5173/serviceAccountKey.json
     *
     * Es una segunda barrera: la llave deberia vivir fuera del proyecto
     * (ver scripts/llave.js). Esto cubre el descuido de volver a dejarla aqui.
     */
    fs: {
      strict: true,
      deny: [
        '**/serviceAccountKey.json',
        '**/*firebase-adminsdk*.json',
        '**/.env',
        '**/.env.*',
        '**/respaldo/**',
        '**/*.pem',
        '**/*.key',
      ],
    },
  },
});
