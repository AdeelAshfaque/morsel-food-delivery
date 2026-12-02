const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");

const jwtSecret = process.env.JWT_SECRET || "local-development-secret-change-before-deploy";
if (process.env.NODE_ENV === "production" && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)) {
  throw new Error("Set JWT_SECRET to a random value of at least 32 characters in production.");
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  const [salt, originalHash] = storedHash.split(":");
  const hash = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHash, "hex");
  return original.length === hash.length && crypto.timingSafeEqual(hash, original);
}

function createToken(user) {
  return jwt.sign(
    { sub: String(user.id), name: user.name, email: user.email, role: user.role },
    jwtSecret,
    { expiresIn: "7d" }
  );
}

function requireAuth(request, response, next) {
  const token = request.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return response.status(401).json({ error: "Please sign in to continue." });

  try {
    request.user = jwt.verify(token, jwtSecret);
    return next();
  } catch {
    return response.status(401).json({ error: "Your session has expired. Please sign in again." });
  }
}

function optionalAuth(request, response, next) {
  const authorization = request.get("authorization");
  if (authorization === undefined) return next();
  const bearerMatch = /^Bearer\s+(\S+)$/i.exec(authorization);
  if (!bearerMatch) {
    return response.status(401).json({ error: "Your session has expired. Please sign in again." });
  }

  try {
    request.user = jwt.verify(bearerMatch[1], jwtSecret);
    return next();
  } catch {
    return response.status(401).json({ error: "Your session has expired. Please sign in again." });
  }
}

function requireAdmin(request, response, next) {
  if (request.user?.role !== "admin") {
    return response.status(403).json({ error: "Administrator access is required." });
  }
  return next();
}

module.exports = { createToken, hashPassword, optionalAuth, requireAdmin, requireAuth, verifyPassword };
