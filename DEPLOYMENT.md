# Deployment

| Branch | Environment | Vercel | Render |
| --- | --- | --- | --- |
| `staging` | Staging | Preview | `symbiosishack-server-staging` |
| `main` | Production | Production | `symbiosishack-server-production` |

Validate changes on `staging`, then merge them into `main` for production.

## Commit safeguard

A pre-commit hook (`.githooks/pre-commit`) runs the frontend production build whenever files under `client/` change, and cancels the commit if the build fails, so a broken build never reaches Vercel. Enable it once per clone:

```
git config core.hooksPath .githooks
```

## Vercel frontend

- Framework preset: Vite
- Root directory: `client`
- Production branch: `main`
- Production `VITE_API_URL`: HTTPS base URL of `symbiosishack-server-production`
- Preview `VITE_API_URL`: HTTPS base URL of `symbiosishack-server-staging`. Scope this value to `staging` if other preview branches need different settings.

Set the API base URL without `/health`. Vite embeds `VITE_API_URL` in the frontend build, so use a public URL.

## Render API

Create two Node web services from the same GitHub repository.

| Setting | Staging | Production |
| --- | --- | --- |
| Name | `symbiosishack-server-staging` | `symbiosishack-server-production` |
| Branch | `staging` | `main` |
| Root directory | `server` | `server` |
| Build command | `npm install` | `npm install` |
| Start command | `npm start` | `npm start` |
| Health check path | `/health` | `/health` |
| `NODE_ENV` | `staging` | `production` |
| `CORS_ORIGINS` | Exact Vercel staging branch URL origin | Exact Vercel production origin |

Use Render's supplied `PORT`. For multiple frontend origins, set `CORS_ORIGINS` to a comma-separated list of scheme and hostname pairs, including a port if applicable. Omit paths and trailing slashes. Use a stable Vercel branch URL for staging. To use a different preview URL, add its exact origin to the staging service.

After configuring both services, open each frontend and verify the intended routes. The historical Model B jury demo requires the local three-service setup in the demo guide. Use the Render service's `/health` endpoint to verify the API environment. Bench telemetry is enabled through the local setup in [README.md](README.md).

[Vercel environment variables](https://vercel.com/docs/environment-variables) · [Render monorepo support](https://render.com/docs/monorepo-support)
