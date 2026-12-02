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

Open [http://localhost:3000](http://localhost:3000). The SQLite database is created at `data/morsel.db` and included as the database deliverable. Set `ADMIN_EMAIL` before signing up if you want that email to have admin access. To configure optional settings, create a local `.env` with `PORT`, `JWT_SECRET`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, and/or `ADMIN_EMAIL`. The `.env` file is ignored by Git. Without Turso settings, local mode uses the checked-in SQLite file.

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

Vercel functions do not provide durable writable local SQLite storage. For persistent live orders, create a Turso database and set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` in your local `.env`. Run `npm run db:seed` to create the remote tables and sample menu; `data/schema.sql` is available for manual schema setup. Then configure these Vercel environment variables:

- `TURSO_DATABASE_URL` — the libSQL database URL.
- `TURSO_AUTH_TOKEN` — its access token.
- `JWT_SECRET` — a random secret of at least 32 characters.
- `ADMIN_EMAIL` — optional administrator account.

Import this repository into Vercel with the **Other** framework preset. `api/handler.js` is the Node.js function entry point; `vercel.json` rewrites the API routes to it and restores their original Express paths. Its `outputDirectory` setting publishes the frontend from `public/` at the site root. Production intentionally fails to start without persistent database credentials and a strong JWT secret rather than silently accepting ephemeral order data.
