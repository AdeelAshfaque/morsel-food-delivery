const { db, initializeDatabase } = require("../src/db");

const dishes = [
  ["Double Smash Burger", "Two crisp-edged patties, cheddar, house sauce, pickles.", "Burgers", 1490, "https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=900&q=85", "Good Stack", 4.9, 20, 32],
  ["Crispy Chicken Sando", "Buttermilk fried chicken, slaw, hot honey, soft potato bun.", "Burgers", 1390, "https://images.unsplash.com/photo-1606755962773-d324e0a13086?auto=format&fit=crop&w=900&q=85", "Good Stack", 4.8, 24, 28],
  ["Truffle Mushroom Pizza", "Roasted mushrooms, mozzarella, truffle cream, fresh thyme.", "Pizza", 1850, "https://images.unsplash.com/photo-1579751626657-72bc17010498?auto=format&fit=crop&w=900&q=85", "Dough & Co.", 4.9, 28, 24],
  ["Hot Honey Pepperoni", "Cup-and-char pepperoni, whipped ricotta, hot honey.", "Pizza", 1790, "https://images.unsplash.com/photo-1628840042765-356cda07504e?auto=format&fit=crop&w=900&q=85", "Dough & Co.", 4.7, 26, 30],
  ["Salmon Poke Bowl", "Sushi rice, fresh salmon, avocado, edamame, sesame ponzu.", "Bowls", 1690, "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=900&q=85", "Little Fern", 4.9, 18, 22],
  ["Green Goddess Bowl", "Herby grains, avocado, crunchy greens, lemon tahini.", "Bowls", 1450, "https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=900&q=85", "Little Fern", 4.8, 16, 26],
  ["Crispy Chili Dumplings", "Pan-fried pork dumplings with scallion chili crisp.", "Asian", 1190, "https://images.unsplash.com/photo-1563245372-f21724e3856d?auto=format&fit=crop&w=900&q=85", "Wok This Way", 4.8, 22, 35],
  ["Sesame Noodle Bowl", "Springy noodles, cucumber, crushed peanuts, sesame dressing.", "Asian", 1290, "https://images.unsplash.com/photo-1569718212165-3a8278d5f624?auto=format&fit=crop&w=900&q=85", "Wok This Way", 4.7, 20, 29],
  ["Pistachio Tiramisu", "Espresso-soaked layers, whipped mascarpone, toasted pistachio.", "Desserts", 790, "https://images.unsplash.com/photo-1571877227200-a0d98ea607e9?auto=format&fit=crop&w=900&q=85", "Sugar Club", 5.0, 12, 40],
  ["Strawberry Cheesecake", "Creamy vanilla cheesecake, ripe strawberries, biscuit crumb.", "Desserts", 850, "https://images.unsplash.com/photo-1533134242443-d4fd215305ad?auto=format&fit=crop&w=900&q=85", "Sugar Club", 4.9, 14, 36],
  ["Yuzu Iced Tea", "Bright citrus, loose-leaf tea, a little sparkle.", "Drinks", 490, "https://images.unsplash.com/photo-1556679343-c7306c1976bc?auto=format&fit=crop&w=900&q=85", "Little Fern", 4.7, 5, 50],
  ["Mango Lassi", "Thick, cold mango yogurt blended with a hint of cardamom.", "Drinks", 590, "https://images.unsplash.com/photo-1527661591475-527312dd65f5?auto=format&fit=crop&w=900&q=85", "Wok This Way", 4.8, 6, 40]
];

async function seed() {
  await initializeDatabase();
  const count = await db.execute("SELECT COUNT(*) AS count FROM menu_items");
  if (Number(count.rows[0].count) > 0) {
    console.log("Menu already has items; leaving existing data unchanged.");
    return;
  }

  await db.batch(dishes.map(([name, description, category, price, image, restaurant, rating, prep, inventory]) => ({
    sql: `INSERT INTO menu_items (name, description, category, price_cents, image_url, restaurant, rating, prep_minutes, inventory)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [name, description, category, price, image, restaurant, rating, prep, inventory]
  })), "write");
  const destination = process.env.TURSO_DATABASE_URL && process.env.TURSO_AUTH_TOKEN
    ? "the configured Turso database"
    : "data/morsel.db";
  console.log(`Seeded ${dishes.length} menu items into ${destination}.`);
}

seed().catch(error => {
  console.error("Could not seed the database.", error);
  process.exitCode = 1;
}).finally(() => db.close());
