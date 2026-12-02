# Morsel

A responsive restaurant delivery app with a customer-facing menu, signup/login, a persistent shopping bag, checkout, order history, stock tracking, and protected menu management.

## What works

- Browse, search, and filter seeded restaurant dishes.
- Create an account and sign in with securely hashed passwords and expiring JWT sessions.
- Add, update, and remove dishes in the shopping bag.
- Place delivery orders; the server validates item prices and stock, saves the order and its line items, and decrements inventory in one transaction.
- First delivery is free per customer; later orders include a $2.99 delivery fee.
- View personal order history. Admin users can create, update, and remove menu items through protected API routes.
- Responsive layout for mobile, tablet, and desktop.

## Run locally

Requires Node.js 20 or newer.

```sh
npm install
npm run db:seed
npm start
```

Open [http://localhost:3000](http://localhost:3000). The SQLite database is created at `data/morsel.db` and included as the database deliverable. Set `ADMIN_EMAIL` before signing up if you want that email to have admin access. Copy `.env.example` to `.env` to configure the app; local mode uses the checked-in SQLite file by default.

## Admin API

Set `ADMIN_EMAIL` to the desired address before its first signup. Sign in and include the returned bearer token for:

- `POST /api/admin/menu` — add a menu item.
- `PATCH /api/admin/menu/:id` — update item fields.
- `DELETE /api/admin/menu/:id` — mark an item unavailable while preserving order history.

The menu API is `GET /api/menu`; signup/login are `POST /api/auth/signup` and `POST /api/auth/login`; authenticated customers create orders with `POST /api/orders` and view their orders with `GET /api/orders`.

## Tests

```sh
npm test
npm run check
```

## Deploy to Vercel

Vercel functions do not provide durable writable local SQLite storage. For persistent live orders, create a Turso database, run `npm run db:seed` against a local database first if you need the sample menu locally, then configure these Vercel environment variables:

- `TURSO_DATABASE_URL` — the libSQL database URL.
- `TURSO_AUTH_TOKEN` — its access token.
- `JWT_SECRET` — a random secret of at least 32 characters.
- `ADMIN_EMAIL` — optional administrator account.

Initialize the remote database using the statements in `data/schema.sql`, then add the sample menu using the seed script with the remote environment configured. Import this repository into Vercel with the default build settings; `vercel.json` publishes the `public` frontend and routes `/api/*` to the Node API function. Production intentionally fails to start without persistent database credentials and a strong JWT secret rather than silently accepting ephemeral order data.
