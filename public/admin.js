const $ = id => document.getElementById(id);
const NEW_CATEGORY = "__yeni__";
let products = [];
let editing = null;   // düzenlenen ürün; yeni üründe null
let dirty = false;
let view = "products";
const priceChanges = new Map();  // ürün id → yazılan fiyat metni

// Kuruşu ekranda gösterilecek metne çevirir: 12550 → "125,50", 125000 → "1.250".
const formatPrice = kurus => kurus == null ? "" : new Intl.NumberFormat("tr-TR", {
  minimumFractionDigits: kurus % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(kurus / 100);

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function api(method, url, body) {
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: { "X-Panel": "1", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body && JSON.stringify(body)
    });
  } catch { throw new ApiError(0, "Bağlantı kurulamadı. İnternetinizi kontrol edip tekrar deneyin."); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, data.error || "Bir hata oluştu. Tekrar deneyin.");
  return data;
}

function showLogin(message = "") {
  if ($("editor").open) $("editor").close();
  $("panel").hidden = true;
  $("login").hidden = false;
  $("login-error").textContent = message;
  $("password").focus();
}

let toastTimer;
function toast(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  toastTimer = setTimeout(() => { $("toast").textContent = ""; }, 4000);
}

/* ---------- Liste ---------- */

async function load() {
  const data = await api("GET", "/api/urunler");
  products = data.products;
  $("storage-warning").hidden = !data.storageIsTemporary;
  $("login").hidden = true;
  $("panel").hidden = false;
  renderList();
  priceChanges.clear();
  renderPrices();
}

const categoryNames = () => [...new Set(products.map(p => p.category))];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function renderList() {
  const matches = filteredProducts();
  const list = $("list");
  list.replaceChildren();
  if (!matches.length) {
    list.append(element("p", "empty", products.length ? "Aramanıza uyan ürün yok." : "Henüz ürün yok. “Ürün ekle” ile ilk ürünü ekleyin."));
    return;
  }
  for (const category of categoryNames()) {
    const items = matches.filter(p => p.category === category);
    if (!items.length) continue;
    const ul = element("ul");
    for (const item of items) {
      const row = element("button", item.visible ? "row" : "row is-hidden");
      row.type = "button";
      const image = element("img");
      image.src = item.card;
      image.alt = "";
      image.loading = "lazy";
      const text = element("span", "row-text");
      text.append(element("span", "row-name", item.name), element("span", "row-meta", [item.brand, item.size].filter(Boolean).join(", ")));
      row.append(image, text, item.price == null
        ? element("span", "row-price missing", "Fiyat yok")
        : element("span", "row-price", `${formatPrice(item.price)} ₺`));
      if (!item.visible) row.append(element("span", "row-state", "Gizli"));
      row.addEventListener("click", () => openEditor(item));
      const li = element("li");
      li.append(row);
      ul.append(li);
    }
    list.append(element("h2", "", category), ul);
  }
}

/* ---------- Fiyat listesi ---------- */

function filteredProducts() {
  const query = $("search").value.trim().toLocaleLowerCase("tr");
  return products.filter(p => [p.name, p.brand, p.size, p.category].join(" ").toLocaleLowerCase("tr").includes(query));
}

function renderPrices() {
  const list = $("price-list");
  list.replaceChildren();
  const matches = filteredProducts();
  if (!matches.length) list.append(element("p", "empty", "Aramanıza uyan ürün yok."));
  for (const category of categoryNames()) {
    const items = matches.filter(p => p.category === category);
    if (!items.length) continue;
    list.append(element("h2", "", category));
    for (const item of items) {
      const row = element("div", "price-row");
      const image = element("img");
      image.src = item.card;
      image.alt = "";
      image.loading = "lazy";
      const label = element("label", "", item.name);
      label.htmlFor = `fiyat-${item.id}`;
      const meta = [item.brand, item.size, item.visible ? "" : "sitede gizli"].filter(Boolean).join(", ");
      if (meta) label.append(element("span", "", meta));
      const wrap = element("div", "price-input");
      const input = element("input");
      Object.assign(input, { id: `fiyat-${item.id}`, inputMode: "decimal", maxLength: 16, autocomplete: "off" });
      input.value = priceChanges.has(item.id) ? priceChanges.get(item.id) : formatPrice(item.price);
      input.addEventListener("input", () => {
        if (input.value.trim() === formatPrice(item.price)) priceChanges.delete(item.id);
        else priceChanges.set(item.id, input.value);
        row.classList.toggle("changed", priceChanges.has(item.id));
        updatePriceStatus();
      });
      row.classList.toggle("changed", priceChanges.has(item.id));
      const currency = element("span", "", "₺");
      currency.ariaHidden = "true";
      wrap.append(input, currency);
      row.append(image, label, wrap);
      list.append(row);
    }
  }
  updatePriceStatus();
}

