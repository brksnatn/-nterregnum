import { defineConfig } from 'vite'

// Auth "Redirect URLs" listesinde http://localhost:5173/** kayıtlı;
// port değişirse giriş yönlendirmesi reddedilir, bu yüzden sabit tutulur.
export default defineConfig({
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
})
