const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PASSWORD = "test-icin-sifre-1";
const port = 18000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "la-vigne-"));
const jpeg = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]).toString("base64")}`;
let child, cookie;

async function start() {
  child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { PATH: process.env.PATH, PORT: port, DATA_DIR: dir, ADMIN_PASSWORD: PASSWORD }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${base}/health`); return; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error("Sunucu açılmadı");
}
const stop = () => new Promise(resolve => { child.once("exit", resolve); child.kill(); });
const call = (method, url, body, headers = {}) => fetch(base + url, {
  method, headers: { "X-Panel": "1", "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...headers },
  body: body && JSON.stringify(body) });
const publicProducts = async () => new Function(`${await (await fetch(`${base}/urunler.js`)).text()}; return products;`)();

before(start);
after(async () => { await stop(); fs.rmSync(dir, { recursive: true, force: true }); });

test("girişsiz işlem yapılamaz", async () => {
  assert.equal((await call("GET", "/api/urunler")).status, 401);
  assert.equal((await call("POST", "/api/urunler", { name: "x", category: "y", photo: jpeg })).status, 401);
  assert.equal((await call("DELETE", "/api/urunler/1")).status, 401);
  assert.equal((await call("GET", "/api/urunler", null, { Cookie: `oturum=${Date.now() + 1e9}.${"a".repeat(64)}` })).status, 401);
  assert.equal((await call("POST", "/api/giris", { password: "yanlis" })).status, 401);
});

test("sunucu dosyaları dışarı açılmaz", async () => {
  for (const url of ["/server.js", "/seed.json", "/..%2fserver.js", "/foto/..%2fla-vigne.db", "/data/la-vigne.db"]) {
    assert.equal((await fetch(base + url)).status, 404, url);
  }
});

test("ekle, gizle, fotoğraf değiştir, sil; yeniden başlatınca veriler durur", async () => {
  const login = await call("POST", "/api/giris", { password: PASSWORD });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie").split(";")[0];
  assert.equal((await publicProducts()).length, 27);

  assert.equal((await call("POST", "/api/urunler", { name: "A", category: "B" })).status, 400);
  assert.equal((await call("POST", "/api/urunler", { name: "A", category: "B", photo: "data:image/svg+xml;base64,PHN2Zz4=" })).status, 400);
  assert.equal((await call("POST", "/api/urunler", { name: "A", category: "B", photo: jpeg }, { "X-Panel": "" })).status, 403);

  const product = { name: "Nar Ekşisi", category: "Yeni", size: "1 L", photo: jpeg };
  const { id } = await (await call("POST", "/api/urunler", product)).json();
  const added = (await publicProducts()).find(p => p.id === id);
  assert.equal(added.name, "Nar Ekşisi");
  assert.equal((await fetch(base + added.photo)).status, 200);

  assert.equal((await call("PUT", `/api/urunler/${id}`, { ...product, visible: false })).status, 200);
  assert.equal((await publicProducts()).some(p => p.id === id), false);
  assert.equal((await fetch(base + added.photo)).status, 404);

  assert.equal((await call("DELETE", "/api/urunler/5")).status, 200);
  await stop();
  await start();
  const all = (await (await call("GET", "/api/urunler")).json()).products;
  assert.equal(all.length, 27);
  assert.equal(all.some(p => p.id === 5), false);
  assert.equal((await call("DELETE", `/api/urunler/${id}`)).status, 200);
  assert.equal(fs.readdirSync(path.join(dir, "foto")).length, 0);
});

test("fiyatlar boş başlar, tek tek ve toplu girilir", async () => {
  assert.ok((await publicProducts()).every(p => p.price === null));
  const product = { name: "Fiyatlı", category: "Yeni", photo: jpeg };
  assert.equal((await call("POST", "/api/urunler", { ...product, price: "on lira" })).status, 400);
  const { id } = await (await call("POST", "/api/urunler", { ...product, price: "1.250,50 TL" })).json();
  const price = async pid => (await publicProducts()).find(p => p.id === pid).price;
  assert.equal(await price(id), 125050);

  // Ürün düzenlenince fiyat silinebilir.
  assert.equal((await call("PUT", `/api/urunler/${id}`, { ...product, photo: undefined, price: "" })).status, 200);
  assert.equal(await price(id), null);

  const cases = [["125", 12500], ["125,5", 12550], ["12.5", 1250], ["1.250", 125000], ["₺ 99", 9900]];
  for (const [text, kurus] of cases) {
    assert.equal((await call("PUT", "/api/fiyatlar", { prices: [{ id: 1, price: text }] })).status, 200, text);
    assert.equal(await price(1), kurus, text);
  }

  // Biri hatalıysa hiçbiri kaydedilmez ve hata ürünün adını söyler.
  const bad = await call("PUT", "/api/fiyatlar", { prices: [{ id: 2, price: "50" }, { id: 3, price: "-5" }] });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /Küçük boy/);
  assert.equal(await price(2), null);
  assert.equal((await call("PUT", "/api/fiyatlar", { prices: [{ id: 2, price: "50" }, { id: 3, price: "" }] })).status, 200);
  assert.equal(await price(2), 5000);
  assert.equal((await call("PUT", "/api/fiyatlar", { prices: [{ id: 2, price: "1" }] }, { Cookie: "" })).status, 401);
  assert.equal((await call("DELETE", `/api/urunler/${id}`)).status, 200);
});

test("çok sayıda hatalı şifre engellenir", async () => {
  let status;
  for (let i = 0; i < 11; i++) status = (await call("POST", "/api/giris", { password: "yanlis" })).status;
  assert.equal(status, 429);
});
