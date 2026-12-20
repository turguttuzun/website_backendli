// La Vigne: katalog sitesi + admin paneli. Harici paket kullanmaz.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const EXAMPLE_PASSWORD = "yerel-deneme-sifresi";
const MIN_PASSWORD = 10;
const SESSION_DAYS = 30;
const MAX_BODY = 8 * 1024 * 1024;
const PUBLIC_DIR = path.join(__dirname, "public");

const onRailway = Boolean(process.env.RAILWAY_ENVIRONMENT_ID || process.env.RAILWAY_ENVIRONMENT);
const volume = process.env.RAILWAY_VOLUME_MOUNT_PATH;
const DATA_DIR = path.resolve(process.env.DATA_DIR || volume || path.join(__dirname, "data"));
const PHOTO_DIR = path.join(DATA_DIR, "foto");
// Railway'de Volume yoksa kayıtlar her yayında silinir; panel bunu uyarı olarak gösterir.
const storageIsTemporary = onRailway && !volume;

const password = process.env.ADMIN_PASSWORD || "";
const passwordProblem =
  password.length < MIN_PASSWORD ? `ADMIN_PASSWORD tanımlı değil veya ${MIN_PASSWORD} karakterden kısa.`
  : onRailway && password === EXAMPLE_PASSWORD ? "ADMIN_PASSWORD örnek şifreyle aynı. Başka bir şifre yazın."
  : "";
// Şifre değişince anahtar da değişir ve açık oturumlar kapanır.
const sessionKey = passwordProblem ? null : crypto.scryptSync(password, "la-vigne-oturum", 32);

/* ---------- Veritabanı ---------- */

fs.mkdirSync(PHOTO_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, "la-vigne.db"));
db.exec(`PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    size TEXT NOT NULL DEFAULT '',
    brand TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    card TEXT NOT NULL,
    photo TEXT NOT NULL,
    visible INTEGER NOT NULL DEFAULT 1,
    position INTEGER NOT NULL
  )`);

// İlk ürünler yalnızca bir kez aktarılır; sonradan silinen ürün geri gelmez.
if (db.prepare("PRAGMA user_version").get().user_version === 0) {
  const seed = JSON.parse(fs.readFileSync(path.join(__dirname, "seed.json"), "utf8"));
  const add = db.prepare("INSERT INTO products (id, name, size, brand, category, description, card, photo, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  db.exec("BEGIN");
  seed.forEach((p, i) => add.run(p.id, p.name, p.size, p.brand, p.category, p.description, p.card, p.photo, i + 1));
  db.exec("PRAGMA user_version = 1; COMMIT");
}
// Sürüm 2: fiyat alanı (kuruş cinsinden). Mevcut ürünlerde boş kalır, panelden girilir.
if (db.prepare("PRAGMA user_version").get().user_version === 1) {
  db.exec("BEGIN; ALTER TABLE products ADD COLUMN price INTEGER; PRAGMA user_version = 2; COMMIT");
}

const listAll = () => db.prepare("SELECT * FROM products ORDER BY position, id").all()
  .map(row => ({ ...row, visible: row.visible === 1 }));
const getOne = id => db.prepare("SELECT * FROM products WHERE id = ?").get(id);

/* ---------- Yardımcılar ---------- */

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon"
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Content-Security-Policy": "default-src 'self'; img-src 'self' data: blob:; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

const sendJson = (res, status, data, headers) =>
  send(res, status, JSON.stringify(data), { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });

function sendFile(req, res, root, relative, cache) {
  const file = path.resolve(root, relative);
  if (!file.startsWith(root + path.sep)) throw new HttpError(404, "Bulunamadı");
  let stat;
  try { stat = fs.statSync(file); } catch { throw new HttpError(404, "Bulunamadı"); }
  if (!stat.isFile()) throw new HttpError(404, "Bulunamadı");
  const etag = `"${stat.size.toString(36)}-${Math.trunc(stat.mtimeMs).toString(36)}"`;
  const headers = { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": cache, ETag: etag };
  if (req.headers["if-none-match"] === etag) return send(res, 304, null, headers);
  headers["Content-Length"] = stat.size;
  res.writeHead(200, { ...SECURITY_HEADERS, ...headers });
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
}

async function readJson(req) {
  if (!(req.headers["content-type"] || "").startsWith("application/json")) throw new HttpError(415, "Geçersiz istek");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, "Fotoğraf çok büyük.");
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (data && typeof data === "object") return data;
  } catch { /* aşağıda hata verilir */ }
  throw new HttpError(400, "Geçersiz istek");
}

