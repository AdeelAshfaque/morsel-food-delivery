const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "morsel-test-"));
process.env.MORSEL_DB_PATH = path.join(tempDir, "test.db");
process.env.JWT_SECRET = "test-only-secret-that-is-long-enough-to-sign";
process.env.ADMIN_EMAIL = "owner@morsel.test";

const app = require("../app");
const ready = app.locals.ready;
const { db } = require("../src/db");
let server;
let baseUrl;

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
});

after(async () => {
  await new Promise(resolve => server.close(resolve));
  await db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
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

  const unauthorized = await fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: [{ id: 1, quantity: 1 }], address: "123 Test Street", phone: "555-0101", customerName: "Test Customer" })
  });
  assert.equal(unauthorized.status, 401);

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
