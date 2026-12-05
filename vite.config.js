import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { validateSupabaseConfig } from './src/lib/supabaseConfig.js'

export default defineConfig(({ mode }) => {
  const settings = loadEnv(mode, process.cwd(), 'VITE_SUPABASE_')
  const simulator = loadEnv(mode, process.cwd(), 'VITE_ERENTAL_SELF_SERVICE_SANDBOX')
  return {
    plugins: [react()],
    // Emit the validated public settings or a static error. Automatic VITE_
    // injection would expose raw settings even if the client rejected them.
    envDir: false,
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('/node_modules/@supabase/')) return 'supabase'
            if (/\/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) return 'react'
          },
        },
      },
    },
    define: {
      __ERENTAL_SELF_SERVICE_SANDBOX__: JSON.stringify(simulator.VITE_ERENTAL_SELF_SERVICE_SANDBOX === 'true'),
      __ERENTAL_SUPABASE_CONFIG__: JSON.stringify(
        validateSupabaseConfig(settings),
      ),
    },
  }
})
