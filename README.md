# salon-queue

Customers join a barber's queue from their phone and arrive when it's their turn.
One server runs many salons.

| Who | Page |
| --- | --- |
| Customer | `/s/<salon>` (the salon's QR code) |
| Barber | `/s/<salon>/barber` |

Owner and platform admin pages are not built yet; use the API (below).

## Run locally

Needs Node 22.13 or newer.

    npm run build
    npm start

Open http://localhost:3000/s/demo. Demo barbers: Ali 1111, Sam 2222, Ravi 3333.

## Add a salon

Log in with your `PLATFORM_PASSWORD` (locally `demo-platform-pass`):

    curl -X POST https://your-host/api/platform/login \
      -H 'content-type: application/json' -d '{"password":"YOUR_PASSWORD"}'

Then, with the `session` value from the reply:

    curl -X POST https://your-host/api/platform/salons \
      -H 'authorization: Bearer SESSION' -H 'content-type: application/json' \
      -d '{"name":"Royal Cuts","slug":"royal-cuts","timezone":"Asia/Kolkata","countryCode":"91",
           "ownerEmail":"owner@example.com","ownerPassword":"a-long-password"}'

The owner logs in at `POST /api/owner/login` and adds barbers (`POST /api/owner/barbers`
with `name`, `pin`) and services (`POST /api/owner/services` with `name`, `minutes`).

## Host it

Use any host that runs a Node app with HTTPS, WebSockets and a persistent disk.
Run **one instance only**: the queue is a SQLite file and logins are held in memory.

| Setting | Value |
| --- | --- |
| Build command | `npm run build` |
| Start command | `npm start` |
| `NODE_ENV` | `production` |
| `PLATFORM_PASSWORD` | Your admin password, at least 12 characters |
| `DB_PATH` | A file on the persistent disk, for example `/data/salon.db` |

All settings, including WhatsApp, are listed in `server/.env.example`.

- Each salon's queue resets at its own midnight.
- Print a QR code per salon that points to `https://your-host/s/<salon>`.