function updatePriceStatus() {
  const count = priceChanges.size;
  $("price-status").textContent = count ? `${count} üründe değişiklik var` : "Değişiklik yok";
  $("save-prices").disabled = count === 0;
}

$("prices").addEventListener("submit", event => {
  event.preventDefault();
  $("price-error").textContent = "";
  const prices = [...priceChanges].map(([id, price]) => ({ id, price }));
  withBusy($("save-prices"), "Kaydediliyor…", async () => {
    try {
      await api("PUT", "/api/fiyatlar", { prices });
      toast(`${prices.length} ürünün fiyatı kaydedildi.`);
      await load();
    } catch (error) {
      if (error.status === 401) return showLogin("Oturumunuz kapandı. Tekrar giriş yapın.");
      $("price-error").textContent = error.message;
    }
  });
});

function showView(next) {
  if (next === view) return;
  if (view === "prices" && priceChanges.size && !confirm("Kaydetmediğiniz fiyatlar silinsin mi?")) return;
  if (view === "prices") { priceChanges.clear(); renderPrices(); }
  view = next;
  for (const tab of document.querySelectorAll("[data-view]")) {
    if (tab.dataset.view === view) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  $("list").hidden = $("add").hidden = view !== "products";
  $("prices").hidden = view !== "prices";
  $("price-error").textContent = "";
}

for (const tab of document.querySelectorAll("[data-view]")) tab.addEventListener("click", () => showView(tab.dataset.view));
window.addEventListener("beforeunload", event => { if (priceChanges.size) event.preventDefault(); });

/* ---------- Fotoğraf kırpma ---------- */

const canvas = $("canvas");
const context = canvas.getContext("2d");
const crop = { image: null, zoom: 1, x: 0, y: 0 };  // x, y: fotoğrafın tuvaldeki sol üst köşesi

const cropScale = () => Math.max(canvas.width / crop.image.naturalWidth, canvas.height / crop.image.naturalHeight) * crop.zoom;

function drawCrop() {
  const width = crop.image.naturalWidth * cropScale();
  const height = crop.image.naturalHeight * cropScale();
  // Fotoğraf çerçeveyi her zaman doldursun.
  crop.x = Math.min(0, Math.max(canvas.width - width, crop.x));
  crop.y = Math.min(0, Math.max(canvas.height - height, crop.y));
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(crop.image, crop.x, crop.y, width, height);
}

function setZoom(zoom) {
  const ratio = zoom / crop.zoom;
  crop.x = canvas.width / 2 - (canvas.width / 2 - crop.x) * ratio;
  crop.y = canvas.height / 2 - (canvas.height / 2 - crop.y) * ratio;
  crop.zoom = zoom;
  drawCrop();
}

function resetPhoto() {
  crop.image = null;
  context.clearRect(0, 0, canvas.width, canvas.height);
  $("file").value = "";
  $("crop").hidden = $("guide").hidden = true;
  $("frame").classList.remove("can-drag");
  $("photo-empty").hidden = false;
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = url;
  });
}

$("file").addEventListener("change", async () => {
  const file = $("file").files[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    Object.assign(crop, { image, zoom: 1 });
    crop.x = (canvas.width - image.naturalWidth * cropScale()) / 2;
    crop.y = (canvas.height - image.naturalHeight * cropScale()) / 2;
    $("zoom").value = 1;
    drawCrop();
    $("crop").hidden = $("guide").hidden = false;
    $("frame").classList.add("can-drag");
    $("photo-empty").hidden = true;
    $("form-error").textContent = "";
    dirty = true;
  } catch {
    $("form-error").textContent = "Bu fotoğraf açılamadı. JPEG veya PNG bir fotoğraf seçin.";
  } finally { URL.revokeObjectURL(url); }
});

$("zoom").addEventListener("input", () => setZoom(Number($("zoom").value)));

