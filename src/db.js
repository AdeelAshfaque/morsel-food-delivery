const path = require("node:path");
const fs = require("node:fs");
const { createClient } = require("@libsql/client");

function createDatabase() {
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;

  if (url && authToken) {
    return createClient({ url, authToken });
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN for persistent production storage.");
  }

  const localPath = process.env.MORSEL_DB_PATH || path.join(__dirname, "..", "data", "morsel.db");
  fs.mkdirSync(path.dirname(localPath), { recursive: true });
  return createClient({ url: `file:${localPath}` });
}

const db = createDatabase();

async function initializeDatabase(database = db) {
  await database.execute("PRAGMA foreign_keys = ON");
  await database.batch([
    `CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'customer',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS menu_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
      image_url TEXT NOT NULL,
      restaurant TEXT NOT NULL,
      rating REAL NOT NULL DEFAULT 4.8,
      prep_minutes INTEGER NOT NULL DEFAULT 25,
      inventory INTEGER NOT NULL DEFAULT 50 CHECK (inventory >= 0),
      is_available INTEGER NOT NULL DEFAULT 1
    )`,
    `CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id),
      guest_email TEXT,
      guest_tracking_hash TEXT UNIQUE,
      customer_name TEXT NOT NULL,
      address TEXT NOT NULL,
      phone TEXT NOT NULL,
      subtotal_cents INTEGER NOT NULL,
      delivery_cents INTEGER NOT NULL,
      total_cents INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'received',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      menu_item_id INTEGER NOT NULL REFERENCES menu_items(id),
      item_name TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      price_cents INTEGER NOT NULL
    )`
  ], "write");

  const migration = await database.transaction("write");
  try {
    const orderColumns = await migration.execute("PRAGMA table_info(orders)");
    const hasGuestFields = orderColumns.rows.some(column => column.name === "guest_email") &&
      orderColumns.rows.some(column => column.name === "guest_tracking_hash");
    const userIdColumn = orderColumns.rows.find(column => column.name === "user_id");
    if (!hasGuestFields || Number(userIdColumn?.notnull) === 1) {
      const copyOrders = hasGuestFields
        ? `INSERT INTO orders_new (id, user_id, guest_email, guest_tracking_hash, customer_name, address, phone, subtotal_cents, delivery_cents, total_cents, status, created_at)
           SELECT id, user_id, guest_email, guest_tracking_hash, customer_name, address, phone, subtotal_cents, delivery_cents, total_cents, status, created_at FROM orders`
        : `INSERT INTO orders_new (id, user_id, customer_name, address, phone, subtotal_cents, delivery_cents, total_cents, status, created_at)
           SELECT id, user_id, customer_name, address, phone, subtotal_cents, delivery_cents, total_cents, status, created_at FROM orders`;
      const statements = [
        `CREATE TABLE orders_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER REFERENCES users(id),
          guest_email TEXT,
          guest_tracking_hash TEXT UNIQUE,
          customer_name TEXT NOT NULL,
          address TEXT NOT NULL,
          phone TEXT NOT NULL,
          subtotal_cents INTEGER NOT NULL,
          delivery_cents INTEGER NOT NULL,
          total_cents INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'received',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
        copyOrders,
        `CREATE TABLE order_items_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          order_id INTEGER NOT NULL REFERENCES orders_new(id) ON DELETE CASCADE,
          menu_item_id INTEGER NOT NULL REFERENCES menu_items(id),
          item_name TEXT NOT NULL,
          quantity INTEGER NOT NULL CHECK (quantity > 0),
          price_cents INTEGER NOT NULL
        )`,
        "INSERT INTO order_items_new SELECT * FROM order_items",
        "DROP TABLE order_items",
        "DROP TABLE orders",
        "ALTER TABLE orders_new RENAME TO orders",
        "ALTER TABLE order_items_new RENAME TO order_items"
      ];
      for (const statement of statements) await migration.execute(statement);
    }
    await migration.commit();
  } catch (error) {
    await migration.rollback();
    throw error;
  }
}

module.exports = { db, initializeDatabase };
