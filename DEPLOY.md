# Deploying CodeAlpha_VideoCollabApp

Architecture: **frontend** (React, static files) on Vercel or Netlify, **backend** (Express +
Socket.io) on Render or Railway, **database** on MongoDB Atlas. Both sites must be **https**:
browsers only allow the camera and microphone on https.

```
Browser --https--> Vercel (React)           VITE_API_URL points to the backend
Browser --https/wss--> Render (API + sockets) --> MongoDB Atlas
```

Deploy the **backend first** (you need its address for the frontend), then the frontend, then go
back and tell the backend the frontend's address (`CLIENT_URL`).

## Hosting the website at https://pixelnox.site/videocollab

The app can live in a folder of an existing website. Build it for that folder:

```bash
cd client
cp .env.production.example .env.production   # edit VITE_API_URL
npm ci && npm run build                       # creates client/dist
```

Upload the **contents of `dist`** to a folder named `videocollab` in the web root of
pixelnox.site (so `https://pixelnox.site/videocollab/index.html` exists). `dist/.htaccess` makes
links like `/videocollab/room/abc` work after a refresh on Apache / cPanel hosting. On nginx add:

```nginx
location /videocollab/ { try_files $uri $uri/ /videocollab/index.html; }
```

On the backend set `CLIENT_URL=https://pixelnox.site,https://www.pixelnox.site` (the address of
the *site*, without `/videocollab`). The login token is stored under the name `vc:token`, so it
does not clash with anything else on the same domain.

Backend on Heroku instead of Render: `server/Procfile` is included. Heroku needs the `server`
folder as the app root, so deploy it with `git subtree push --prefix server heroku main`, and
set the same variables as on Render under *Settings > Config Vars*.

## 1. MongoDB Atlas
1. Atlas > **Network Access** > Add IP Address > **Allow access from anywhere** (`0.0.0.0/0`).
   Render's free plan has no fixed IP address, so this is required. The database is still
   protected by its username and password.
2. Copy your connection string (the same `MONGO_URI` you use locally).

## 2. Backend on Render
1. Push the repo to GitHub. On render.com: **New > Web Service** > pick the repo.
2. Settings:
   - **Root Directory:** `server`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
   - Instance type: Free
   (Alternatively **New > Blueprint** uses `render.yaml` and fills these in for you.)
3. **Environment variables** (Environment tab):

   | Name | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `TRUST_PROXY` | `1` |
   | `MONGO_URI` | your Atlas connection string |
   | `JWT_SECRET` | 48+ random characters: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` (use a NEW one, not the one on your laptop) |
   | `JWT_EXPIRES_IN` | `7d` |
   | `CLIENT_URL` | leave a placeholder for now, set it in step 4 |
   | `METERED_DOMAIN` | `yourapp.metered.live` |
   | `METERED_API_KEY` | your Metered API key (the permanent one, not one that expires) |

4. Deploy. When it is live, open `https://<your-service>.onrender.com/api/health`. It should show
   `"status":"ok"` and `"database":"connected"`. Copy this address.

## 3. Frontend on Vercel
1. vercel.com > **Add New > Project** > import the same repo.
2. Settings:
   - **Root Directory:** `client`
   - Framework: Vite (detected automatically). Build `npm run build`, output `dist`.
3. **Environment variables** (they are read when the site is *built*):

   | Name | Value |
   |---|---|
   | `VITE_API_URL` | `https://<your-service>.onrender.com` (no trailing slash, no `/api`) |
   | `VITE_SOCKET_URL` | the same address (optional: it defaults to `VITE_API_URL`) |

4. Deploy. `client/vercel.json` makes links such as `/room/abc-defg-hij` work after a refresh.
   (Netlify instead: base directory `client`, build `npm run build`, publish `client/dist`;
   `client/public/_redirects` does the same job.)

## 4. Tell the backend where the frontend lives
On Render set `CLIENT_URL` to the exact address of the frontend, for example
`https://my-app.vercel.app` (no trailing slash). Several addresses can be separated with commas.
Render redeploys by itself. Without this you get CORS errors and sockets are refused.

## 5. Check it
```bash
cd server
npm run test:deploy -- https://<api>.onrender.com https://<app>.vercel.app
```
Then register and log in on the live site. For the full check (TURN list, websocket, joining a
room) log in on the live site, create a room, copy `token` from DevTools > Application > Local
Storage, and run:
```bash
npm run test:deploy -- https://<api>.onrender.com https://<app>.vercel.app <token> <roomId>
```

## Good to know
- **Free Render sleeps after ~15 minutes without traffic**, and the first request afterwards takes
  30-60 seconds. Before a demo or a recording, open `/api/health` once. To keep it awake, a free
  monitor such as UptimeRobot can ping `/api/health` every 5 minutes.
- Chat history, whiteboard strokes and who is in a room live in the server's memory, so they reset
  when the server restarts or redeploys. Accounts and rooms are in MongoDB and stay.
- Every `git push` to the connected branch redeploys both sites.
- Never put `.env` files or keys in Git. Secrets live only in the Render/Vercel dashboards.
- Railway works the same way: root directory `server`, the same environment variables, a public
  domain. Netlify likewise for the frontend.

## Troubleshooting
| Symptom | Cause | Fix |
|---|---|---|
| Red banner "This site is not connected to its server" | `VITE_API_URL` was not set before the build | Set it in Vercel, then **Redeploy** |
| "Network Error" / CORS error in the console | `CLIENT_URL` on the backend does not match the frontend address exactly | Fix `CLIENT_URL` (https, no trailing slash) |
| Login works but the room says "Connecting..." forever | Socket refused: wrong `CLIENT_URL`, or backend asleep | Fix `CLIENT_URL`; open `/api/health` to wake it |
| 404 when refreshing `/room/...` | No SPA rewrite | `client/vercel.json` / `client/public/_redirects` must be deployed |
| Camera does not start | Page is not https | Use the Vercel/Netlify https address |
| `database: disconnected` | Atlas blocks Render | Network Access > `0.0.0.0/0`; check `MONGO_URI` |
| Server exits at start: "JWT_SECRET is weak" | Production needs a long random secret | Generate one (see above) |
| Everybody gets "too many attempts" | Rate limiting sees one IP | Set `TRUST_PROXY=1` |
| Call between networks fails | No TURN | Set the `METERED_*` variables; `npm run check:turn` |