let drag = null;
canvas.addEventListener("pointerdown", event => {
  if (!crop.image || drag) return;
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener("pointermove", event => {
  if (!drag || event.pointerId !== drag.id) return;
  const ratio = canvas.width / canvas.clientWidth;
  crop.x += (event.clientX - drag.x) * ratio;
  crop.y += (event.clientY - drag.y) * ratio;
  Object.assign(drag, { x: event.clientX, y: event.clientY });
  drawCrop();
});
for (const type of ["pointerup", "pointercancel"]) canvas.addEventListener(type, () => { drag = null; });

/* ---------- Ürün formu ---------- */

function fillCategories(selected) {
  const select = $("category");
  select.replaceChildren(...categoryNames().map(name => new Option(name, name)), new Option("Yeni kategori ekle…", NEW_CATEGORY));
  if (selected) select.value = selected;
  toggleNewCategory();
}

function toggleNewCategory() {
  $("new-category-field").hidden = $("category").value !== NEW_CATEGORY;
}

function openEditor(item) {
  editing = item;
  resetPhoto();
  $("editor-title").textContent = item ? "Ürünü düzenle" : "Ürün ekle";
  for (const key of ["name", "size", "brand", "description"]) $(key).value = item ? item[key] : "";
  $("price").value = item ? formatPrice(item.price) : "";
  $("new-category").value = "";
  $("visible").checked = item ? item.visible : true;
  $("delete").hidden = !item;
  $("form-error").textContent = "";
  fillCategories(item && item.category);
  dirty = false;
  $("editor").showModal();
  document.querySelector(".fields").scrollTop = 0;
  if (item) {
    loadImage(item.card).then(image => {
      // Bu arada başka ürün açıldıysa veya yeni fotoğraf seçildiyse dokunma.
      if (editing !== item || crop.image) return;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      $("photo-empty").hidden = true;
    }, () => {});
  }
}

function closeEditor() {
  if (dirty && !confirm("Kaydetmediğiniz değişiklikler silinsin mi?")) return;
  $("editor").close();
}

function handleFormError(error) {
  if (error.status === 401) return showLogin("Oturumunuz kapandı. Tekrar giriş yapın.");
  $("form-error").textContent = error.message;
}

async function withBusy(button, label, task) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try { await task(); } finally { button.disabled = false; button.textContent = original; }
}

$("product-form").addEventListener("input", () => { dirty = true; });
$("category").addEventListener("change", () => {
  toggleNewCategory();
  if ($("category").value === NEW_CATEGORY) $("new-category").focus();
});

$("product-form").addEventListener("submit", event => {
  event.preventDefault();
  const isNew = $("category").value === NEW_CATEGORY;
  const body = {
    name: $("name").value.trim(),
    category: (isNew ? $("new-category").value : $("category").value).trim(),
    size: $("size").value,
    brand: $("brand").value,
    description: $("description").value,
    price: $("price").value,
    visible: $("visible").checked
  };
  const fail = (message, field) => { $("form-error").textContent = message; field.focus(); };
  if (!editing && !crop.image) return fail("Fotoğraf seçin.", $("file"));
  if (!body.name) return fail("Ürün adını yazın.", $("name"));
  if (!body.category) return fail("Yeni kategorinin adını yazın.", $("new-category"));
  if (crop.image) body.photo = canvas.toDataURL("image/jpeg", 0.85);
  $("form-error").textContent = "";

  withBusy($("save"), "Kaydediliyor…", async () => {
    try {
      if (editing) await api("PUT", `/api/urunler/${editing.id}`, body);
      else await api("POST", "/api/urunler", body);
      dirty = false;
      $("editor").close();
      toast(!body.visible ? "Kaydedildi. Ürün sitede gizli." : editing ? "Ürün güncellendi." : "Ürün siteye eklendi.");
      await load();
    } catch (error) { handleFormError(error); }
  });
});

$("delete").addEventListener("click", () => {
  if (!confirm(`“${editing.name}” kalıcı olarak silinsin mi? Geri alınamaz. Yalnızca siteden kaldırmak için “Sitede göster” işaretini kaldırabilirsiniz.`)) return;
  withBusy($("delete"), "Siliniyor…", async () => {
    try {
      await api("DELETE", `/api/urunler/${editing.id}`);
      dirty = false;
      $("editor").close();
      toast("Ürün silindi.");
      await load();
    } catch (error) { handleFormError(error); }
  });
});

$("close").addEventListener("click", closeEditor);
$("editor").addEventListener("cancel", event => { event.preventDefault(); closeEditor(); });
$("add").addEventListener("click", () => openEditor(null));
// Arama iki sekmede de çalışır; yazılmış ama kaydedilmemiş fiyatlar kaybolmaz.
$("search").addEventListener("input", () => { renderList(); renderPrices(); });

/* ---------- Giriş ve çıkış ---------- */

$("login-form").addEventListener("submit", event => {
  event.preventDefault();
  $("login-error").textContent = "";
  withBusy(event.submitter || document.querySelector("#login-form button"), "Giriş yapılıyor…", async () => {
    try {
      await api("POST", "/api/giris", { password: $("password").value });
      $("password").value = "";
      await load();
    } catch (error) { $("login-error").textContent = error.message; }
  });
});

$("logout").addEventListener("click", async () => {
  try { await api("POST", "/api/cikis"); showLogin(); } catch (error) { toast(error.message); }
});

load().catch(error => showLogin(error.status === 401 && error.message === "Giriş yapın." ? "" : error.message));
