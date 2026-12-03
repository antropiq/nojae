/// <reference types="node" />

import react from '@vitejs/plugin-react'
import { defineConfig, type ProxyOptions } from 'vite'

// Where `/api` goes. A plain `vite`/`vite preview` run talks to a default
// `nojae` boot; the e2e harness starts FastAPI on its own port and hands this
// config that origin through `NOJAE_API_ORIGIN`, so the proxy is spelled once and
// both servers use it. Vite 8 lets `preview.proxy` fall back to `server.proxy`,
// but naming it on `preview` too is what makes the path the specs run on visible
// here instead of inherited.
const API_TARGET = process.env.NOJAE_API_ORIGIN ?? 'http://localhost:8001'

const proxy: Record<string, ProxyOptions> = {
  '/api': {
    target: API_TARGET,
    changeOrigin: true,
    secure: false,
    // The terminal's own socket lives under `/api/terminal`, so an upgrade
    // request has to reach the same server as the HTTP routes.
    ws: true,
    configure: (proxy, _options) => {
      proxy.on('error', (err, _req, _res) => {
        console.log('proxy error', err)
      })
      proxy.on('proxyReq', (_proxyReq, req, _res) => {
        console.log('Sending Request to the Target:', req.method, req.url)
      })
      proxy.on('proxyRes', (proxyRes, req, _res) => {
        console.log('Received Response from the Target:', proxyRes.statusCode, req.url)
      })
    },
  },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: { proxy },
  preview: { proxy },
})
