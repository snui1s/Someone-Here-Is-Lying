import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  // Installed agent skills under .claude ship their own tests.
  // Many tests play hundreds of whole ten-player games each, which takes a while on a busy machine.
  // More files at once only slow each other down, until single tests run out of time.
  test: { include: ['src/**/*.test.{ts,tsx}'], testTimeout: 120_000, maxWorkers: 4 },
})
