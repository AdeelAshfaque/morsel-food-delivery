const CATEGORIES = ["All", "Burgers", "Pizza", "Bowls", "Asian", "Desserts", "Drinks"];
const CART_KEY = "morsel-cart";
const SESSION_KEY = "morsel-session";
const GUEST_TRACKING_KEY = "morsel-guest-tracking";
const ORDER_STATUSES = ["received", "preparing", "on_the_way", "delivered", "cancelled"];
const STATUS_TRANSITIONS = {
  received: ["preparing", "cancelled"],
  preparing: ["on_the_way", "cancelled"],
  on_the_way: ["delivered"],
  delivered: [],
  cancelled: []
};
const money = cents => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

let menuItems = [];
let adminMenuItems = [];
let selectedCategory = "All";
let searchValue = "";
let firstOrderFree = false;
let toastTimeout;

const getCart = () => {
  try { return JSON.parse(localStorage.getItem(CART_KEY) || "[]"); } catch { return []; }
};
const saveCart = cart => {
  localStorage.setItem(CART_KEY, JSON.stringify(cart));
  renderCart();
};
const getSession = () => {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch { return null; }
};
const saveSession = session => {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  $("#account-label").textContent = session.user.name.split(" ")[0];
};
const $ = selector => document.querySelector(selector);
const api = async (url, options = {}) => {
  const session = getSession();
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(session?.token ? { Authorization: `Bearer ${session.token}` } : {}),
      ...options.headers
    }
  });
  const data = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    if (response.status === 401 && session) {
      localStorage.removeItem(SESSION_KEY);
      $("#account-label").textContent = "Sign in";
    }
    throw new Error(data?.error || "That didn't work. Please try again.");
  }
  return data;
};

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.remove("visible"), 2800);
}

function renderCategories() {
  $("#category-list").innerHTML = CATEGORIES.map(category =>
    `<button class="category-chip ${category === selectedCategory ? "active" : ""}" data-category="${escapeHtml(category)}">${category === "All" ? '<span class="category-icon">✳</span>' : ""}${escapeHtml(category)}</button>`
  ).join("");
}

function renderMenu() {
  const filtered = menuItems.filter(item =>
    (selectedCategory === "All" || item.category === selectedCategory) &&
    (!searchValue || `${item.name} ${item.description} ${item.restaurant}`.toLowerCase().includes(searchValue.toLowerCase()))
  );
  const grid = $("#menu-grid");
  if (!filtered.length) {
    grid.innerHTML = `<div class="empty-menu"><span>⌕</span><h3>No bites found just yet</h3><p>Try a different search or category.</p></div>`;
    return;
  }
  grid.innerHTML = filtered.map((item, index) => `
    <article class="dish-card" style="--card-delay:${Math.min(index, 7) * 55}ms">
      <div class="dish-image"><img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.name)}" loading="lazy"><span class="dish-time">◷ ${Number(item.prep_minutes)} min</span><button class="add-button" data-add="${item.id}" aria-label="Add ${escapeHtml(item.name)} to your bag" ${Number(item.inventory) < 1 ? "disabled" : ""}>${Number(item.inventory) < 1 ? "×" : "+"}</button></div>
      <div class="dish-info"><div class="dish-topline"><span class="restaurant-name">${escapeHtml(item.restaurant)}</span><span class="dish-rating">★ ${Number(item.rating).toFixed(1)}</span></div><h3>${escapeHtml(item.name)}</h3><p>${escapeHtml(item.description)}</p><div class="dish-bottom"><strong>${money(item.price_cents)}</strong><span>${Number(item.inventory) < 1 ? "Sold out" : Number(item.inventory) < 6 ? "Almost gone" : "Ready to order"}</span></div></div>
    </article>`).join("");
  updateAddButtons();
}

function updateAddButtons() {
  document.querySelectorAll(".add-button[data-add]").forEach(button => {
    const item = menuItems.find(dish => Number(dish.id) === Number(button.dataset.add));
    if (!item) return;
    const quantity = getCart().find(entry => Number(entry.id) === Number(item.id))?.quantity || 0;
    const maxQuantity = Math.min(20, Number(item.inventory));
    button.disabled = maxQuantity < 1 || quantity >= maxQuantity;
    button.textContent = Number(item.inventory) < 1 ? "×" : quantity >= maxQuantity ? "✓" : "+";
    button.setAttribute("aria-label", button.disabled
      ? `${item.name} ${Number(item.inventory) < 1 ? "is sold out" : "is already at the maximum quantity in your bag"}`
      : `Add ${item.name} to your bag`);
  });
}

