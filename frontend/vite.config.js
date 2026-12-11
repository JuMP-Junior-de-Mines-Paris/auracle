import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // En développement, /api part vers le backend FastAPI local (uvicorn app.main:app).
  server: { proxy: { '/api': 'http://localhost:8000' } },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/setupTests.js',
    // Les tests simulent Supabase, mais certains modules créent le client à
    // l'import : une adresse factice leur suffit, sans dépendre du .env local
    // (absent en CI).
    env: { VITE_SUPABASE_URL: 'https://exemple.supabase.co', VITE_SUPABASE_ANON_KEY: 'cle-de-test' },
  },
})
