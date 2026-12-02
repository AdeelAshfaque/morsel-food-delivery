const path = require("node:path");
const crypto = require("node:crypto");
const express = require("express");
const { db, initializeDatabase } = require("./src/db");
const { createToken, hashPassword, optionalAuth, requireAdmin, requireAuth, verifyPassword } = require("./src/auth");

const app = express();
const ready = initializeDatabase();
const deliveryFeeCents = 299;
const orderStatusTransitions = {
  received: ["preparing", "cancelled"],
  preparing: ["on_the_way", "cancelled"],
  on_the_way: ["delivered"],
  delivered: [],
  cancelled: []
};

app.disable("x-powered-by");
app.use(express.json({ limit: "32kb" }));
app.use("/api", async (_request, _response, next) => {
  try {
    await ready;
    next();
  } catch (error) {
    next(error);
  }
});

app.get("/api/health", (_request, response) => response.json({ status: "ok" }));

app.get("/api/menu", async (request, response, next) => {
  try {
    const category = request.query.category;
    const search = String(request.query.search || "").trim();
    const conditions = ["is_available = 1"];
    const args = [];

    if (category && category !== "All") {
      conditions.push("category = ?");
      args.push(category);
    }
    if (search) {
      conditions.push("(name LIKE ? OR description LIKE ? OR restaurant LIKE ?)");
      const term = `%${search}%`;
      args.push(term, term, term);
    }

    const result = await db.execute({
      sql: `SELECT id, name, description, category, price_cents, image_url, restaurant, rating, prep_minutes, inventory
            FROM menu_items WHERE ${conditions.join(" AND ")} ORDER BY id`,
      args
    });
    response.json(result.rows);
  } catch (error) {
    next(error);
  }
});