function renderCart() {
  const cart = getCart();
  const count = cart.reduce((total, item) => total + item.quantity, 0);
  $("#cart-count").textContent = count;
  $("#drawer-count").textContent = count ? `(${count})` : "";
  updateAddButtons();
  const items = $("#cart-items");
  if (!cart.length) {
    items.innerHTML = `<div class="cart-empty"><span>♡</span><h3>Your bag's feeling light</h3><p>Let's find something delicious to fill it.</p><button class="dark-button" id="browse-menu">Browse the menu <span>→</span></button></div>`;
    $("#cart-footer").innerHTML = "";
    $("#browse-menu")?.addEventListener("click", closeCart);
    return;
  }
  items.innerHTML = cart.map(item => `
    <article class="cart-line"><img src="${escapeHtml(item.image_url)}" alt=""><div class="cart-line-info"><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.restaurant)}</small><b>${money(item.price_cents * item.quantity)}</b><div class="quantity-control"><button data-quantity="${item.id}" data-change="-1" aria-label="Remove one ${escapeHtml(item.name)}">−</button><span>${item.quantity}</span><button data-quantity="${item.id}" data-change="1" aria-label="Add one ${escapeHtml(item.name)}" ${item.quantity >= Math.min(20, Number(item.inventory)) ? "disabled" : ""}>+</button><button class="remove-line" data-remove="${item.id}">Remove</button></div></div></article>`).join("");
  const subtotal = cart.reduce((total, item) => total + item.price_cents * item.quantity, 0);
  const delivery = firstOrderFree ? 0 : 299;
  $("#cart-footer").innerHTML = `<div class="cart-totals"><span>Subtotal</span><strong>${money(subtotal)}</strong><span>${firstOrderFree ? "First delivery" : "Delivery"}</span><strong>${firstOrderFree ? "On us" : money(delivery)}</strong></div><div class="cart-grand-total"><span>Total</span><strong>${money(subtotal + delivery)}</strong></div><button class="checkout-button" id="checkout-button">Go to checkout <span>→</span></button><small class="cart-footnote">Pay when it arrives · Delivery in about 24 min</small>`;
  $("#checkout-button").addEventListener("click", openCheckout);
}

function openDialog(content, title) {
  $("#dialog").classList.remove("admin-dialog");
  $("#dialog-content").innerHTML = content;
  $("#dialog-title")?.removeAttribute("id");
  const heading = $("#dialog-content h2");
  if (heading) heading.id = "dialog-title";
  else $("#dialog").setAttribute("aria-label", title || "Morsel dialog");
  $("#overlay").hidden = false;
  document.body.classList.add("modal-open");
  $("#dialog-close").focus();
}

function closeDialog() {
  $("#overlay").hidden = true;
  document.body.classList.remove("modal-open");
}

function openAccount(mode = "login") {
  const signup = mode === "signup";
  openDialog(`
    <div class="modal-brand"><span class="brand-mark">m</span> morsel<span class="brand-dot">.</span></div>
    <div class="eyebrow">${signup ? "COME ON IN" : "NICE TO SEE YOU"}</div><h2>${signup ? "Let's get you fed." : "Welcome back."}</h2>
    <p class="modal-subtitle">${signup ? "A little account makes ordering your favourites easy." : "Sign in to pick up right where you left off."}</p>
    <form id="account-form" class="form-stack">
      ${signup ? '<label>Your name<input name="name" autocomplete="name" placeholder="Jamie Parker" required minlength="2" maxlength="80"></label>' : ""}
      <label>Email address<input name="email" type="email" autocomplete="email" placeholder="you@example.com" required></label>
      <label>Password<input name="password" type="password" autocomplete="${signup ? "new-password" : "current-password"}" placeholder="${signup ? "At least 8 characters" : "Your password"}" required ${signup ? "minlength=\"8\"" : ""}></label>
      <p class="form-error" id="account-error" hidden></p>
      <button class="checkout-button" type="submit">${signup ? "Create my account" : "Sign in"} <span>→</span></button>
    </form>
    <p class="switch-mode">${signup ? "Already have an account?" : "New around here?"} <button id="switch-account">${signup ? "Sign in" : "Create an account"}</button></p>
  `, "Account");
  $("#account-form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const button = event.currentTarget.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const session = await api(`/api/auth/${signup ? "signup" : "login"}`, {
        method: "POST",
        body: JSON.stringify(Object.fromEntries(form))
      });
      saveSession(session);
      firstOrderFree = (await api("/api/orders")).length === 0;
      renderCart();
      closeDialog();
      showToast(`You're in, ${session.user.name.split(" ")[0]}!`);
      if (getCart().length) openCheckout();
    } catch (error) {
      const message = $("#account-error");
      message.textContent = error.message;
      message.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
  $("#switch-account").addEventListener("click", () => openAccount(signup ? "login" : "signup"));
}

