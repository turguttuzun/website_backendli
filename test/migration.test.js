// Railway'deki mevcut veritabanı (fiyat alanı olmayan sürüm) güncellemede bozulmamalı.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

test("eski veritabanı fiyat alanıyla güncellenir, ürünler korunur", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "la-vigne-eski-"));
  const old = new DatabaseSync(path.join(dir, "la-vigne.db"));
  old.exec(`CREATE TABLE products (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, size TEXT NOT NULL DEFAULT '',
    brand TEXT NOT NULL DEFAULT '', category TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', card TEXT NOT NULL,
    photo TEXT NOT NULL, visible INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL);
    INSERT INTO products (name, category, card, photo, position) VALUES ('Panelden eklenen', 'Pekmez', '/foto/a.jpg', '/foto/a.jpg', 1);
    PRAGMA user_version = 1;`);
  old.close();

  const port = 19000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { PATH: process.env.PATH, PORT: port, DATA_DIR: dir, ADMIN_PASSWORD: "test-icin-sifre-1" }, stdio: "ignore" });
  try {
    let text;
    for (let i = 0; i < 50 && !text; i++) {
      try { text = await (await fetch(`http://127.0.0.1:${port}/urunler.js`)).text(); } catch { await new Promise(r => setTimeout(r, 100)); }
    }
    const products = new Function(`${text}; return products;`)();
    assert.deepEqual(products.map(p => [p.name, p.price]), [["Panelden eklenen", null]]);
  } finally {
    await new Promise(resolve => { child.once("exit", resolve); child.kill(); });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
