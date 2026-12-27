# Deployment

The database runs on Supabase, the API and MCP server on Render ([`render.yaml`](render.yaml)), and the web app on Vercel ([`apps/web/vercel.json`](apps/web/vercel.json)). GitHub Actions ([`ci.yml`](.github/workflows/ci.yml)) runs lint, type checks, tests and a build on every push to `main`; Render deploys only after it passes.

## 1. Push to GitHub

Create an empty public repository, then run this in the project folder:

```bash
git init -b main
git add .
git status --short
```

Check that the list has no `.env` or `.env.local` file, then continue:

```bash
git commit -m "Initial commit"
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```

## 2. Prepare the database

In Supabase, open **Connect** and copy the **Session pooler** string (`...pooler.supabase.com:5432`). Do not use the direct `db.<ref>.supabase.co` string: it is IPv6-only by default and may not be reachable from Render.

If this database is not set up yet, put that string in `apps/api/.env` and run `pnpm db:migrate`, then `pnpm seed`. Skip this if you already did it for local development with the same database.

## 3. Deploy the API and MCP server on Render

1. Choose **New > Blueprint** and select the repository. Render reads `render.yaml`.
2. Fill in the values it asks for:
   - `DATABASE_URL`: the session pooler string.
   - `CORS_ORIGIN`: `http://localhost:3000` for now. Step 5 replaces it.
3. When it is live, open `https://<api>/health`. It should show `"db":"connected"`.

`JWT_SECRET` is generated for you. Do not set `EVAL_TOKEN_SECRET` or `ALLOWED_HOSTS` while the project is being judged: the first blocks the public test-token endpoint, and a wrong value in the second makes `/mcp` answer 403.

The free plan sleeps after 15 idle minutes and takes about a minute to wake. To prevent that, the API requests its own `/ping` every 10 minutes (`apps/api/src/services/keepAlive.ts`). This uses about 744 of the 750 free instance hours Render gives a workspace each month, so do not run a second free service in the same workspace. The free plan can still restart the API at any time; a paid plan is safer during judging.

## 4. Deploy the web app on Vercel

1. Import the repository and set **Root Directory** to `apps/web`.
2. Add these environment variables before the first build:

| Variable | Value |
| :--- | :--- |
| `NEXT_PUBLIC_API_URL` | `https://<api>` (no trailing slash) |
| `MCP_SERVER_URL` | `https://<api>/mcp` |
| `GOOGLE_GENERATIVE_AI_API_KEY` | your Gemini key |

`NEXT_PUBLIC_API_URL` is built into the app, so redeploy after changing it. Model names are optional; see [`apps/web/.env.example`](apps/web/.env.example).

## 5. Connect them

In Render, set `CORS_ORIGIN` to the Vercel URL (`https://<web>.vercel.app`, no trailing slash) and let the API redeploy. Without this, sign-up and login fail in the browser.

## 6. Check the live site

1. Sign up on the web app, order something, and watch the tracker update.
2. Run the MCP evals against the live server. This creates test users and orders, and overwrites `evals/results/mcp-latest.*`:

   ```bash
   # macOS / Linux / Git Bash
   API_URL=https://<api> pnpm eval:mcp
   ```

   ```powershell
   # Windows PowerShell
   $env:API_URL = "https://<api>"; pnpm eval:mcp
   ```

3. Fill in the Live URLs table in the [README](README.md#live-urls) and push.
