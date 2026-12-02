# Morsel

A responsive restaurant delivery app with a customer-facing menu, signup/login, a persistent shopping bag, checkout, order history, stock tracking, and protected menu management.

## What works

- Browse, search, and filter seeded restaurant dishes.
- Create an account and sign in with securely hashed passwords and expiring JWT sessions.
- Add, update, and remove dishes in the shopping bag.
- Place delivery orders with or without an account; the server validates prices and stock, saves orders and line items, and decrements inventory in one transaction.
- Guests receive a private tracking token; signed-in customers can view their full order history.
- Guest tracking links can be copied and reopened later; email notifications are not configured.
- First member delivery is free; guest and later deliveries include a $2.99 delivery fee.
- View personal order history with an order-progress timeline. Admins get a dashboard to create, edit, hide, or restore dishes, update inventory, and move orders through kitchen, delivery, and completion states.
- Cancelled orders return their reserved inventory automatically; invalid status transitions are rejected.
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

Set `ADMIN_EMAIL` to the desired address before its first signup. That account sees **Manage store** in the account menu. The protected admin API includes:

- `GET /api/admin/menu` — list all menu items, including hidden items.
- `POST /api/admin/menu` — add a menu item.
- `PATCH /api/admin/menu/:id` — update item fields.
- `DELETE /api/admin/menu/:id` — mark an item unavailable while preserving order history.
- `PATCH /api/admin/orders/:id/status` — advance orders from `received` to `preparing`, `on_the_way`, and `delivered`; orders can be cancelled while `received` or `preparing`.

The menu API is `GET /api/menu`; signup/login are `POST /api/auth/signup` and `POST /api/auth/login`; anyone can create an order with `POST /api/orders` (guests provide an email and receive a private `tracking_token`); `GET /api/orders` returns signed-in order history and `GET /api/orders/track/:token` tracks a guest order.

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
