# ERP modules

Reusable ERP modules (`modules/<name>`, published as `@erp/<name>`) plus a Next.js demo site at the root (`app/`).

- To add or change a module, follow [docs/module-guide.md](docs/module-guide.md). It has the rules, a template that compiles, the six demo-site files to touch, and the test commands. Read it instead of exploring the repo.
- Look at one similar module for patterns: `modules/warehouse` (status flow, numbers, locking) or `modules/notifications` (simple, with ports).
- The site wiring lives in `app/_lib/`: `erp.ts` (services and routes), `catalog.ts`, `guides.ts`, `scenarios.ts`, `screens.ts`. The UI kit is `modules/ui` (`@erp/ui`).
- Checks: `npx tsc --noEmit -p .`, `npx vitest run`, `npm run build`. If every test fails at `describe()` reading 'config', run `rm -rf node_modules/.vite node_modules/.vitest-cache node_modules/.vite-temp`.
- Files are CRLF. There is no Python here; script with Node.
- Never commit `.env*`. Commit, push and deploy (`vercel deploy --prod --yes`) only when asked.
