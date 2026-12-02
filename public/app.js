const CATEGORIES = ["All", "Burgers", "Pizza", "Bowls", "Asian", "Desserts", "Drinks"];
const CART_KEY = "morsel-cart";
const SESSION_KEY = "morsel-session";
const money = cents => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

let menuItems = [];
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
      <div class="dish-image"><img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.name)}" loading="lazy"><span class="dish-time">◷ ${Number(item.prep_minutes)} min</span><button class="add-button" data-add="${item.id}" aria-label="Add ${escapeHtml(item.name)} to your bag">+</button></div>
      <div class="dish-info"><div class="dish-topline"><span class="restaurant-name">${escapeHtml(item.restaurant)}</span><span class="dish-rating">★ ${Number(item.rating).toFixed(1)}</span></div><h3>${escapeHtml(item.name)}</h3><p>${escapeHtml(item.description)}</p><div class="dish-bottom"><strong>${money(item.price_cents)}</strong><span>${Number(item.inventory) < 6 ? "Almost gone" : "Ready to order"}</span></div></div>
    </article>`).join("");
}

function renderCart() {
  const cart = getCart();
  const count = cart.reduce((total, item) => total + item.quantity, 0);
  $("#cart-count").textContent = count;
  $("#drawer-count").textContent = count ? `(${count})` : "";
  const items = $("#cart-items");
  if (!cart.length) {
    items.innerHTML = `<div class="cart-empty"><span>♡</span><h3>Your bag's feeling light</h3><p>Let's find something delicious to fill it.</p><button class="dark-button" id="browse-menu">Browse the menu <span>→</span></button></div>`;
    $("#cart-footer").innerHTML = "";
    $("#browse-menu")?.addEventListener("click", closeCart);
    return;
  }
  items.innerHTML = cart.map(item => `
    <article class="cart-line"><img src="${escapeHtml(item.image_url)}" alt=""><div class="cart-line-info"><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.restaurant)}</small><b>${money(item.price_cents * item.quantity)}</b><div class="quantity-control"><button data-quantity="${item.id}" data-change="-1" aria-label="Remove one ${escapeHtml(item.name)}">−</button><span>${item.quantity}</span><button data-quantity="${item.id}" data-change="1" aria-label="Add one ${escapeHtml(item.name)}">+</button><button class="remove-line" data-remove="${item.id}">Remove</button></div></div></article>`).join("");
  const subtotal = cart.reduce((total, item) => total + item.price_cents * item.quantity, 0);
  const delivery = firstOrderFree ? 0 : 299;
  $("#cart-footer").innerHTML = `<div class="cart-totals"><span>Subtotal</span><strong>${money(subtotal)}</strong><span>${firstOrderFree ? "First delivery" : "Delivery"}</span><strong>${firstOrderFree ? "On us" : money(delivery)}</strong></div><div class="cart-grand-total"><span>Total</span><strong>${money(subtotal + delivery)}</strong></div><button class="checkout-button" id="checkout-button">Go to checkout <span>→</span></button><small class="cart-footnote">Pay when it arrives · Delivery in about 24 min</small>`;
  $("#checkout-button").addEventListener("click", openCheckout);
}

function openDialog(content, title) {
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
  if (!session) {
    openAccount("login");
    showToast("Sign in first, then we'll get that on its way.");
    return;
  }
  let deliveryFee = 299;
  try {
    const previousOrders = await api("/api/orders");
    if (previousOrders.length === 0) deliveryFee = 0;
    firstOrderFree = deliveryFee === 0;
    renderCart();
  } catch (error) {
    showToast(error.message);
    return;
  }
  const subtotal = getCart().reduce((total, item) => total + item.price_cents * item.quantity, 0);
  openDialog(`
    <div class="eyebrow">ONE LAST THING</div><h2>Where should we bring it?</h2>
    <p class="modal-subtitle">A good meal is just around the corner.</p>
    <form id="checkout-form" class="form-stack">
      <label>Name for the order<input name="customerName" value="${escapeHtml(session.user.name)}" required minlength="2" maxlength="80"></label>
      <label>Delivery address<textarea name="address" placeholder="Street address, apartment, city..." required minlength="8" maxlength="300"></textarea></label>
      <label>Phone number<input name="phone" type="tel" autocomplete="tel" placeholder="(555) 123-4567" required minlength="7" maxlength="30"></label>
      <p class="form-error" id="checkout-error" hidden></p>
      <div class="checkout-summary"><span>${deliveryFee === 0 ? "First delivery is on us" : "Order total · pay on delivery"}</span><strong>${money(subtotal + deliveryFee)}</strong></div>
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
      showToast(`Order #${order.order.id} is in! Check your orders for updates.`);
    } catch (error) {
      const message = $("#checkout-error");
      message.textContent = error.message;
      message.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
}

async function openOrders() {
  if (!getSession()) return openAccount("login");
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
      <article class="order-card"><div class="order-card-top"><strong>Order #${order.id}</strong><span class="status-pill">${escapeHtml(order.status)}</span></div><small>${new Date(`${order.created_at}Z`).toLocaleString()}</small>
      <p>${order.items.map(item => `${Number(item.quantity)} × ${escapeHtml(item.item_name)}`).join(", ")}</p><div class="order-card-bottom"><span>${money(order.total_cents)}</span><span>Cash on delivery</span></div></article>`).join("");
  } catch (error) {
    $(".orders-list").innerHTML = `<p class="form-error">${escapeHtml(error.message)}</p>`;
  }
}

async function openCart() {
  const session = getSession();
  if (session) {
    try {
      firstOrderFree = (await api("/api/orders")).length === 0;
    } catch (error) {
      showToast(error.message);
    }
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
    if (item) item.quantity += Number(change.dataset.change);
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
  openDialog(`<div class="eyebrow">YOUR MORSEL ACCOUNT</div><h2>Hey, ${escapeHtml(session.user.name.split(" ")[0])}.</h2><p class="modal-subtitle">${escapeHtml(session.user.email)}</p><div class="account-action-buttons"><button class="dark-button" id="view-orders-button">Your orders <span>→</span></button><button class="text-button" id="signout-button">Sign out</button></div>`, "Your account");
  $("#view-orders-button").addEventListener("click", openOrders);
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
