import basicSsl from '@vitejs/plugin-basic-ssl';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * `npm run dev:phone` (mode "phone") serves the site over HTTPS on the local network, so a phone on the
 * same Wi-Fi can use its camera (QR scanning) and GPS: browsers only allow both on secure pages. The
 * certificate is self-signed, so the phone shows a warning once ("Advanced → continue").
 * The API runs on :4100; going through this server keeps the session cookie same-origin.
 */
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === 'phone' ? [basicSsl({ name: 'iwaa-dev' })] : [])],
  server: {
    port: mode === 'phone' ? 5274 : 5273,
    strictPort: true,
    host: true,
    // Lets a temporary public tunnel (e.g. cloudflared's *.trycloudflare.com) reach the dev server for a demo.
    allowedHosts: true,
    proxy: { '/api': { target: 'http://localhost:4100', changeOrigin: true, xfwd: true } },
  },
}));
