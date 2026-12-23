# salon-queue

Customers join a barber's queue from their phone and arrive when it's their turn.
Customer page: `/`. Barber page: `/barber`.

## Run locally

Needs Node 22.13 or newer.

    npm run build
    npm start

Open http://localhost:3000. Demo barbers: Ali 1111, Sam 2222, Ravi 3333.

## Host it

Use any host that runs a Node app with HTTPS, WebSockets and a persistent disk.
Run **one instance only**: the queue is a SQLite file and barber logins are held in memory.

| Setting | Value |
| --- | --- |
| Build command | `npm run build` |
| Start command | `npm start` |
| `NODE_ENV` | `production` |
| `BARBERS` | `Name:PIN,Name:PIN` |
| `TZ` | The salon's time zone, for example `Asia/Kolkata` |
| `DB_PATH` | A file on the persistent disk, for example `/data/salon.db` |

All settings, including WhatsApp, are listed in `server/.env.example`.

- The queue resets at midnight in `TZ`.
- To change barbers or PINs, edit `BARBERS` and restart. A name removed from the list is switched off.
- Print a QR code that points to your HTTPS address.

## Sample for Vercel

`npm run build:demo --prefix client` builds `client/dist-demo`, a static sample with no server.
The queue runs in the visitor's browser: open `/demo` to see customer and barber side by side.
Devices don't share data and no messages are sent, so it is not for real use.

Run `npm run build` once first, then deploy the folder with `npx vercel --prod` from inside it.
