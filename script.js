const firebaseConfig = {
  apiKey: "AIzaSyBmNFnyHJ10nGijmdAW65_XqgJI_7ob2gE",
  authDomain: "foodconnect-6da85.firebaseapp.com",
  projectId: "foodconnect-6da85",
  storageBucket: "foodconnect-6da85.firebasestorage.app",
  messagingSenderId: "199179948681",
  appId: "1:199179948681:web:9bc744ef2327ba9190ec58",
};

let listingsRef = null;
try {
  if (window.firebase) {
    if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
    listingsRef = firebase.firestore().collection("listings");
  }
} catch (err) {
  console.warn("Firebase init fallback to localStorage:", err);
}

const STORAGE_KEY = "foodconnect_cute_v1_listings";
const USER_KEY = "foodconnect_cute_v1_user";
const THEME_KEY = "foodconnect_cute_v1_theme";

function makeId() {
  return window.crypto?.randomUUID ? crypto.randomUUID() : "id_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
}
const safeGet = (k, fb) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch { return fb; } };
const safeSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

const AREA_COORDS = {
  Koramangala: [12.9352, 77.6245],
  Indiranagar: [12.9784, 77.6408],
  "HSR Layout": [12.9121, 77.6446],
  Jayanagar: [12.9308, 77.5838],
  Whitefield: [12.9698, 77.75],
  "MG Road": [12.9756, 77.6066],
  "Electronic City": [12.8452, 77.6602],
  Malleshwaram: [13.0031, 77.5643],
};
const TYPE_EMOJI = { Veg: "🥦", "Non-Veg": "🍗", Mixed: "🍱" };

function seedData() {
  const now = Date.now();
  return [
    { id: makeId(), donorName: "Berry & Basil Cafe", foodTitle: "Warm paneer rolls & mint chutney", servings: 32, foodType: "Veg", area: "Koramangala", expiresAt: now + 38 * 60 * 1000, claimedBy: null, status: "OPEN" },
    { id: makeId(), donorName: "Spice Courtyard", foodTitle: "Hyderabadi biryani boxes", servings: 24, foodType: "Non-Veg", area: "HSR Layout", expiresAt: now + 115 * 60 * 1000, claimedBy: "Hope Kitchen NGO", status: "CLAIMED" },
    { id: makeId(), donorName: "Cupcake Cloud", foodTitle: "Strawberry muffins & buns", servings: 18, foodType: "Veg", area: "Indiranagar", expiresAt: now + 200 * 60 * 1000, claimedBy: "Robin Hood Army", status: "DELIVERED" },
  ];
}

let selectedRole = "DONOR";
let currentUser = safeGet(USER_KEY, null);
let listings = safeGet(STORAGE_KEY, null);
if (!Array.isArray(listings)) { listings = seedData(); safeSet(STORAGE_KEY, listings); }
let activeTab = currentUser ? (currentUser.role === "DONOR" ? "donor" : currentUser.role === "NGO" ? "feed" : "impact") : "feed";
let mapInstance = null, markerLayer = null, toastTimer;

const esc = (s) => { const d = document.createElement("div"); d.textContent = String(s ?? ""); return d.innerHTML; };
function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg; el.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
}

function setTheme(dark) {
  document.body.classList.toggle("dark", dark);
  try { localStorage.setItem(THEME_KEY, dark ? "1" : "0"); } catch {}
  document.querySelectorAll(".theme-toggle").forEach((b) => (b.textContent = dark ? "☀️" : "🌙"));
}
document.querySelectorAll(".theme-toggle").forEach((b) => b.addEventListener("click", () => setTheme(!document.body.classList.contains("dark"))));
try { setTheme(localStorage.getItem(THEME_KEY) === "1"); } catch {}

function remaining(exp) {
  const diff = exp - Date.now();
  if (diff <= 0) return { label: "Expired", urgent: true };
  const s = Math.floor(diff / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n) => String(n).padStart(2, "0");
  return { label: h ? `${h}h ${p(m)}m ${p(sec)}s` : `${p(m)}m ${p(sec)}s`, urgent: diff < 3600000 };
}

function cardHtml(item, actions = true) {
  const rem = remaining(item.expiresAt);
  const showTimer = item.status === "OPEN" || item.status === "CLAIMED";
  return `
    <article class="food-card ${rem.urgent && item.status === "OPEN" ? "urgent" : ""}" data-id="${item.id}">
      <div class="food-top">
        <div>
          <h3>${esc(item.foodTitle)}</h3>
          <div class="chips">
            <span class="chip">${TYPE_EMOJI[item.foodType] || "🍲"} ${esc(item.foodType)}</span>
            <span class="chip">👥 ${Number(item.servings)}</span>
            <span class="chip">📍 ${esc(item.area)}</span>
            ${showTimer ? `<span class="chip ${rem.urgent ? "urgent-chip" : ""}" data-timer-id="${item.id}">⏱ ${rem.label}</span>` : ""}
          </div>
        </div>
        <span class="status-pill ${item.status}">${item.status}</span>
      </div>
      <div class="food-foot">
        <span>By <strong>${esc(item.donorName)}</strong>${item.claimedBy ? ` · <strong>${esc(item.claimedBy)}</strong>` : ""}</span>
        ${actions ? `<div class="actions">
          ${item.status === "OPEN" ? `<button class="btn-mini mint" data-action="claim">Claim</button>` : ""}
          ${item.status === "CLAIMED" ? `<button class="btn-mini peach" data-action="deliver">Done ✓</button>` : ""}
          <button class="btn-mini ghost" data-action="share">Share</button>
          <button class="btn-mini ghost" data-action="delete">✕</button>
        </div>` : ""}
      </div>
    </article>`;
}

