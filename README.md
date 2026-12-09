# SymbiosisHack

A Vite + React frontend in `client/` and a Node + Express API in `server/`.

## Run locally

Use Node.js 22.12 or later. Copy each `.env.example` to `.env` in the same directory.

In the first terminal, start the API.

```sh
cd server
npm ci
npm start
```

In the second terminal, start the frontend.

```sh
cd client
npm ci
npm run dev
```

Open <http://localhost:5173>. The page should display `API environment: development`. The API listens on port 5000 and serves the same health response at `/` and `/health`.

Keep local values in ignored `.env` files. Commit only example files with non-sensitive values. See [Deployment](DEPLOYMENT.md) for the branch and service settings.