app.get("/api/admin/menu", requireAuth, requireAdmin, async (_request, response, next) => {
  try {
    const result = await db.execute("SELECT * FROM menu_items ORDER BY id");
    response.json(result.rows);
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/signup", async (request, response, next) => {
  try {
    const name = String(request.body.name || "").trim();
    const email = String(request.body.email || "").trim().toLowerCase();
    const password = String(request.body.password || "");
    if (name.length < 2 || name.length > 80 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8 || password.length > 128) {
      return response.status(400).json({ error: "Enter a name, valid email, and password with at least 8 characters." });
    }

    const role = process.env.ADMIN_EMAIL?.toLowerCase() === email ? "admin" : "customer";
    const result = await db.execute({
      sql: "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)",
      args: [name, email, hashPassword(password), role]
    });
    const user = { id: Number(result.lastInsertRowid), name, email, role };
    response.status(201).json({ token: createToken(user), user });
  } catch (error) {
    if (String(error.message).includes("UNIQUE constraint failed")) {
      return response.status(409).json({ error: "An account with this email already exists." });
    }
    next(error);
  }
});

app.post("/api/auth/login", async (request, response, next) => {
  try {
    const email = String(request.body.email || "").trim().toLowerCase();
    const password = String(request.body.password || "");
    const result = await db.execute({ sql: "SELECT * FROM users WHERE email = ?", args: [email] });
    const userRecord = result.rows[0];
    if (!userRecord || !verifyPassword(password, userRecord.password_hash)) {
      return response.status(401).json({ error: "Email or password is incorrect." });
    }
    const user = { id: Number(userRecord.id), name: userRecord.name, email: userRecord.email, role: userRecord.role };
    response.json({ token: createToken(user), user });
  } catch (error) {
    next(error);
  }
});

app.get("/api/auth/me", requireAuth, (request, response) => {
  response.json({ user: request.user });
});

app.post("/api/orders", optionalAuth, async (request, response, next) => {
  try {
    const body = request.body || {};
    const { items, address, phone, customerName } = body;
    const guestEmail = request.user ? null : String(body.email || "").trim().toLowerCase();
    if (!Array.isArray(items) || items.length === 0 || items.length > 30) {
      return response.status(400).json({ error: "Add between 1 and 30 menu items to your order." });
    }
    if (typeof address !== "string" || address.trim().length < 8 || address.trim().length > 300) {
      return response.status(400).json({ error: "Enter a delivery address between 8 and 300 characters." });
    }
    if (typeof phone !== "string" || phone.trim().length < 7 || phone.trim().length > 30) {
      return response.status(400).json({ error: "Enter a valid phone number." });
    }
    if (typeof customerName !== "string" || customerName.trim().length < 2 || customerName.trim().length > 80) {
      return response.status(400).json({ error: "Enter the name for this delivery." });
    }
    if (!request.user && (guestEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmail))) {
      return response.status(400).json({ error: "Enter a valid email address." });
    }

    const quantities = new Map();
    for (const item of items) {
      const id = Number(item.id);
      const quantity = Number(item.quantity);
      if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 20) {
        return response.status(400).json({ error: "One or more order quantities are invalid." });
      }
      quantities.set(id, (quantities.get(id) || 0) + quantity);
    }
    if ([...quantities.values()].some(quantity => quantity > 20)) {
      return response.status(400).json({ error: "You can order up to 20 of each item." });
    }

    const trackingToken = request.user ? null : crypto.randomBytes(32).toString("base64url");
    const trackingHash = trackingToken
      ? crypto.createHash("sha256").update(trackingToken).digest("hex")
      : null;
    const transaction = await db.transaction("write");
    try {
      let subtotal = 0;
      const orderItems = [];
      for (const [id, quantity] of quantities) {
        const found = await transaction.execute({ sql: "SELECT * FROM menu_items WHERE id = ? AND is_available = 1", args: [id] });
        const menuItem = found.rows[0];
        if (!menuItem || Number(menuItem.inventory) < quantity) {
          throw Object.assign(new Error(`"${menuItem?.name || "An item"}" is no longer available in that quantity.`), { status: 409 });
        }
        subtotal += Number(menuItem.price_cents) * quantity;
        orderItems.push({ ...menuItem, quantity, priceCents: Number(menuItem.price_cents) });
      }

      const actualDeliveryCents = request.user
        ? Number((await transaction.execute({
          sql: "SELECT COUNT(*) AS count FROM orders WHERE user_id = ?",
          args: [Number(request.user.sub)]
        })).rows[0].count) === 0 ? 0 : deliveryFeeCents
        : deliveryFeeCents;
      const order = await transaction.execute({
        sql: `INSERT INTO orders (user_id, guest_email, guest_tracking_hash, customer_name, address, phone, subtotal_cents, delivery_cents, total_cents)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [request.user ? Number(request.user.sub) : null, guestEmail, trackingHash, customerName.trim(), address.trim(), phone.trim(), subtotal, actualDeliveryCents, subtotal + actualDeliveryCents]
      });
      const orderId = Number(order.lastInsertRowid);
      for (const item of orderItems) {
        await transaction.execute({
          sql: "INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, price_cents) VALUES (?, ?, ?, ?, ?)",
          args: [orderId, Number(item.id), item.name, item.quantity, item.priceCents]
        });
        await transaction.execute({
          sql: "UPDATE menu_items SET inventory = inventory - ? WHERE id = ? AND inventory >= ?",
          args: [item.quantity, Number(item.id), item.quantity]
        });
      }
      await transaction.commit();
      response.status(201).json({
        order: { id: orderId, subtotal_cents: subtotal, delivery_cents: actualDeliveryCents, total_cents: subtotal + actualDeliveryCents, status: "received" },
        ...(trackingToken ? { tracking_token: trackingToken } : {})
      });
    } catch (error) {
      await transaction.rollback();
      if (error.status) return response.status(error.status).json({ error: error.message });
      throw error;
    }
  } catch (error) {
    next(error);
  }
});

app.get("/api/orders/track/:token", async (request, response, next) => {
  try {
    response.set("Cache-Control", "no-store");
    const trackingHash = crypto.createHash("sha256").update(request.params.token).digest("hex");
    const found = await db.execute({
      sql: "SELECT id, customer_name, status, subtotal_cents, delivery_cents, total_cents, created_at FROM orders WHERE guest_tracking_hash = ?",
      args: [trackingHash]
    });
    const order = found.rows[0];
    if (!order) return response.status(404).json({ error: "That tracking link is invalid or has expired." });
    const items = await db.execute({
      sql: "SELECT item_name, quantity, price_cents FROM order_items WHERE order_id = ?",
      args: [Number(order.id)]
    });
    response.json({ order: { ...order, items: items.rows } });
  } catch (error) {
    next(error);
  }
});

app.get("/api/orders", requireAuth, async (request, response, next) => {
  try {
    const isAdmin = request.user.role === "admin";
    const orders = await db.execute({
      sql: `SELECT o.*, COALESCE(u.email, o.guest_email) AS email FROM orders o LEFT JOIN users u ON u.id = o.user_id
            ${isAdmin ? "" : "WHERE o.user_id = ?"} ORDER BY o.id DESC`,
      args: isAdmin ? [] : [Number(request.user.sub)]
    });
    const orderIds = orders.rows.map(order => Number(order.id));
    if (orderIds.length === 0) return response.json([]);
    const items = await db.execute({
      sql: `SELECT order_id, item_name, quantity, price_cents FROM order_items WHERE order_id IN (${orderIds.map(() => "?").join(",")})`,
      args: orderIds
    });
    response.json(orders.rows.map(order => ({ ...order, items: items.rows.filter(item => Number(item.order_id) === Number(order.id)) })));
  } catch (error) {
    next(error);
  }
});

app.patch("/api/admin/orders/:id/status", requireAuth, requireAdmin, async (request, response, next) => {
  const nextStatus = request.body?.status;
  if (!Object.hasOwn(orderStatusTransitions, nextStatus)) {
    return response.status(400).json({ error: "Choose a valid order status." });
  }

  const transaction = await db.transaction("write");
  try {
    const found = await transaction.execute({
      sql: "SELECT status FROM orders WHERE id = ?",
      args: [Number(request.params.id)]
    });
    const currentStatus = found.rows[0]?.status;
    if (!currentStatus) {
      await transaction.rollback();
      return response.status(404).json({ error: "Order not found." });
    }
    if (!orderStatusTransitions[currentStatus]?.includes(nextStatus)) {
      await transaction.rollback();
      return response.status(409).json({ error: `Order cannot move from ${currentStatus} to ${nextStatus}.` });
    }

    if (nextStatus === "cancelled") {
      const items = await transaction.execute({
        sql: "SELECT menu_item_id, quantity FROM order_items WHERE order_id = ?",
        args: [Number(request.params.id)]
      });
      for (const item of items.rows) {
        await transaction.execute({
          sql: "UPDATE menu_items SET inventory = inventory + ? WHERE id = ?",
          args: [Number(item.quantity), Number(item.menu_item_id)]
        });
      }
    }

    await transaction.execute({
      sql: "UPDATE orders SET status = ? WHERE id = ?",
      args: [nextStatus, Number(request.params.id)]
    });
    await transaction.commit();
    response.json({ id: Number(request.params.id), status: nextStatus });
  } catch (error) {
    await transaction.rollback();
    next(error);
  }
});

app.post("/api/admin/menu", requireAuth, requireAdmin, async (request, response, next) => {
  try {
    const { name, description, category, price_cents, image_url, restaurant, inventory } = request.body;
    if (![name, description, category, image_url, restaurant].every(value => typeof value === "string" && value.trim()) ||
        !Number.isSafeInteger(Number(price_cents)) || Number(price_cents) < 0 ||
        !Number.isSafeInteger(Number(inventory)) || Number(inventory) < 0) {
      return response.status(400).json({ error: "Provide valid item details, price in cents, and inventory." });
    }
    const result = await db.execute({
      sql: `INSERT INTO menu_items (name, description, category, price_cents, image_url, restaurant, inventory)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [name.trim(), description.trim(), category.trim(), Number(price_cents), image_url.trim(), restaurant.trim(), Number(inventory)]
    });
    response.status(201).json({ id: Number(result.lastInsertRowid) });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/admin/menu/:id", requireAuth, requireAdmin, async (request, response, next) => {
  try {
    const fields = {
      name: "name",
      description: "description",
      category: "category",
      price_cents: "price_cents",
      image_url: "image_url",
      restaurant: "restaurant",
      inventory: "inventory",
      is_available: "is_available"
    };
    const updates = Object.entries(request.body).filter(([field]) => fields[field]);
    if (!updates.length) return response.status(400).json({ error: "Provide at least one valid field to update." });
    const values = updates.map(([field, value]) => {
      if (["price_cents", "inventory", "is_available"].includes(field)) {
        const number = Number(value);
        if (!Number.isSafeInteger(number) || number < 0 || (field === "is_available" && number > 1)) {
          throw Object.assign(new Error(`${field} must be a non-negative integer.`), { status: 400 });
        }
        return number;
      }
      if (typeof value !== "string" || !value.trim()) throw Object.assign(new Error(`${field} must be a non-empty string.`), { status: 400 });
      return value.trim();
    });
    const result = await db.execute({
      sql: `UPDATE menu_items SET ${updates.map(([field]) => `${fields[field]} = ?`).join(", ")} WHERE id = ?`,
      args: [...values, Number(request.params.id)]
    });
    if (Number(result.rowsAffected) === 0) return response.status(404).json({ error: "Menu item not found." });
    response.json({ updated: true });
  } catch (error) {
    if (error.status) return response.status(error.status).json({ error: error.message });
    next(error);
  }
});

app.delete("/api/admin/menu/:id", requireAuth, requireAdmin, async (request, response, next) => {
  try {
    const result = await db.execute({ sql: "UPDATE menu_items SET is_available = 0 WHERE id = ?", args: [Number(request.params.id)] });
    if (Number(result.rowsAffected) === 0) return response.status(404).json({ error: "Menu item not found." });
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.use(express.static(path.join(__dirname, "public")));
app.use((error, _request, response, _next) => {
  console.error(error);
  response.status(error.status || 500).json({ error: error.status ? error.message : "Something went wrong. Please try again." });
});

app.locals.ready = ready;

module.exports = app;