/* ---------- Giriş ---------- */

const sign = expires => crypto.createHmac("sha256", sessionKey).update(String(expires)).digest("hex");
const safeEqual = (a, b) => crypto.timingSafeEqual(
  crypto.createHash("sha256").update(String(a)).digest(), crypto.createHash("sha256").update(String(b)).digest());

function isLoggedIn(req) {
  if (!sessionKey) return false;
  const match = /(?:^|;\s*)oturum=(\d+)\.([0-9a-f]{64})/.exec(req.headers.cookie || "");
  return Boolean(match) && Number(match[1]) > Date.now() && safeEqual(match[2], sign(match[1]));
}

function sessionCookie(value, maxAge) {
  return `oturum=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${onRailway ? "; Secure" : ""}`;
}

// Aynı adresten 15 dakikada en fazla 10 hatalı deneme.
const failures = new Map();
const WINDOW = 15 * 60 * 1000;
setInterval(() => {
  for (const [ip, entry] of failures) if (entry.until < Date.now()) failures.delete(ip);
}, WINDOW).unref();

async function login(req, res) {
  if (passwordProblem) throw new HttpError(503, `Panel kapalı: ${passwordProblem}`);
  const ip = (onRailway && req.headers["x-real-ip"]) || req.socket.remoteAddress;
  const body = await readJson(req);
  let entry = failures.get(ip);
  if (!entry || entry.until < Date.now()) entry = { count: 0, until: Date.now() + WINDOW };
  if (entry.count >= 10) throw new HttpError(429, "Çok fazla hatalı deneme. 15 dakika sonra tekrar deneyin.");
  if (!safeEqual(body.password ?? "", password)) {
    entry.count += 1;
    failures.set(ip, entry);
    throw new HttpError(401, "Şifre hatalı.");
  }
  failures.delete(ip);
  const expires = Date.now() + SESSION_DAYS * 86400000;
  sendJson(res, 200, { ok: true }, { "Set-Cookie": sessionCookie(`${expires}.${sign(expires)}`, SESSION_DAYS * 86400) });
}

/* ---------- Ürün işlemleri ---------- */

// "125", "125,50", "1.250", "1.250,50 TL" gibi yazımları kuruşa çevirir; boşsa fiyat yok demektir.
function parsePrice(value, label) {
  if (value === null || value === undefined) return null;
  let text = String(value).replace(/₺|tl|try|\s/gi, "");
  if (!text) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(text)) text = text.replace(/\./g, "").replace(",", ".");
  else if (/^\d+(,\d{1,2})?$/.test(text)) text = text.replace(",", ".");
  else if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new HttpError(400, `${label} fiyatı anlaşılamadı. Örnek: 125 veya 125,50`);
  const kurus = Math.round(Number(text) * 100);
  if (kurus <= 0 || kurus > 10_000_000_00) throw new HttpError(400, `${label} fiyatı geçerli değil.`);
  return kurus;
}

