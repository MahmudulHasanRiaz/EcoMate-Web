import { defineConfig } from 'vitest/config'

// Minimal POS test setup (decision D7): pure auth/session logic only,
// node environment — no DOM/component tests until POS needs them.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
