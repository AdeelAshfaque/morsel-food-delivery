const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { createClient } = require("@libsql/client");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "morsel-test-"));
process.env.MORSEL_DB_PATH = path.join(tempDir, "test.db");
process.env.JWT_SECRET = "test-only-secret-that-is-long-enough-to-sign";
process.env.ADMIN_EMAIL = "owner@morsel.test";

const app = require("../app");
const vercelHandler = require("../api/handler");
const ready = app.locals.ready;
const { db, initializeDatabase } = require("../src/db");
let server;
let vercelServer;
let baseUrl;
let vercelBaseUrl;

before(async () => {
  await ready;
  await db.execute({
    sql: `INSERT INTO menu_items (name, description, category, price_cents, image_url, restaurant, inventory)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: ["Test burger", "A test dish", "Burgers", 1200, "https://example.test/burger.jpg", "Test Kitchen", 3]
  });
  server = app.listen(0);
  await new Promise(resolve => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  vercelServer = http.createServer(vercelHandler).listen(0);
  await new Promise(resolve => vercelServer.once("listening", resolve));
  vercelBaseUrl = `http://127.0.0.1:${vercelServer.address().port}`;
});

after(async () => {
  await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => vercelServer.close(resolve));
  await db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("legacy order tables migrate without losing orders or line items", async () => {
  const legacyDb = createClient({ url: `file:${path.join(tempDir, "legacy.db")}` });
  try {
    await legacyDb.batch([
      `CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'customer',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE menu_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT NOT NULL,
        category TEXT NOT NULL, price_cents INTEGER NOT NULL, image_url TEXT NOT NULL,
        restaurant TEXT NOT NULL, rating REAL NOT NULL DEFAULT 4.8,
        prep_minutes INTEGER NOT NULL DEFAULT 25, inventory INTEGER NOT NULL DEFAULT 50,
        is_available INTEGER NOT NULL DEFAULT 1
      )`,
      `CREATE TABLE orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
        customer_name TEXT NOT NULL, address TEXT NOT NULL, phone TEXT NOT NULL,
        subtotal_cents INTEGER NOT NULL, delivery_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'received', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        menu_item_id INTEGER NOT NULL REFERENCES menu_items(id), item_name TEXT NOT NULL,
        quantity INTEGER NOT NULL CHECK (quantity > 0), price_cents INTEGER NOT NULL
      )`,
      "INSERT INTO users (name, email, password_hash) VALUES ('Legacy User', 'legacy@morsel.test', 'hash')",
      "INSERT INTO menu_items (name, description, category, price_cents, image_url, restaurant) VALUES ('Legacy Dish', 'Old order item', 'Bowls', 1000, 'https://example.test/legacy.jpg', 'Legacy Kitchen')",
      "INSERT INTO orders (user_id, customer_name, address, phone, subtotal_cents, delivery_cents, total_cents) VALUES (1, 'Legacy User', '123 Legacy Street', '555-0101', 1000, 0, 1000)",
      "INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, price_cents) VALUES (1, 1, 'Legacy Dish', 1, 1000)"
    ], "write");

    await initializeDatabase(legacyDb);
    const userIdColumn = (await legacyDb.execute("PRAGMA table_info(orders)")).rows.find(column => column.name === "user_id");
    const migratedOrder = await legacyDb.execute("SELECT id, user_id FROM orders WHERE id = 1");
    const migratedItems = await legacyDb.execute("SELECT COUNT(*) AS count FROM order_items WHERE order_id = 1");
    assert.equal(Number(userIdColumn.notnull), 0);
    assert.equal(Number(migratedOrder.rows[0].user_id), 1);
    assert.equal(Number(migratedItems.rows[0].count), 1);

    await legacyDb.execute({
      sql: `INSERT INTO orders (user_id, guest_email, guest_tracking_hash, customer_name, address, phone, subtotal_cents, delivery_cents, total_cents)
            VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: ["guest@morsel.test", "hash", "Guest User", "456 Guest Street", "555-0102", 1000, 299, 1299]
    });
    await legacyDb.execute({
      sql: "INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, price_cents) VALUES (2, 1, 'Legacy Dish', 1, 1000)"
    });
  } finally {
    await legacyDb.close();
  }
});

test("Vercel function restores the API path and preserves query parameters", async () => {
  const response = await fetch(`${vercelBaseUrl}/api/handler?__morsel_path=menu&search=Test`);
  assert.equal(response.status, 200);
  const menu = await response.json();
  assert.equal(menu.length, 1);
  assert.equal(menu[0].name, "Test burger");
});

test("signup, order checkout, stock decrement, and order history work together", async () => {
  const signupResponse = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Test Customer", email: "customer@morsel.test", password: "password123" })
  });
  assert.equal(signupResponse.status, 201);
  const session = await signupResponse.json();
  assert.equal(session.user.email, "customer@morsel.test");

  const menuResponse = await fetch(`${baseUrl}/api/menu`);
  assert.equal(menuResponse.status, 200);
  assert.equal((await menuResponse.json()).length, 1);

  const missingGuestEmail = await fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: [{ id: 1, quantity: 1 }], address: "123 Test Street", phone: "555-0101", customerName: "Test Customer" })
  });
  assert.equal(missingGuestEmail.status, 400);
  const unauthorizedHistory = await fetch(`${baseUrl}/api/orders`);
  assert.equal(unauthorizedHistory.status, 401);

  const orderResponse = await fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ items: [{ id: 1, quantity: 2 }], address: "123 Test Street, Brooklyn", phone: "555-0101", customerName: "Test Customer" })
  });
  assert.equal(orderResponse.status, 201);
  const { order } = await orderResponse.json();
  assert.equal(order.subtotal_cents, 2400);
  assert.equal(order.delivery_cents, 0);
  assert.equal(order.total_cents, 2400);

  const stock = await db.execute("SELECT inventory FROM menu_items WHERE id = 1");
  assert.equal(Number(stock.rows[0].inventory), 1);
  const historyResponse = await fetch(`${baseUrl}/api/orders`, { headers: { Authorization: `Bearer ${session.token}` } });
  const history = await historyResponse.json();
  assert.equal(history.length, 1);
  assert.equal(history[0].items[0].quantity, 2);
});

test("repeat checkout charges delivery and inventory limits reject excess orders", async () => {
  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "customer@morsel.test", password: "password123" })
  });
  const session = await loginResponse.json();
  const secondOrderResponse = await fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ items: [{ id: 1, quantity: 1 }], address: "123 Test Street, Brooklyn", phone: "555-0101", customerName: "Test Customer" })
  });
  assert.equal(secondOrderResponse.status, 201);
  assert.equal((await secondOrderResponse.json()).order.delivery_cents, 299);

  const response = await fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ items: [{ id: 1, quantity: 1 }], address: "123 Test Street, Brooklyn", phone: "555-0101", customerName: "Test Customer" })
  });
  assert.equal(response.status, 409);
  const history = await fetch(`${baseUrl}/api/orders`, { headers: { Authorization: `Bearer ${session.token}` } });
  assert.equal((await history.json()).length, 2);
});

test("admin menu endpoints create, update, and remove items", async () => {
  const signupResponse = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Morsel Owner", email: "owner@morsel.test", password: "admin-password-123" })
  });
  const session = await signupResponse.json();
  assert.equal(session.user.role, "admin");

  const menuList = await fetch(`${baseUrl}/api/admin/menu`, {
    headers: { Authorization: `Bearer ${session.token}` }
  });
  assert.equal(menuList.status, 200);

  const created = await fetch(`${baseUrl}/api/admin/menu`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({
      name: "New Soup",
      description: "Seasonal soup with herbs",
      category: "Bowls",
      price_cents: 950,
      image_url: "https://example.test/soup.jpg",
      restaurant: "Test Kitchen",
      inventory: 7
    })
  });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const updatedMenuList = await fetch(`${baseUrl}/api/admin/menu`, {
    headers: { Authorization: `Bearer ${session.token}` }
  });
  assert.equal((await updatedMenuList.json()).some(item => Number(item.id) === id), true);

  const customerResponse = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Order Customer", email: "order-customer@morsel.test", password: "password123" })
  });
  const customer = await customerResponse.json();
  const orderResponse = await fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${customer.token}` },
    body: JSON.stringify({
      items: [{ id, quantity: 2 }],
      address: "123 Test Street, Brooklyn",
      phone: "555-0101",
      customerName: "Order Customer"
    })
  });
  assert.equal(orderResponse.status, 201);
  const { order } = await orderResponse.json();

  const missingStatus = await fetch(`${baseUrl}/api/admin/orders/${order.id}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({})
  });
  assert.equal(missingStatus.status, 400);
  const movedToPreparing = await fetch(`${vercelBaseUrl}/api/handler?__morsel_path=admin/orders/${order.id}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ status: "preparing" })
  });
  assert.equal(movedToPreparing.status, 200);
  const movedToDelivery = await fetch(`${baseUrl}/api/admin/orders/${order.id}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ status: "on_the_way" })
  });
  assert.equal(movedToDelivery.status, 200);
  const delivered = await fetch(`${baseUrl}/api/admin/orders/${order.id}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ status: "delivered" })
  });
  assert.equal(delivered.status, 200);
  const invalidTransition = await fetch(`${baseUrl}/api/admin/orders/${order.id}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ status: "cancelled" })
  });
  assert.equal(invalidTransition.status, 409);

  const cancelOrderResponse = await fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${customer.token}` },
    body: JSON.stringify({
      items: [{ id, quantity: 3 }],
      address: "123 Test Street, Brooklyn",
      phone: "555-0101",
      customerName: "Order Customer"
    })
  });
  assert.equal(cancelOrderResponse.status, 201);
  const { order: cancelOrder } = await cancelOrderResponse.json();
  const cancelled = await fetch(`${baseUrl}/api/admin/orders/${cancelOrder.id}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ status: "cancelled" })
  });
  assert.equal(cancelled.status, 200);
  const restoredStock = await db.execute({ sql: "SELECT inventory FROM menu_items WHERE id = ?", args: [id] });
  assert.equal(Number(restoredStock.rows[0].inventory), 5);

  const updated = await fetch(`${baseUrl}/api/admin/menu/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ price_cents: 1050, inventory: 5 })
  });
  assert.equal(updated.status, 200);

  const removed = await fetch(`${baseUrl}/api/admin/menu/${id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${session.token}` }
  });
  assert.equal(removed.status, 204);
  const menu = await fetch(`${baseUrl}/api/menu`);
  assert.equal((await menu.json()).some(item => Number(item.id) === id), false);
});

