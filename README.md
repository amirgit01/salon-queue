# salon-queue

Customers join a barber's queue from their phone and arrive when it's their turn.
One server runs many salons.

| Who | Page |
| --- | --- |
| Customer | `/s/<salon>` (the salon's QR code) |
| Barber | `/s/<salon>/barber` |
| Salon owner | `/s/<salon>/admin` |
| You (platform admin) | `/platform` |

## Run locally

Needs Node 22.13 or newer.

    npm run build
    npm start

Open http://localhost:3000/s/demo. Demo barbers: Ali 1111, Sam 2222, Ravi 3333.

## Add a salon

1. Open `/platform` and log in with your `PLATFORM_PASSWORD` (locally `demo-platform-pass`).
2. Create the salon with its owner's email and password, and send those to the owner.
3. The owner opens `/s/<salon>/admin`, adds barbers and services, and copies the customer link.

The local demo salon's owner is `owner@demo.test` / `demo-owner-pass`.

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

## Sample for Vercel

`npm run build:demo --prefix client` builds `client/dist-demo`, a static sample with no server.
The app runs in the visitor's browser and opens on a side-by-side customer and barber view.
Devices don't share data and no messages are sent, so it is not for real use.

Run `npm run build` once first, then run `npx vercel --prod` inside `client/dist-demo`.
