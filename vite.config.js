import { copyFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

// GitHub Pages proje sitesi: https://brksnatn.github.io/-nterregnum/
// `base` yalnızca üretim derlemesinde (npm run build) repo yoluna ayarlanır;
// yerelde (npm run dev) kök "/" kalır.
const PAGES_BASE = '/-nterregnum/'

// GitHub Pages bilinmeyen yollarda 404.html sunar; index.html'in kopyası olursa
// uygulama yine yüklenir (sayfa yenilemelerinde 404 sayfası görünmez).
const copyIndexTo404 = () => {
  let outDir
  return {
    name: 'copy-index-to-404',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      copyFileSync(resolve(outDir, 'index.html'), resolve(outDir, '404.html'))
    },
  }
}

// Auth "Redirect URLs" listesinde http://localhost:5173/** kayıtlı;
// port değişirse giriş yönlendirmesi reddedilir, bu yüzden sabit tutulur.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? PAGES_BASE : '/',
  plugins: [copyIndexTo404()],
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
}))