function cleanProduct(body) {
  const text = (key, label, max, required) => {
    const value = typeof body[key] === "string" ? body[key].trim() : "";
    if (required && !value) throw new HttpError(400, `${label} boş bırakılamaz.`);
    if (value.length > max) throw new HttpError(400, `${label} en fazla ${max} karakter olabilir.`);
    return value;
  };
  return {
    name: text("name", "Ürün adı", 100, true),
    category: text("category", "Kategori", 50, true),
    size: text("size", "Boy / gramaj", 60),
    brand: text("brand", "Marka", 60),
    description: text("description", "Açıklama", 600),
    visible: body.visible === false ? 0 : 1,
    price: parsePrice(body.price, "Ürünün")
  };
}

function savePhoto(dataUrl) {
  const match = /^data:image\/[a-z]+;base64,([A-Za-z0-9+/=]+)$/.exec(typeof dataUrl === "string" ? dataUrl : "");
  const bytes = match ? Buffer.from(match[1], "base64") : Buffer.alloc(0);
  // Panel fotoğrafı her zaman JPEG olarak gönderir.
  if (bytes.length < 100 || bytes.readUIntBE(0, 3) !== 0xffd8ff) throw new HttpError(400, "Fotoğraf okunamadı. Başka bir fotoğraf deneyin.");
  const name = `${crypto.randomBytes(12).toString("hex")}.jpg`;
  fs.writeFileSync(path.join(PHOTO_DIR, name), bytes);
  return `/foto/${name}`;
}

// Yalnızca panelden yüklenenleri siler; siteyle gelen assets fotoğraflarına dokunmaz.
function removePhoto(url) {
  if (url.startsWith("/foto/")) fs.rmSync(path.join(PHOTO_DIR, path.basename(url)), { force: true });
}

async function createProduct(req, res) {
  const body = await readJson(req);
  const p = cleanProduct(body);
  if (!body.photo) throw new HttpError(400, "Fotoğraf seçin.");
  const photo = savePhoto(body.photo);
  try {
    const { lastInsertRowid } = db.prepare(`INSERT INTO products (name, size, brand, category, description, card, photo, visible, price, position)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM products))`)
      .run(p.name, p.size, p.brand, p.category, p.description, photo, photo, p.visible, p.price);
    sendJson(res, 201, { id: Number(lastInsertRowid) });
  } catch (error) { removePhoto(photo); throw error; }
}

async function updateProduct(req, res, id) {
  const body = await readJson(req);
  const old = getOne(id);
  if (!old) throw new HttpError(404, "Ürün bulunamadı.");
  const p = cleanProduct(body);
  const newPhoto = body.photo ? savePhoto(body.photo) : null;
  try {
    db.prepare("UPDATE products SET name = ?, size = ?, brand = ?, category = ?, description = ?, visible = ?, price = ?, card = ?, photo = ? WHERE id = ?")
      .run(p.name, p.size, p.brand, p.category, p.description, p.visible, p.price, newPhoto || old.card, newPhoto || old.photo, id);
  } catch (error) { if (newPhoto) removePhoto(newPhoto); throw error; }
  if (newPhoto) removePhoto(old.photo);
  sendJson(res, 200, { ok: true });
}

// Fiyat listesi: birden çok ürünün fiyatı tek seferde kaydedilir; biri hatalıysa hiçbiri değişmez.
async function updatePrices(req, res) {
  const { prices } = await readJson(req);
  if (!Array.isArray(prices) || prices.length > 5000) throw new HttpError(400, "Geçersiz istek");
  const changes = prices.map(({ id, price }) => {
    const product = Number.isInteger(id) && getOne(id);
    if (!product) throw new HttpError(404, "Listedeki bir ürün silinmiş. Sayfayı yenileyin.");
    return [parsePrice(price, `“${product.name}${product.size ? ` (${product.size})` : ""}” ürününün`), id];
  });
  const update = db.prepare("UPDATE products SET price = ? WHERE id = ?");
  db.exec("BEGIN");
  try { for (const change of changes) update.run(...change); db.exec("COMMIT"); }
  catch (error) { db.exec("ROLLBACK"); throw error; }
  sendJson(res, 200, { ok: true });
}