test("guest checkout works without an account and returns private order tracking", async () => {
  const dish = await db.execute({
    sql: `INSERT INTO menu_items (name, description, category, price_cents, image_url, restaurant, inventory)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: ["Guest Checkout Dish", "A test dish for guests", "Bowls", 1000, "https://example.test/guest.jpg", "Guest Kitchen", 4]
  });
  const dishId = Number(dish.lastInsertRowid);
  const response = await fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "guest@morsel.test",
      customerName: "Guest Customer",
      address: "123 Guest Street, Brooklyn",
      phone: "555-0103",
      items: [{ id: dishId, quantity: 2 }]
    })
  });
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(typeof result.tracking_token, "string");
  assert.equal(result.order.delivery_cents, 299);

  const invalidSession = await fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer invalid-token" },
    body: JSON.stringify({
      email: "guest@morsel.test",
      customerName: "Guest Customer",
      address: "123 Guest Street, Brooklyn",
      phone: "555-0103",
      items: [{ id: dishId, quantity: 1 }]
    })
  });
  assert.equal(invalidSession.status, 401);

  const emptySession = await fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "" },
    body: JSON.stringify({
      email: "guest@morsel.test",
      customerName: "Guest Customer",
      address: "123 Guest Street, Brooklyn",
      phone: "555-0103",
      items: [{ id: dishId, quantity: 1 }]
    })
  });
  assert.equal(emptySession.status, 401);

  const accountHistory = await fetch(`${baseUrl}/api/orders`);
  assert.equal(accountHistory.status, 401);
  const tracking = await fetch(`${vercelBaseUrl}/api/handler?__morsel_path=orders/track/${result.tracking_token}`);
  assert.equal(tracking.status, 200);
  const trackedOrder = (await tracking.json()).order;
  assert.equal(trackedOrder.id, result.order.id);
  assert.equal(trackedOrder.items[0].item_name, "Guest Checkout Dish");
  assert.equal("address" in trackedOrder, false);

  const invalidTracking = await fetch(`${baseUrl}/api/orders/track/not-a-valid-token`);
  assert.equal(invalidTracking.status, 404);
  const inventory = await db.execute({ sql: "SELECT inventory FROM menu_items WHERE id = ?", args: [dishId] });
  assert.equal(Number(inventory.rows[0].inventory), 2);

  const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "owner@morsel.test", password: "admin-password-123" })
  });
  const admin = await adminLogin.json();
  const adminOrders = await fetch(`${baseUrl}/api/orders`, {
    headers: { Authorization: `Bearer ${admin.token}` }
  });
  const guestOrder = (await adminOrders.json()).find(order => Number(order.id) === Number(result.order.id));
  assert.equal(guestOrder.email, "guest@morsel.test");
});
