# FogRotate frontend

React and TypeScript office dashboard and student portal. See the [project README](../README.md) for the architecture and backend setup.

## Develop locally

Start the backend with `bash scripts/start_local.sh` from the repository root. In this directory run `npm ci` and `npm run dev`, then open http://localhost:5173. Vite forwards `/api` to port 3000.

Run `npm run build`, `npm run lint` and `node scripts/test-workspace.mjs` before release. `npm run preview` serves the production build with the local API proxy. PWA installation requires HTTPS or localhost. The offline screen does not cache private booking data.