function deleteProduct(res, id) {
  const old = getOne(id);
  if (!old) throw new HttpError(404, "Ürün bulunamadı.");
  db.prepare("DELETE FROM products WHERE id = ?").run(id);
  removePhoto(old.photo);
  sendJson(res, 200, { ok: true });
}

/* ---------- Yönlendirme ---------- */

async function handleApi(req, res, pathname) {
  // Başka siteler bu başlığı gönderemez; oturum çereziyle birlikte sahte istekleri engeller.
  if (req.method !== "GET" && req.headers["x-panel"] !== "1") throw new HttpError(403, "Geçersiz istek");
  if (pathname === "/api/giris" && req.method === "POST") return login(req, res);
  if (pathname === "/api/cikis" && req.method === "POST") return sendJson(res, 200, { ok: true }, { "Set-Cookie": sessionCookie("", 0) });
  if (!isLoggedIn(req)) throw new HttpError(401, passwordProblem ? `Panel kapalı: ${passwordProblem}` : "Giriş yapın.");

  if (pathname === "/api/urunler") {
    if (req.method === "GET") return sendJson(res, 200, { products: listAll(), storageIsTemporary });
    if (req.method === "POST") return createProduct(req, res);
  }
  if (pathname === "/api/fiyatlar" && req.method === "PUT") return updatePrices(req, res);
  const match = /^\/api\/urunler\/(\d{1,9})$/.exec(pathname);
  if (match && req.method === "PUT") return updateProduct(req, res, Number(match[1]));
  if (match && req.method === "DELETE") return deleteProduct(res, Number(match[1]));
  throw new HttpError(404, "Bulunamadı");
}

async function handle(req, res) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname); } catch { throw new HttpError(400, "Geçersiz adres"); }
  if (pathname.includes("\0")) throw new HttpError(400, "Geçersiz adres");
  if (pathname.startsWith("/api/")) return handleApi(req, res, pathname);
  if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "Desteklenmiyor");

  if (pathname === "/health") return send(res, 200, "ok", { "Content-Type": "text/plain" });
  if (pathname === "/urunler.js") {
    const products = listAll().filter(p => p.visible).map(({ visible, position, ...p }) => p);
    return send(res, 200, `const products = ${JSON.stringify(products)};\n`, { "Content-Type": TYPES[".js"], "Cache-Control": "no-store" });
  }
  if (pathname.startsWith("/foto/")) return sendFile(req, res, PHOTO_DIR, pathname.slice(6), "public, max-age=31536000, immutable");
  if (pathname === "/admin" || pathname === "/admin/") return sendFile(req, res, PUBLIC_DIR, "admin.html", "no-cache");
  const cache = pathname.startsWith("/assets/") ? "public, max-age=86400" : "no-cache";
  return sendFile(req, res, PUBLIC_DIR, pathname === "/" ? "index.html" : pathname.slice(1), cache);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(error => {
    if (!error.status) console.error(error);
    if (res.headersSent) return res.destroy();
    const message = error.status ? error.message : "Sunucuda bir hata oluştu. Tekrar deneyin.";
    const headers = error.status === 413 ? { Connection: "close" } : {};
    if (req.url.startsWith("/api/")) sendJson(res, error.status || 500, { error: message }, headers);
    else send(res, error.status || 500, message, { "Content-Type": "text/plain; charset=utf-8", ...headers });
  });
});

server.listen(process.env.PORT || 3000, () => {
  console.log(`La Vigne hazır: port ${server.address().port}, veriler ${DATA_DIR}`);
  if (passwordProblem) console.warn(`Admin paneli kapalı: ${passwordProblem}`);
  if (storageIsTemporary) console.warn("UYARI: Volume bağlı değil. Eklenen ürünler bir sonraki yayında silinir.");
});
process.on("SIGTERM", () => { server.close(() => { db.close(); process.exit(0); }); server.closeIdleConnections(); });