async function openCheckout() {
  const session = getSession();
  let deliveryFee = 299;
  if (session) {
    try {
      const previousOrders = await api("/api/orders");
      if (previousOrders.length === 0) deliveryFee = 0;
      firstOrderFree = deliveryFee === 0;
      renderCart();
    } catch (error) {
      showToast(error.message);
      return;
    }
  } else {
    firstOrderFree = false;
  }
  const subtotal = getCart().reduce((total, item) => total + item.price_cents * item.quantity, 0);
  openDialog(`
    <div class="eyebrow">ONE LAST THING</div><h2>Where should we bring it?</h2>
    <p class="modal-subtitle">${session ? "A good meal is just around the corner." : "No account needed. Track your order with a private link after checkout."}</p>
    <form id="checkout-form" class="form-stack">
      <label>Name for the order<input name="customerName" value="${escapeHtml(session?.user.name || "")}" autocomplete="name" required minlength="2" maxlength="80"></label>
      ${session ? "" : '<label>Email address for this order<input name="email" type="email" autocomplete="email" placeholder="you@example.com" required maxlength="254"></label>'}
      <label>Delivery address<textarea name="address" placeholder="Street address, apartment, city..." required minlength="8" maxlength="300"></textarea></label>
      <label>Phone number<input name="phone" type="tel" autocomplete="tel" placeholder="(555) 123-4567" required minlength="7" maxlength="30"></label>
      <p class="form-error" id="checkout-error" hidden></p>
      <div class="checkout-summary"><span>${deliveryFee === 0 ? "First member delivery is on us" : "Order total · pay on delivery"}</span><strong>${money(subtotal + deliveryFee)}</strong></div>
      ${session ? "" : '<small class="guest-checkout-note">Want free delivery next time? Create an account after checkout.</small>'}
      <button class="checkout-button" type="submit">Place my order <span>→</span></button>
    </form>
  `, "Checkout");
  $("#checkout-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = event.currentTarget.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const details = Object.fromEntries(new FormData(event.currentTarget));
      const order = await api("/api/orders", {
        method: "POST",
        body: JSON.stringify({ ...details, items: getCart().map(item => ({ id: item.id, quantity: item.quantity })) })
      });
      saveCart([]);
      closeDialog();
      closeCart();
      if (order.tracking_token) sessionStorage.setItem(GUEST_TRACKING_KEY, order.tracking_token);
      openOrderConfirmation(order.order, order.tracking_token);
    } catch (error) {
      const message = $("#checkout-error");
      message.textContent = error.message;
      message.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
}

function openOrderConfirmation(order, trackingToken) {
  openDialog(`
    <div class="confirmation-mark" aria-hidden="true">✓</div>
    <div class="eyebrow">A VERY GOOD CHOICE</div>
    <h2>Your order is in!</h2>
    <p class="modal-subtitle">Order #${Number(order.id)} is being sent to the kitchen. You can follow its progress${trackingToken ? " from this browser" : " in Your orders"}.</p>
    <div class="confirmation-summary"><span>Order total</span><strong>${money(order.total_cents)}</strong></div>
    <div class="confirmation-actions"><button class="checkout-button" id="confirmation-orders">Track my order <span>→</span></button>${trackingToken ? '<button class="text-button" id="copy-guest-tracking">Copy private tracking link</button>' : ""}<button class="text-button" id="confirmation-close">Keep browsing</button></div>
  `, "Order placed");
  $("#confirmation-orders").addEventListener("click", () => trackingToken ? openGuestOrder(trackingToken) : openOrders());
  $("#copy-guest-tracking")?.addEventListener("click", async () => {
    try {
      const link = new URL(window.location.href);
      link.hash = `track=${encodeURIComponent(trackingToken)}`;
      await navigator.clipboard.writeText(link.href);
      showToast("Private tracking link copied.");
    } catch {
      showToast("Could not copy the tracking link. You can still track this order in Your orders on this browser.");
    }
  });
  $("#confirmation-close").addEventListener("click", closeDialog);
}

function orderStatusLabel(status) {
  return String(status || "received").replaceAll("_", " ");
}

function orderProgressMarkup(status) {
  if (status === "cancelled") {
    return `<p class="order-cancelled">This order was cancelled and its items were returned to stock.</p>`;
  }
  const steps = ORDER_STATUSES.slice(0, 4);
  const currentIndex = steps.indexOf(status);
  return `<ol class="order-progress" aria-label="Order progress">${steps.map((step, index) =>
    `<li class="${index < currentIndex ? "complete" : index === currentIndex ? "current" : ""}"><span>${index < currentIndex ? "✓" : index + 1}</span><small>${escapeHtml(orderStatusLabel(step))}</small></li>`
  ).join("")}</ol>`;
}

async function openGuestOrder(token) {
  openDialog(`<div class="eyebrow">YOUR ORDER, RIGHT THIS WAY</div><h2>Order tracking</h2><div class="orders-list"><p>Loading your order…</p></div>`, "Order tracking");
  try {
    const { order } = await api(`/api/orders/track/${encodeURIComponent(token)}`);
    $(".orders-list").innerHTML = `
      <article class="order-card"><div class="order-card-top"><strong>Order #${Number(order.id)}</strong><span class="status-pill">${escapeHtml(orderStatusLabel(order.status))}</span></div><small>${new Date(`${order.created_at}Z`).toLocaleString()}</small>
      <p>${order.items.map(item => `${Number(item.quantity)} × ${escapeHtml(item.item_name)}`).join(", ")}</p>${orderProgressMarkup(order.status)}<div class="order-card-bottom"><span>${money(order.total_cents)}</span><span>Cash on delivery</span></div></article>`;
  } catch (error) {
    $(".orders-list").innerHTML = `<p class="form-error">${escapeHtml(error.message)}</p>`;
  }
}

async function openOrders() {
  if (!getSession()) {
    const guestToken = sessionStorage.getItem(GUEST_TRACKING_KEY);
    if (guestToken) return openGuestOrder(guestToken);
    return openAccount("login");
  }
  openDialog(`<div class="eyebrow">A LOOK BACK AT THE GOOD STUFF</div><h2>Your orders</h2><div class="orders-list"><p>Loading your orders...</p></div>`, "Your orders");
  try {
    const orders = await api("/api/orders");
    const list = $(".orders-list");
    if (!orders.length) {
      list.innerHTML = `<div class="orders-empty"><span>♧</span><p>No orders yet. Your next favourite is waiting.</p><button class="dark-button" id="orders-browse">Explore the menu <span>→</span></button></div>`;
      $("#orders-browse").addEventListener("click", closeDialog);
      return;
    }
    list.innerHTML = orders.map(order => `
      <article class="order-card"><div class="order-card-top"><strong>Order #${Number(order.id)}</strong><span class="status-pill">${escapeHtml(orderStatusLabel(order.status))}</span></div><small>${new Date(`${order.created_at}Z`).toLocaleString()}</small>
      <p>${order.items.map(item => `${Number(item.quantity)} × ${escapeHtml(item.item_name)}`).join(", ")}</p>${orderProgressMarkup(order.status)}<div class="order-card-bottom"><span>${money(order.total_cents)}</span><span>Cash on delivery</span></div></article>`).join("");
  } catch (error) {
    $(".orders-list").innerHTML = `<p class="form-error">${escapeHtml(error.message)}</p>`;
  }
}

function renderAdminMenu() {
  const list = $("#admin-menu-list");
  $("#admin-menu-count").textContent = `${adminMenuItems.length} items`;
  if (!adminMenuItems.length) {
    list.innerHTML = `<div class="admin-empty">No menu items yet. Add your first dish above.</div>`;
    return;
  }
  list.innerHTML = adminMenuItems.map(item => `
    <article class="admin-menu-item">
      <div><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.restaurant)} · ${escapeHtml(item.category)} · ${money(item.price_cents)} · ${Number(item.inventory)} in stock</small></div>
      <span class="admin-item-state ${Number(item.is_available) ? "available" : "hidden-item"}">${Number(item.is_available) ? "Live" : "Hidden"}</span>
      <div class="admin-row-actions"><button type="button" data-edit-menu="${Number(item.id)}">Edit</button><button type="button" data-toggle-menu="${Number(item.id)}" data-next-availability="${Number(item.is_available) ? 0 : 1}">${Number(item.is_available) ? "Hide" : "Restore"}</button></div>
    </article>`).join("");
}

async function loadAdminMenu() {
  const list = $("#admin-menu-list");
  list.innerHTML = `<p class="admin-loading">Loading menu…</p>`;
  try {
    adminMenuItems = await api("/api/admin/menu");
    renderAdminMenu();
  } catch (error) {
    list.innerHTML = `<p class="form-error">${escapeHtml(error.message)}</p>`;
  }
}

async function loadAdminOrders() {
  const list = $("#admin-orders-list");
  list.innerHTML = `<p class="admin-loading">Loading orders…</p>`;
  try {
    const orders = await api("/api/orders");
    if (!orders.length) {
      list.innerHTML = `<div class="admin-empty">No orders have been placed yet.</div>`;
      return;
    }
    list.innerHTML = orders.map(order => {
      const currentStatus = ORDER_STATUSES.includes(order.status) ? order.status : "received";
      const choices = [currentStatus, ...STATUS_TRANSITIONS[currentStatus]];
      return `<article class="admin-order-item">
        <div class="admin-order-top"><strong>Order #${Number(order.id)}</strong><span>${money(order.total_cents)}</span></div>
        <small>${escapeHtml(order.customer_name)} · ${escapeHtml(order.email)}</small>
        <p>${order.items.map(item => `${Number(item.quantity)} × ${escapeHtml(item.item_name)}`).join(", ")}</p>
        <label class="admin-status-label">Order status
          <select data-order-status="${Number(order.id)}" ${choices.length === 1 ? "disabled" : ""}>
            ${choices.map(status => `<option value="${escapeHtml(status)}" ${status === currentStatus ? "selected" : ""}>${escapeHtml(orderStatusLabel(status))}</option>`).join("")}
          </select>
        </label>
      </article>`;
    }).join("");
  } catch (error) {
    list.innerHTML = `<p class="form-error">${escapeHtml(error.message)}</p>`;
  }
}

async function refreshMenu() {
  try {
    menuItems = await api("/api/menu");
    renderMenu();
  } catch (error) {
    showToast(error.message);
  }
}

async function openAdmin() {
  const session = getSession();
  if (session?.user?.role !== "admin") {
    showToast("Administrator access is required.");
    return;
  }
  openDialog(`
    <div class="admin-heading"><div class="eyebrow">THE MORSEL CONTROL ROOM</div><h2>Store dashboard</h2><p class="modal-subtitle">Keep the menu fresh and every order moving.</p></div>
    <div class="admin-columns">
      <section class="admin-section"><div class="admin-section-heading"><div><span class="eyebrow">WHAT'S ON THE MENU</span><h3>Menu & inventory</h3></div><span class="admin-count" id="admin-menu-count"></span></div>
        <form id="admin-menu-form" class="form-stack admin-form">
          <input type="hidden" name="id">
          <label>Dish name<input name="name" required maxlength="100" placeholder="Crispy chicken sandwich"></label>
          <div class="admin-form-row"><label>Restaurant<input name="restaurant" required maxlength="100" placeholder="Good Stack"></label><label>Category<select name="category" required>${CATEGORIES.filter(category => category !== "All").map(category => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join("")}</select></label></div>
          <label>Description<textarea name="description" required maxlength="500" placeholder="What makes this one special?"></textarea></label>
          <label>Image URL<input name="image_url" type="url" required placeholder="https://..."></label>
          <div class="admin-form-row"><label>Price (USD)<input name="price" type="number" min="0" max="9999" step="0.01" required placeholder="12.50"></label><label>Stock<input name="inventory" type="number" min="0" max="100000" step="1" required value="20"></label></div>
          <p class="form-error" id="admin-menu-error" hidden></p>
          <button class="checkout-button" id="admin-menu-submit" type="submit">Add dish <span>→</span></button>
          <button class="text-button admin-cancel-edit" id="admin-menu-cancel" type="button" hidden>Cancel editing</button>
        </form>
        <div class="admin-item-list" id="admin-menu-list"><p class="admin-loading">Loading menu…</p></div>
      </section>
      <section class="admin-section"><div class="admin-section-heading"><div><span class="eyebrow">FRESH FROM THE KITCHEN</span><h3>Incoming orders</h3></div></div>
        <p class="admin-help">Move orders through each step. Cancelling an order returns its items to stock.</p>
        <div class="admin-order-list" id="admin-orders-list"><p class="admin-loading">Loading orders…</p></div>
      </section>
    </div>
  `, "Store dashboard");
  $("#dialog").classList.add("admin-dialog");

  const form = $("#admin-menu-form");
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    const id = values.id;
    const payload = {
      name: values.name.trim(),
      restaurant: values.restaurant.trim(),
      category: values.category,
      description: values.description.trim(),
      image_url: values.image_url.trim(),
      price_cents: Math.round(Number(values.price) * 100),
      inventory: Number(values.inventory)
    };
    const button = $("#admin-menu-submit");
    const errorMessage = $("#admin-menu-error");
    button.disabled = true;
    errorMessage.hidden = true;
    try {
      await api(id ? `/api/admin/menu/${id}` : "/api/admin/menu", {
        method: id ? "PATCH" : "POST",
        body: JSON.stringify(payload)
      });
      form.reset();
      form.elements.namedItem("id").value = "";
      $("#admin-menu-submit").innerHTML = 'Add dish <span>→</span>';
      $("#admin-menu-cancel").hidden = true;
      await Promise.all([loadAdminMenu(), refreshMenu()]);
      showToast(id ? "Dish updated." : "Dish added to the menu.");
    } catch (error) {
      errorMessage.textContent = error.message;
      errorMessage.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
  $("#admin-menu-cancel").addEventListener("click", () => {
    form.reset();
    form.elements.namedItem("id").value = "";
    $("#admin-menu-submit").innerHTML = 'Add dish <span>→</span>';
    $("#admin-menu-cancel").hidden = true;
    $("#admin-menu-error").hidden = true;
  });
  $("#admin-menu-list").addEventListener("click", async event => {
    const editButton = event.target.closest("[data-edit-menu]");
    const toggleButton = event.target.closest("[data-toggle-menu]");
    if (editButton) {
      const item = adminMenuItems.find(dish => Number(dish.id) === Number(editButton.dataset.editMenu));
      if (!item) return;
      form.elements.namedItem("id").value = item.id;
      form.elements.namedItem("name").value = item.name;
      form.elements.namedItem("restaurant").value = item.restaurant;
      form.elements.namedItem("category").value = item.category;
      form.elements.namedItem("description").value = item.description;
      form.elements.namedItem("image_url").value = item.image_url;
      form.elements.namedItem("price").value = (Number(item.price_cents) / 100).toFixed(2);
      form.elements.namedItem("inventory").value = item.inventory;
      $("#admin-menu-submit").innerHTML = 'Save changes <span>→</span>';
      $("#admin-menu-cancel").hidden = false;
      form.elements.namedItem("name").focus();
    } else if (toggleButton) {
      toggleButton.disabled = true;
      try {
        await api(`/api/admin/menu/${toggleButton.dataset.toggleMenu}`, {
          method: "PATCH",
          body: JSON.stringify({ is_available: Number(toggleButton.dataset.nextAvailability) })
        });
        await Promise.all([loadAdminMenu(), refreshMenu()]);
        showToast(Number(toggleButton.dataset.nextAvailability) ? "Dish is back on the menu." : "Dish hidden from the menu.");
      } catch (error) {
        showToast(error.message);
        toggleButton.disabled = false;
      }
    }
  });
  $("#admin-orders-list").addEventListener("change", async event => {
    const select = event.target.closest("[data-order-status]");
    if (!select) return;
    const id = select.dataset.orderStatus;
    const status = select.value;
    select.disabled = true;
    try {
      await api(`/api/admin/orders/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) });
      await loadAdminOrders();
      showToast(`Order #${id} moved to ${orderStatusLabel(status)}.`);
    } catch (error) {
      showToast(error.message);
      await loadAdminOrders();
    }
  });
  await Promise.all([loadAdminMenu(), loadAdminOrders()]);
}

async function openCart() {
  const session = getSession();
  if (session) {
    try {
      firstOrderFree = (await api("/api/orders")).length === 0;
    } catch (error) {
      showToast(error.message);
    }
  } else {
    firstOrderFree = false;
  }
  renderCart();
  $("#cart-panel").classList.add("open");
  $("#cart-panel").setAttribute("aria-hidden", "false");
}

function closeCart() {
  $("#cart-panel").classList.remove("open");
  $("#cart-panel").setAttribute("aria-hidden", "true");
}

$("#category-list").addEventListener("click", event => {
  const button = event.target.closest("[data-category]");
  if (!button) return;
  selectedCategory = button.dataset.category;
  renderCategories();
  renderMenu();
});
$("#menu-grid").addEventListener("click", event => {
  const button = event.target.closest("[data-add]");
  if (!button) return;
  const dish = menuItems.find(item => Number(item.id) === Number(button.dataset.add));
  if (!dish) return;
  const cart = getCart();
  const existing = cart.find(item => Number(item.id) === Number(dish.id));
  const maxQuantity = Math.min(20, Number(dish.inventory));
  if ((existing?.quantity || 0) >= maxQuantity) {
    showToast("That’s all the stock we have for this dish.");
    return;
  }
  if (existing) existing.quantity += 1;
  else cart.push({ ...dish, quantity: 1 });
  saveCart(cart);
  showToast(`${dish.name} added to your bag`);
});
$("#cart-items").addEventListener("click", event => {
  const change = event.target.closest("[data-quantity]");
  const remove = event.target.closest("[data-remove]");
  if (change) {
    const cart = getCart();
    const item = cart.find(entry => Number(entry.id) === Number(change.dataset.quantity));
    if (item) {
      const nextQuantity = item.quantity + Number(change.dataset.change);
      if (nextQuantity > Math.min(20, Number(item.inventory))) {
        showToast("That’s all the stock we have for this dish.");
        return;
      }
      item.quantity = nextQuantity;
    }
    saveCart(cart.filter(entry => entry.quantity > 0));
  } else if (remove) {
    saveCart(getCart().filter(item => Number(item.id) !== Number(remove.dataset.remove)));
  }
});
$("#search-input").addEventListener("input", event => {
  searchValue = event.target.value.trim();
  renderMenu();
});
$("#cart-button").addEventListener("click", openCart);
$("#cart-close").addEventListener("click", closeCart);
$("#account-button").addEventListener("click", () => {
  const session = getSession();
  if (!session) return openAccount();
  openDialog(`<div class="eyebrow">YOUR MORSEL ACCOUNT</div><h2>Hey, ${escapeHtml(session.user.name.split(" ")[0])}.</h2><p class="modal-subtitle">${escapeHtml(session.user.email)}</p><div class="account-action-buttons"><button class="dark-button" id="view-orders-button">Your orders <span>→</span></button>${session.user.role === "admin" ? '<button class="dark-button" id="manage-store-button">Manage store <span>→</span></button>' : ""}<button class="text-button" id="signout-button">Sign out</button></div>`, "Your account");
  $("#view-orders-button").addEventListener("click", openOrders);
  $("#manage-store-button")?.addEventListener("click", openAdmin);
  $("#signout-button").addEventListener("click", () => {
    localStorage.removeItem(SESSION_KEY);
    $("#account-label").textContent = "Sign in";
    closeDialog();
    showToast("You've signed out. See you soon!");
  });
});
$("#orders-button").addEventListener("click", openOrders);
$("#banner-signup").addEventListener("click", () => openAccount("signup"));
$("#dialog-close").addEventListener("click", closeDialog);
$("#overlay").addEventListener("click", event => {
  if (event.target === $("#overlay")) closeDialog();
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    closeDialog();
    closeCart();
  }
});

renderCategories();
renderCart();
if (getSession()) $("#account-label").textContent = getSession().user.name.split(" ")[0];
api("/api/menu").then(items => {
  menuItems = items;
  renderMenu();
}).catch(error => {
  $("#menu-grid").innerHTML = `<div class="empty-menu"><span>!</span><h3>We couldn't load the menu</h3><p>${escapeHtml(error.message)} Refresh the page to try again.</p></div>`;
});
const guestTrackingLinkToken = new URLSearchParams(window.location.hash.slice(1)).get("track");
if (guestTrackingLinkToken) {
  sessionStorage.setItem(GUEST_TRACKING_KEY, guestTrackingLinkToken);
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  openGuestOrder(guestTrackingLinkToken);
}