function renderFeed() {
  const q = document.getElementById("search-input").value.trim().toLowerCase();
  const t = document.getElementById("filter-type").value;
  const st = document.getElementById("filter-status").value;
  const list = listings
    .filter((i) => (!q || i.foodTitle.toLowerCase().includes(q) || i.area.toLowerCase().includes(q) || i.donorName.toLowerCase().includes(q)) && (t === "ALL" || i.foodType === t) && (st === "ALL" || i.status === st))
    .sort((a, b) => (a.status === "OPEN") !== (b.status === "OPEN") ? (a.status === "OPEN" ? -1 : 1) : a.expiresAt - b.expiresAt);
  document.getElementById("listings").innerHTML = list.length ? list.map((i) => cardHtml(i, true)).join("") : `<div class="empty">No cozy drops match yet 🍓</div>`;
}

function renderDonorHistory() {
  const mine = listings.filter((i) => currentUser && i.donorName.toLowerCase() === currentUser.name.toLowerCase());
  document.getElementById("donor-history").innerHTML = mine.length ? mine.map((i) => cardHtml(i, false)).join("") : `<div class="empty">Your drops will pop up here ✨</div>`;
}

function renderImpact() {
  const delivered = listings.filter((i) => i.status === "DELIVERED");
  const meals = delivered.reduce((s, i) => s + Number(i.servings || 0), 0);
  document.getElementById("stat-meals").textContent = meals;
  document.getElementById("stat-active").textContent = listings.filter((i) => i.status === "OPEN").length;
  document.getElementById("stat-co2").textContent = `${Math.round(meals * 0.9)} kg`;
  document.getElementById("stat-claimed").textContent = listings.filter((i) => i.status === "CLAIMED").length;
  const d = {}, n = {};
  listings.forEach((i) => { d[i.donorName] = (d[i.donorName] || 0) + Number(i.servings || 0); if (i.claimedBy) n[i.claimedBy] = (n[i.claimedBy] || 0) + 1; });
  document.getElementById("top-donors").innerHTML = Object.entries(d).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="leader"><span>${esc(k)}</span><span>${v}</span></div>`).join("");
  const ne = Object.entries(n).sort((a, b) => b[1] - a[1]);
  document.getElementById("top-ngos").innerHTML = ne.length ? ne.map(([k, v]) => `<div class="leader"><span>${esc(k)}</span><span>${v}</span></div>`).join("") : `<div class="empty">No claims yet</div>`;
}

function updateMap() {
  if (!window.L) return;
  if (!mapInstance) {
    mapInstance = L.map("pickup-map").setView([12.95, 77.62], 12);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "&copy; OpenStreetMap", maxZoom: 18 }).addTo(mapInstance);
    markerLayer = L.layerGroup().addTo(mapInstance);
  }
  markerLayer.clearLayers();
  listings.forEach((item) => {
    if (item.status === "DELIVERED" || item.status === "EXPIRED") return;
    const c = AREA_COORDS[item.area] || [12.9716, 77.5946];
    const rem = remaining(item.expiresAt);
    const color = item.status === "CLAIMED" ? "#ff9770" : rem.urgent ? "#ff5d8f" : "#2ec492";
    const m = L.circleMarker(c, { radius: 10, fillColor: color, color: "#fff", weight: 2.5, fillOpacity: 0.95 });
    m.bindPopup(`<strong>${esc(item.foodTitle)}</strong><br/>${esc(item.area)} · ${Number(item.servings)}<br/><a href="https://www.google.com/maps/search/?api=1&query=${c[0]},${c[1]}" target="_blank" rel="noopener">Directions →</a>`);
    markerLayer.addLayer(m);
  });
  setTimeout(() => mapInstance.invalidateSize(), 120);
}

function renderTabs() {
  document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === activeTab));
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("hidden", p.id !== `tab-${activeTab}`));
  if (activeTab === "map") updateMap();
}
function renderAll() { renderFeed(); renderDonorHistory(); renderImpact(); if (activeTab === "map") updateMap(); }
function renderApp() {
  const lv = document.getElementById("login-view"), av = document.getElementById("app-view");
  if (!currentUser) { lv.classList.remove("hidden"); av.classList.add("hidden"); return; }
  lv.classList.add("hidden"); av.classList.remove("hidden");
  document.getElementById("user-pill").textContent = `${currentUser.role} · ${currentUser.name}`;
  renderTabs(); renderAll();
}

function startFirestoreSync() {
  if (!listingsRef) return;
  listingsRef.onSnapshot((snap) => {
    if (snap.empty) {
      seedData().forEach((item) => listingsRef.doc(item.id).set(item).catch(() => {}));
      return;
    }
    listings = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    safeSet(STORAGE_KEY, listings);
    renderAll();
  }, (err) => {
    console.warn("Firestore listener error:", err);
  });
}

document.querySelectorAll(".role-btn").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".role-btn").forEach((x) => x.classList.remove("active"));
  b.classList.add("active"); selectedRole = b.dataset.role;
}));
document.getElementById("demo-fill-btn").addEventListener("click", () => {
  document.getElementById("login-name").value = selectedRole === "DONOR" ? "Berry & Basil Cafe" : selectedRole === "NGO" ? "Hope Kitchen NGO" : "City Food Admin";
  document.getElementById("login-email").value = "demo@foodconnect.org";
  toast("Demo filled ✨");
});
document.getElementById("login-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = document.getElementById("login-name").value.trim(), email = document.getElementById("login-email").value.trim();
  if (!name || !email) return toast("Fill name & email!");
  currentUser = { name, email, role: selectedRole };
  safeSet(USER_KEY, currentUser);
  activeTab = selectedRole === "DONOR" ? "donor" : selectedRole === "NGO" ? "feed" : "impact";
  renderApp(); toast(`Hey ${name}! 💖`);
});
document.getElementById("logout-btn").addEventListener("click", () => { currentUser = null; try { localStorage.removeItem(USER_KEY); } catch {} renderApp(); });
document.querySelectorAll(".tab-btn").forEach((b) => b.addEventListener("click", () => { activeTab = b.dataset.tab; renderTabs(); }));

document.getElementById("food-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const mins = Number(document.getElementById("pickup-minutes").value);
  const newItem = {
    id: makeId(), donorName: currentUser?.name || "Donor", foodTitle: document.getElementById("food-title").value.trim(),
    servings: Number(document.getElementById("servings").value), foodType: document.getElementById("food-type").value,
    area: document.getElementById("area").value, expiresAt: Date.now() + mins * 60000, claimedBy: null, status: "OPEN",
  };
  listings.unshift(newItem);
  safeSet(STORAGE_KEY, listings);
  if (listingsRef) listingsRef.doc(newItem.id).set(newItem).catch(() => {});
  e.target.reset(); document.getElementById("servings").value = 25;
  renderAll(); toast("Dropped into feed 🎉");
});

document.getElementById("listings").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-action]"); if (!btn) return;
  const id = btn.closest(".food-card")?.dataset.id, action = btn.dataset.action;
  const item = listings.find((i) => i.id === id); if (!item) return;
  if (action === "claim") {
    item.status = "CLAIMED"; item.claimedBy = currentUser?.name || "Partner NGO";
    if (listingsRef) listingsRef.doc(id).update({ status: item.status, claimedBy: item.claimedBy }).catch(() => {});
    toast("Claimed! 🚚");
  } else if (action === "deliver") {
    item.status = "DELIVERED";
    if (listingsRef) listingsRef.doc(id).update({ status: item.status }).catch(() => {});
    toast("Delivered! 💚");
  } else if (action === "share") {
    navigator.clipboard?.writeText(`FoodConnect: ${item.foodTitle} (${item.servings}, ${item.area}) - ${item.status}`).catch(() => {});
    toast("Copied! 📋"); return;
  } else if (action === "delete") {
    listings = listings.filter((i) => i.id !== id);
    if (listingsRef) listingsRef.doc(id).delete().catch(() => {});
    toast("Removed");
  }
  safeSet(STORAGE_KEY, listings); renderAll();
});

["search-input", "filter-type", "filter-status"].forEach((id) => document.getElementById(id).addEventListener("input", renderFeed));
document.getElementById("reset-demo").addEventListener("click", () => {
  const fresh = seedData();
  listings = fresh;
  safeSet(STORAGE_KEY, listings);
  if (listingsRef) fresh.forEach((item) => listingsRef.doc(item.id).set(item).catch(() => {}));
  renderAll(); toast("Demo reset ✨");
});

setInterval(() => {
  let changed = false;
  listings.forEach((i) => {
    if (i.status === "OPEN" && i.expiresAt <= Date.now()) {
      i.status = "EXPIRED"; changed = true;
      if (listingsRef) listingsRef.doc(i.id).update({ status: "EXPIRED" }).catch(() => {});
    }
  });
  if (changed) { safeSet(STORAGE_KEY, listings); renderAll(); return; }
  document.querySelectorAll("[data-timer-id]").forEach((el) => {
    const item = listings.find((i) => i.id === el.dataset.timerId);
    if (!item || item.status === "DELIVERED") return;
    const rem = remaining(item.expiresAt);
    el.textContent = `⏱ ${rem.label}`; el.classList.toggle("urgent-chip", rem.urgent);
  });
}, 1000);

renderApp();
startFirestoreSync();
