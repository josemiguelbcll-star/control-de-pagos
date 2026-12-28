import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({ plugins: [react()], build: { target: 'es2022' }, test: { include: ['pruebas/**/*.test.ts'], hookTimeout: 90000, testTimeout: 60000 } })
