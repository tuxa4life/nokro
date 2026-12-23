import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const { env } = process

// https://vite.dev/config/
export default defineConfig({
    plugins: [react()],
    server: {
        port: env.PORT ? Number(env.PORT) : 3000,
        proxy: { '/api': env.API_URL ?? 'http://127.0.0.1:3001' },
    },
    build: {
        outDir: 'build',
    },
})
