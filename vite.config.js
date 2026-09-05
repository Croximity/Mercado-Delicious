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
      },
    },
  },
  server: {
    port: 5173,
    open: '/index.html',
  },
});
