const main = document.querySelector("#main");
const phone = "905323506005";
const ALL = "Tümü";
// products listesi /urunler.js adresinden gelir; kategoriler ürünlerin sırasına göre oluşur.
const categories = [...new Set(products.map(({ category }) => category))];
const productId = new URLSearchParams(location.search).get("urun");
const product = products.find(({ id }) => String(id) === productId);

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

// Fiyat kuruş olarak gelir; boşsa ürünün fiyatı girilmemiştir.
const formatPrice = kurus => new Intl.NumberFormat("tr-TR", {
  style: "currency", currency: "TRY", minimumFractionDigits: kurus % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(kurus / 100);
const hasPrice = item => Number.isInteger(item.price);

const fullName = ({ brand, name, size }) => `${brand ? `${brand} ` : ""}${name}${size ? ` (${size})` : ""}`;

function whatsappLink(message) {
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

function renderCard(item) {
  const meta = [item.brand, item.size].filter(Boolean).join(", ");
  return `<li><a class="card" href="?urun=${item.id}">
    <span class="card-photo"><img src="${escapeHtml(item.card)}" alt="" width="640" height="800" loading="lazy" decoding="async"></span>
    <span class="card-label">
      <span class="card-name">${escapeHtml(item.name)}</span>
      <span class="card-meta">${escapeHtml(meta)}</span>
      ${hasPrice(item) ? `<span class="card-price">${formatPrice(item.price)}</span>` : ""}
    </span>
  </a></li>`;
}

const renderShelf = items => `<ul class="shelf">${items.map(renderCard).join("")}</ul>`;

function showCatalog() {
  main.innerHTML = `<section class="hero">
    <div class="container hero-copy">
      <h1>Erbaa’dan sofranıza.</h1>
      <p>Salamura bağ yaprağı, pekmez, salça ve yöresel kahvaltılıklar. Ürünü seçin, WhatsApp’tan sipariş verin.</p>
      <a class="button button-primary" href="#urunler">Ürünleri gör</a>
    </div>
    <div class="hero-shelf" aria-hidden="true">
      ${[2, 14, 22].map(id => `<img src="assets/kart-${id}.webp" alt="" width="640" height="800">`).join("")}
    </div>
  </section>
  <section class="catalog" id="urunler" aria-labelledby="catalog-title">
    <h2 class="visually-hidden" id="catalog-title">Ürünler</h2>
    <div class="filter-bar">
      <div class="container filters" role="group" aria-label="Ürün kategorileri">
        ${[ALL, ...categories].map(category => `<button type="button" data-category="${escapeHtml(category)}">${escapeHtml(category)}</button>`).join("")}
      </div>
    </div>
    <p class="visually-hidden" id="product-count" aria-live="polite"></p>
    <div class="container" id="shelves"></div>
  </section>`;

  const shelves = document.querySelector("#shelves");
  const count = document.querySelector("#product-count");
  const catalog = document.querySelector("#urunler");
  const buttons = [...document.querySelectorAll("[data-category]")];

  function showCategory(selected) {
    const visible = selected === ALL ? categories : [selected];
    let total = 0;
    shelves.innerHTML = visible.map(category => {
      const items = products.filter(item => item.category === category);
      total += items.length;
      return `<section class="shelf-group">
        <h3>${escapeHtml(category)}</h3>
        ${renderShelf(items)}
      </section>`;
    }).join("");
    count.textContent = `${total} ürün gösteriliyor`;
    for (const button of buttons) {
      button.setAttribute("aria-pressed", String(button.dataset.category === selected));
    }
  }

  for (const button of buttons) {
    button.addEventListener("click", () => {
      showCategory(button.dataset.category);
      // Çubuğu kaydır: seçilen düğme dar ekranda tam görünsün.
      const bar = button.parentElement;
      bar.scrollTo({ left: button.offsetLeft - (bar.clientWidth - button.offsetWidth) / 2 });
      // Liste aşağı kaydırılmışsa seçilen rafın başına dön.
      if (catalog.getBoundingClientRect().top < 0) catalog.scrollIntoView();
    });
  }

  showCategory(ALL);
  if (location.hash === "#urunler") catalog.scrollIntoView();
}

function showDetail(item) {
  const { id, name, size, brand, category, description } = item;
  document.title = `${[name, size].filter(Boolean).join(", ")} | La Vigne`;
  const order = whatsappLink(hasPrice(item)
    ? `Merhaba, “${fullName(item)}” ürününü (${formatPrice(item.price)}) sipariş etmek istiyorum. Teslimat bilgisi alabilir miyim?`
    : `Merhaba, “${fullName(item)}” ürününü sipariş etmek istiyorum. Fiyat ve teslimat bilgisi alabilir miyim?`);
  const facts = [["Marka", brand], [/\d/.test(size) ? "Net miktar" : "Boy / ambalaj", size], ["Kategori", category]].filter(([, value]) => value);

  // Önce aynı ürünün diğer boyları, sonra aynı kategoriden ürünler.
  const related = products
    .filter(other => other.id !== id && other.category === category)
    .sort((a, b) => (b.name === name) - (a.name === name))
    .slice(0, 4);

  main.innerHTML = `<div class="container detail">
    <a class="back-link" href="index.html#urunler">← Tüm ürünler</a>
    <article class="detail-layout">
      <picture>
        <source media="(max-width: 760px)" srcset="${escapeHtml(item.card)}" width="640" height="800">
        <img class="detail-image" src="${escapeHtml(item.photo)}" alt="${escapeHtml(fullName(item))}" width="810" height="1080">
      </picture>
      <div class="detail-copy">
        <h1>${escapeHtml(name)}</h1>
        ${hasPrice(item) ? `<p class="detail-price">${formatPrice(item.price)}</p>` : ""}
        ${description ? `<p class="detail-text">${escapeHtml(description)}</p>` : ""}
        <dl>${facts.map(([term, value]) => `<div><dt>${term}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>
        <div class="order">
          <a class="button button-primary" href="${escapeHtml(order)}" target="_blank" rel="noopener">WhatsApp’tan sipariş ver</a>
        </div>
        <p class="detail-note">${hasPrice(item) ? "Teslimat bilgisini" : "Fiyat ve teslimat bilgisini"} WhatsApp’tan paylaşıyoruz.</p>
      </div>
    </article>
    ${related.length ? `<section class="shelf-group">
      <h2>Aynı raftan</h2>
      ${renderShelf(related)}
    </section>` : ""}
  </div>`;
  document.body.classList.add("has-order-bar");
}

if (product) {
  showDetail(product);
} else if (productId !== null) {
  document.title = "Ürün bulunamadı | La Vigne";
  main.innerHTML = `<div class="container detail"><h1>Ürün bulunamadı</h1><p class="detail-text">Bu bağlantıdaki ürün katalogda yok.</p><a class="button button-primary" href="index.html#urunler">Ürünleri gör</a></div>`;
} else {
  showCatalog();
}
