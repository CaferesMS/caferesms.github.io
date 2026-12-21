// Münster Food Map

// ---------- Supabase (Anmeldung + gemeinsame Bewertungen) ----------
// Öffentliche Werte aus dem Supabase-Dashboard (Project Settings → API Keys).
// Der Publishable key darf im Code stehen; die Daten schützen die Regeln (RLS) in der Datenbank.
// Leer gelassen: Die Seite läuft wie bisher nur mit Bewertungen im Browser.
const SUPABASE_URL = "https://twefxhdrwjmkmlepvfcf.supabase.co";
const SUPABASE_KEY = "sb_publishable_A-nOpkkEaJrswkmZ5QXdOA_MM_jgSR7";
// Aus dem Namen wird intern eine Schein-E-Mail gebaut (es werden keine Mails verschickt)
const LOGIN_DOMAIN = "nutzer.foodmap.invalid";

// Mittelpunkt: Innenstadt Münster (Prinzipalmarkt / Dom)
const MUENSTER_CENTER = [51.9607, 7.6261];
const START_ZOOM = 14;

// Stadtgebiet Münster als Begrenzungsrahmen: Süd, West, Nord, Ost
const MUENSTER_BBOX = [51.84, 7.47, 52.06, 7.78];

// Öffentliche Overpass-Server (falls einer überlastet ist, wird der nächste probiert)
const OVERPASS_SERVERS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];

// Geladene Orte werden im Browser zwischengespeichert, damit die Seite
// auch funktioniert, wenn die Overpass-Server gerade überlastet sind.
const CACHE_KEY = "foodmap-places-v1";
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 Tage

// Farben passend zu --cafe / --restaurant in style.css
const TYPES = {
  cafe: {
    label: "Café",
    color: "#6b3a1c",
    icon: "☕",
    criteria: ["coffee", "ambiance", "price"],
  },
  restaurant: {
    label: "Restaurant",
    color: "#7a1228",
    icon: "🍽️",
    criteria: ["food", "service", "ambiance", "price"],
  },
  bar: {
    label: "Bar",
    color: "#1b2a5c",
    icon: "🍸",
    criteria: ["drinks", "mood", "service", "price"],
    // kleine Erklärungen, die nur bei Bars gelten
    hints: { service: "Warten auf Einlass und Getränke" },
  },
};

// OpenStreetMap-Arten → unsere Kategorien
// (Imbisse wie Dönerläden zählen als Restaurant, Kneipen und Biergärten als Bar)
const AMENITY_TYPES = {
  cafe: "cafe",
  restaurant: "restaurant",
  fast_food: "restaurant",
  bar: "bar",
  pub: "bar",
  biergarten: "bar",
};

// Genauere Art fürs Etikett, z. B. „Restaurant · Döner“
function subtypeOf(tags) {
  const cuisine = (tags.cuisine || "").toLowerCase();
  if (/kebab|döner|doener|doner/.test(cuisine)) return "Döner";
  if (tags.amenity === "fast_food") return "Imbiss";
  if (tags.amenity === "pub") return "Kneipe";
  if (tags.amenity === "biergarten") return "Biergarten";
  return "";
}

// Bewertungskriterien (je 1–5 Sterne). Die Gesamtnote ist der Durchschnitt.
const CRITERIA = {
  coffee: { label: "Kaffee", best: "Bester Kaffee" },
  food: { label: "Essen", best: "Bestes Essen" },
  drinks: { label: "Getränke", best: "Beste Drinks" },
  mood: { label: "Stimmung", best: "Beste Stimmung" },
  service: { label: "Service", best: "Bester Service" },
  ambiance: { label: "Ambiente", best: "Bestes Ambiente" },
  price: { label: "Preis", best: "Bester Preis", hint: "5★ = preiswert" },
};

// Kleine Erklärung unter einem Kriterium: erst die der Kategorie (z. B. Service bei Bars), sonst die allgemeine
function hintFor(type, criterion) {
  return TYPES[type]?.hints?.[criterion] || CRITERIA[criterion].hint || "";
}

// Handy-Ansicht (gleiche Grenze wie in style.css)
const mobileQuery = window.matchMedia("(max-width: 768px)");
const isMobile = () => mobileQuery.matches;

// ---------- Karte ----------

const map = L.map("map").setView(MUENSTER_CENTER, START_ZOOM);

// „Mein Standort“-Button unter den Zoom-Knöpfen
const LocateControl = L.Control.extend({
  options: { position: "topleft" },
  onAdd() {
    const bar = L.DomUtil.create("div", "leaflet-bar");
    const btn = L.DomUtil.create("a", "locate-btn", bar);
    btn.href = "#";
    btn.title = "Mein Standort";
    btn.setAttribute("role", "button");
    btn.setAttribute("aria-label", "Mein Standort");
    btn.innerHTML = `
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
           stroke-linecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>
      </svg>`;
    L.DomEvent.disableClickPropagation(bar);
    L.DomEvent.on(btn, "click", (event) => {
      L.DomEvent.preventDefault(event);
      locateUser();
    });
    this.button = btn;
    return bar;
  },
});
const locateControl = new LocateControl().addTo(map);

// „Ort hinzufügen“-Button: eigenes Café/Restaurant auf der Karte anlegen
const AddPlaceControl = L.Control.extend({
  options: { position: "topleft" },
  onAdd() {
    const bar = L.DomUtil.create("div", "leaflet-bar add-place-bar");
    const btn = L.DomUtil.create("a", "add-place-btn", bar);
    btn.href = "#";
    btn.title = "Neues Café oder Restaurant hinzufügen";
    btn.setAttribute("role", "button");
    btn.setAttribute("aria-label", "Neuen Ort hinzufügen");
    btn.innerHTML = `
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"
           stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`;
    L.DomEvent.disableClickPropagation(bar);
    L.DomEvent.on(btn, "click", (event) => {
      L.DomEvent.preventDefault(event);
      startAddPlace();
    });
    this.button = btn;
    return bar;
  },
});
const addPlaceControl = new AddPlaceControl().addTo(map);

let userMarker = null;
let userAccuracy = null;

function locateUser() {
  if (!("geolocation" in navigator)) {
    showTemporaryError("Dein Browser unterstützt keine Standortabfrage.");
    return;
  }
  locateControl.button.classList.add("loading");
  map.locate({ enableHighAccuracy: true, timeout: 15000 });
}

map.on("locationfound", (event) => {
  locateControl.button.classList.remove("loading");
  locateControl.button.classList.add("active");

  if (!userMarker) {
    userAccuracy = L.circle(event.latlng, {
      radius: event.accuracy,
      color: "#1a73e8",
      weight: 1,
      fillOpacity: 0.1,
      interactive: false,
    }).addTo(map);
    userMarker = L.circleMarker(event.latlng, {
      radius: 8,
      color: "#fff",
      weight: 3,
      fillColor: "#1a73e8",
      fillOpacity: 1,
    })
      .bindTooltip("Du bist hier")
      .addTo(map);
  } else {
    userMarker.setLatLng(event.latlng);
    userAccuracy.setLatLng(event.latlng).setRadius(event.accuracy);
  }
  map.flyTo(event.latlng, Math.max(map.getZoom(), 16), { duration: 0.8 });
});

map.on("locationerror", (event) => {
  locateControl.button.classList.remove("loading");
  const message =
    event.code === 1
      ? "Standortzugriff wurde nicht erlaubt. Du kannst ihn in den Browser-Einstellungen freigeben."
      : "Dein Standort konnte nicht ermittelt werden.";
  showTemporaryError(message);
});

// OpenStreetMap-Kacheln; der ruhigere, moderne Look kommt per CSS (.leaflet-tile-pane)
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende',
}).addTo(map);

// Eigene Ebene pro Typ, damit man sie später filtern kann
const layers = {
  cafe: L.layerGroup().addTo(map),
  restaurant: L.layerGroup().addTo(map),
  bar: L.layerGroup().addTo(map),
};

// ---------- Hilfsfunktionen ----------

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

function formatAddress(tags) {
  const street = [tags["addr:street"], tags["addr:housenumber"]]
    .filter(Boolean)
    .join(" ");
  const city = [tags["addr:postcode"], tags["addr:city"]]
    .filter(Boolean)
    .join(" ");
  return [street, city].filter(Boolean).join(", ");
}

let statusTimer = null;

// onRetry: optionale Funktion für einen „Erneut versuchen“-Button
function setStatus(message, isError = false, onRetry = null) {
  const el = document.getElementById("status");
  clearTimeout(statusTimer);
  if (!message) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.textContent = message;
  el.classList.toggle("error", isError);
  el.classList.remove("success");

  if (onRetry) {
    const retry = document.createElement("button");
    retry.textContent = "Erneut versuchen";
    retry.className = "retry";
    retry.onclick = onRetry;
    el.append(retry);
  }
}

function showTemporaryError(message) {
  setStatus(message, true);
  statusTimer = setTimeout(() => setStatus(""), 6000);
}

function showSuccess(message) {
  setStatus(message);
  document.getElementById("status").classList.add("success");
  statusTimer = setTimeout(() => setStatus(""), 4000);
}

function readCache() {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (cached && Array.isArray(cached.elements)) return cached;
  } catch (err) {
    console.warn("Cache unlesbar:", err);
  }
  return null;
}

function writeCache(elements, ownSavedAt = null) {
  try {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ savedAt: Date.now(), ownSavedAt, elements })
    );
  } catch (err) {
    console.warn("Cache konnte nicht gespeichert werden:", err);
  }
}

// ---------- Daten von OpenStreetMap laden ----------

function buildQuery() {
  const bbox = MUENSTER_BBOX.join(",");
  return `
    [out:json][timeout:60];
    (
      nwr["amenity"~"^(${Object.keys(AMENITY_TYPES).join("|")})$"](${bbox});
    );
    out center tags;
  `;
}

async function fetchPlaces() {
  const body = "data=" + encodeURIComponent(buildQuery());
  let lastError;

  for (const url of OVERPASS_SERVERS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      // Überlastete Server antworten manchmal mit "200", aber einer HTML-Fehlerseite
      const data = JSON.parse(await response.text());
      if (!Array.isArray(data.elements)) throw new Error("Unerwartete Antwort");
      return data.elements;
    } catch (err) {
      lastError = err;
      console.warn(`Overpass-Server ${url} fehlgeschlagen:`, err);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

function addMarker(element) {
  const tags = element.tags || {};
  const type = AMENITY_TYPES[tags.amenity];
  if (!type) return;

  // Knoten haben lat/lon, Gebäude (ways/relations) einen Mittelpunkt "center"
  const lat = element.lat ?? element.center?.lat;
  const lon = element.lon ?? element.center?.lon;
  if (lat == null || lon == null) return;

  const place = {
    key: `${element.type}/${element.id}`, // eindeutige OSM-ID, z. B. "node/123"
    name: tags.name || (type === "bar" ? "Unbenannte Bar" : `Unbenanntes ${TYPES[type].label}`),
    type,
    subtype: subtypeOf(tags),
    address: formatAddress(tags),
    editing: false,
    logoCandidates: logoCandidates(tags),
  };
  // Logo schon bekannt? ("" = hat keins). Ohne mögliche Quelle: gar nicht erst suchen.
  if (place.key in logoCache.places) place.logo = logoCache.places[place.key] || null;
  else if (place.logoCandidates.length === 0) place.logo = null;

  place.marker = L.marker([lat, lon], {
    icon: buildIcon(place),
    title: place.name, // Tooltip beim Drüberfahren + Barrierefreiheit
    riseOnHover: true,
  })
    // Funktion statt fester HTML-Text: Inhalt wird bei jedem Öffnen neu gebaut
    .bindPopup(() => renderPopup(place), {
      minWidth: 260,
      maxWidth: 300,
      // Kleine Bildschirme: Popup scrollt, statt über den Rand zu ragen
      maxHeight: Math.max(260, Math.round(window.innerHeight * (isMobile() ? 0.5 : 0.7))),
      // Auf dem Handy Platz für das Panel unten lassen
      // Desktop: links Platz für die schwebende Seitenleiste lassen
      autoPanPaddingTopLeft: [isMobile() ? 16 : 380, 16],
      // Desktop: rechts Platz für das Detail-Menü lassen
      autoPanPaddingBottomRight: [isMobile() ? 16 : 360, isMobile() ? 170 : 16],
    })
    .on("popupopen", () => selectPlace(place))
    .on("popupclose", () => {
      place.editing = false;
      place.side = null; // beim nächsten Öffnen wieder die Hauptseite
      deselectPlace(place);
    })
    .addTo(layers[type]);

  place.rank = rankOf(place.key);
  places.set(place.key, place);
  styleMarker(place);
  return place;
}

// ---------- Bewertungen ----------

const RATINGS_KEY = "foodmap-ratings-v1";
const places = new Map(); // "node/123" -> Ort mit Marker
let ratings = loadRatings(); // "node/123" -> { stars, comment, visited, name, type, updatedAt }

function loadRatings() {
  try {
    return JSON.parse(localStorage.getItem(RATINGS_KEY)) || {};
  } catch (err) {
    console.warn("Bewertungen unlesbar:", err);
    return {};
  }
}

function saveRatings() {
  // Angemeldet: Bewertungen liegen online (cloudSave), der Browser-Speicher bleibt unangetastet
  if (isLoggedIn()) return;
  localStorage.setItem(RATINGS_KEY, JSON.stringify(ratings));
}

// ---------- Bewertungen der anderen ----------
const others = new Map(); // "node/123" -> [{ userId, author, stars, scores, comment, visited, updatedAt }]
const profilesById = new Map(); // user id -> { id, display_name, fav_cafe, fav_cafe_name, ... }
let customPlaces = []; // selbst angelegte Orte aus der Datenbank
const cloud = { client: null, user: null, displayName: "" };

function isLoggedIn() {
  return !!cloud.user;
}

function othersFor(key) {
  return others.get(key) || [];
}

// ---------- Orte „umdrehen“: zusätzlich in einer anderen Kategorie bewerten ----------
// Jeder Ort hat seine Hauptkategorie (so erscheint er auf der Karte). Zusätzlich kann
// er als Café, Restaurant oder Bar bewertet werden. Diese Bewertungen haben einen
// eigenen Schlüssel mit Endung, z. B. "node/123@cafe", und den Typ der Endung.
const SIDE_PATTERN = /@(cafe|restaurant|bar)$/;

function baseKey(key) {
  return key.replace(SIDE_PATTERN, "");
}

// Kategorie aus der Endung ("node/1@bar" → "bar"), sonst null
function sideOfKey(key) {
  return key.match(SIDE_PATTERN)?.[1] || null;
}

function isSideKey(key) {
  return SIDE_PATTERN.test(key);
}

// Schlüssel eines Ortes für eine Kategorie (Hauptkategorie → ohne Endung)
function keyForType(place, type) {
  return !type || type === place.type ? place.key : `${place.key}@${type}`;
}

// Alle Schlüssel eines Ortes: Hauptkategorie + die beiden anderen Seiten
function allSideKeys(key) {
  return [key, ...Object.keys(TYPES).map((t) => `${key}@${t}`)];
}

function isRatedByAnyone(key) {
  return allSideKeys(key).some((k) => !!ratings[k] || othersFor(k).length > 0);
}

// Welche Seite des Ortes gerade gezeigt wird
function sideType(place) {
  return place.side && place.side !== place.type ? place.side : place.type;
}

function sideKey(place) {
  return keyForType(place, sideType(place));
}

function isFlipped(place) {
  return sideType(place) !== place.type;
}

// Ort-Daten für die gerade gezeigte Seite (für Lieblingsorte: Schlüssel bleibt der Ort)
function sideInfo(place) {
  return { ...place, type: sideType(place) };
}

// Text wie „als Bar bewertet“ für Liste und Ranking
function sideLabel(type, primaryType) {
  const as = `als ${TYPES[type].label} bewertet`;
  return primaryType ? `${as} (${TYPES[primaryType].label})` : as;
}

// Knöpfe „Auch als: ☕ Café · 🍸 Bar“
function flipButtonHtml(place) {
  const current = sideType(place);
  const buttons = Object.keys(TYPES)
    .filter((t) => t !== current)
    .map((t) => {
      // Punkt am Knopf: auf dieser Seite gibt es schon Bewertungen
      const k = keyForType(place, t);
      const has = !!ratings[k] || othersFor(k).length > 0;
      const back = t === place.type;
      return `<button type="button" class="flip-btn flip-${t}${back ? " back" : ""}" data-flip="${t}"
          title="${back ? "Zurück zur Hauptseite" : `Diesen Ort als ${TYPES[t].label} bewerten`}">
          <span>${TYPES[t].icon} ${TYPES[t].label}</span>
          ${has ? '<span class="flip-dot" title="Hier gibt es schon Bewertungen"></span>' : ""}
        </button>`;
    })
    .join("");
  return `<span class="flip-row"><span class="flip-label"><span class="flip-icon" aria-hidden="true">⟲</span> Bewerten als</span>${buttons}</span>`;
}

// Lieblingsort in einer anderen Kategorie (z. B. Restaurant als Lieblingsbar) → passende Seite öffnen
function favSideKey(key, type) {
  const place = key && places.get(key);
  return place ? keyForType(place, type) : key;
}

function bindFlipButton(container, place) {
  container.querySelectorAll("[data-flip]").forEach((btn) => {
    btn.onclick = () => {
      place.side = btn.dataset.flip === place.type ? null : btn.dataset.flip;
      place.editing = false;
      place.flipAnim = true;
      refreshPopup(place);
    };
  });
}

// Feste Farbe pro Person für das Namens-Kürzel
function hueFor(id) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h) % 360;
}

// HTML-Block „Von Freunden“ für Popup und rechtes Menü
function renderCommunityHtml(key) {
  const list = othersFor(key);
  if (!list.length) return "";
  const avg = average(list.map((r) => r.stars));
  const rows = [...list]
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .map(
      (r) => `
      <li class="friend-rating">
        <span class="friend-avatar" style="--h:${hueFor(r.userId)}" aria-hidden="true">${escapeHtml(
          r.author.slice(0, 1).toUpperCase()
        )}</span>
        <span class="friend-main">
          <span class="friend-name">${escapeHtml(r.author)}</span>
          ${r.comment ? `<span class="friend-comment">${escapeHtml(r.comment)}</span>` : ""}
          ${r.visited ? `<span class="friend-date">Besucht am ${formatDate(r.visited)}</span>` : ""}
        </span>
        <span class="place-stars ${scoreTier(r.stars)}">${formatScore(r.stars)}★</span>
      </li>`
    )
    .join("");
  return `
    <div class="community">
      <div class="community-head">
        <span>Von Freunden</span>
        <span class="community-avg">Ø ${formatScore(avg)} · ${list.length} ${list.length === 1 ? "Bewertung" : "Bewertungen"}</span>
      </div>
      <ul class="friend-list">${rows}</ul>
    </div>`;
}

function todayIso() {
  return new Date().toLocaleDateString("sv-SE"); // Format JJJJ-MM-TT
}

function formatDate(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

// Sterne als HTML, auf halbe Sterne gerundet: 3,5 → ★★★⯪☆
function starString(stars) {
  const rounded = Math.round(stars * 2) / 2;
  const full = Math.floor(rounded);
  const half = rounded - full === 0.5;
  return "★".repeat(full) + (half ? '<span class="star-half">☆</span>' : "") + "☆".repeat(5 - full - (half ? 1 : 0));
}

// Einzelnote anzeigen: 4 → "4", 4.5 → "4,5"
function formatStarValue(value) {
  return Number.isInteger(value) ? String(value) : formatScore(value);
}

// 4.333 -> "4,3"
function formatScore(value) {
  return value.toLocaleString("de-DE", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

// Farbstufe für eine Note: grün (super) bis rot (schwach)
function scoreTier(value) {
  if (value >= 4.5) return "tier-top";
  if (value >= 3.5) return "tier-good";
  if (value >= 2.5) return "tier-ok";
  return "tier-low";
}

function average(values) {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

// Note für ein Kriterium oder "overall" (Gesamt); undefined, wenn nicht vorhanden
function scoreFor(rating, criterion) {
  if (!rating) return undefined;
  if (criterion === "overall") return rating.stars;
  return rating.scores?.[criterion];
}

// Bewertete Orte: größer, goldener Rand und Sternzahl über dem Marker
// ---------- Marker-Icons ----------

// Kleine Symbole (Strichzeichnungen, 24×24)
const ICON_SVG = {
  cafe: `<svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M17 8h1a4 4 0 1 1 0 8h-1"/>
      <path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/>
      <path d="M7 2.5c-.6.8-.6 1.7 0 2.5M11 2.5c-.6.8-.6 1.7 0 2.5"/>
    </svg>`,
  restaurant: `<svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 2v7a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2V2"/>
      <path d="M7 2v20"/>
      <path d="M20 15V2a5 5 0 0 0-5 5v6a2 2 0 0 0 2 2h3Zm0 0v7"/>
    </svg>`,
  bar: `<svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 3h16l-8 9Z"/>
      <path d="M12 12v8M7.5 21h9"/>
      <path d="M15.5 3.5 18 1"/>
    </svg>`,
};

// Lange Namen kürzen: an einer Wortgrenze abschneiden, sonst hart mit „…“
function shortName(name, max = 18) {
  if (name.length <= max) return name;
  const cut = name.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > max / 2 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.\-–]+$/, "") + "…";
}

// Logo als <img>, sonst das Standard-Symbol (Tasse / Besteck)
function logoImg(place) {
  return `<img src="${escapeHtml(place.logo)}" alt="" referrerpolicy="no-referrer" draggable="false">`;
}

function placeSymbol(place) {
  return place?.logo ? logoImg(place) : ICON_SVG[place.type];
}

// Für den Marker: Restaurant-Bewertung zuerst, sonst die Café-Bewertung des Restaurants
function markerRating(place) {
  return allSideKeys(place.key).map((k) => ratings[k]).find(Boolean);
}

function markerFriends(place) {
  const main = othersFor(place.key);
  return main.length ? main : allSideKeys(place.key).map(othersFor).find((l) => l.length) || [];
}

function buildIcon(place) {
  const rating = markerRating(place);
  const friends = markerFriends(place);
  // Eigene Note hat Vorrang; sonst der Durchschnitt der Freunde
  const score = rating ? rating.stars : friends.length ? average(friends.map((r) => r.stars)) : null;
  const label = place.name.startsWith("Unbenannt") ? "" : shortName(place.name);
  // Logos etwas größer, damit man sie erkennt
  const size = (score != null ? 34 : 28) + (place.logo ? 4 : 0);
  const state = rating ? " is-rated" : friends.length ? " is-community" : "";

  return L.divIcon({
    className: `place-marker place-marker-${place.type}${state}`,
    html: `
      <div class="pin${place.logo ? " has-logo" : ""}">
        ${placeSymbol(place)}
        ${
          score != null
            ? `<span class="pin-score ${scoreTier(score)}${rating ? "" : " community"}">${formatScore(score)}</span>`
            : ""
        }
      </div>
      ${label ? `<div class="pin-label">${escapeHtml(label)}</div>` : ""}
    `,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -(size / 2 + 1)],
  });
}

// Icon nur austauschen, wenn sich etwas Sichtbares geändert hat
function styleMarker(place) {
  const rating = markerRating(place);
  const friends = markerFriends(place);
  const friendsKey = friends.map((r) => r.stars).join(",");
  const iconKey = `${rating ? `rated-${rating.stars}` : "plain"}|${friendsKey}|${place.logo || ""}`;
  if (place.iconKey === iconKey) return;

  place.iconKey = iconKey;
  place.marker.setIcon(buildIcon(place));
  // neues Element: Ausblendung durch das Zoom-Raster wiederherstellen
  place.marker.getElement()?.classList.toggle("is-hidden", !!place.hidden);
  place.marker.getElement()?.classList.toggle("is-minor", !!place.minor);
  // Bewertete Orte liegen über den anderen
  place.marker.setZIndexOffset(rating ? 1000 : friends.length ? 500 : 0);
}

// ---------- Logos der Cafés und Restaurants ----------
// Quelle 1: das Website-Logo (Favicon) der eigenen Homepage, über den Favicon-Dienst von Google
// Quelle 2: das Markenlogo bei Wikidata/Wikimedia Commons (für Ketten wie Vapiano)
// Gibt es keins (oder nur ein winziges), bleibt das Standard-Symbol.

const LOGO_CACHE_KEY = "foodmap-logos-v1";
const LOGO_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000; // 14 Tage
const LOGO_MIN_SIZE = 32; // kleinere Favicons sind meist Platzhalter oder unscharf
const logoCache = readLogoCache();
let brandsReady = Promise.resolve();
let saveLogoTimer;

function readLogoCache() {
  try {
    const c = JSON.parse(localStorage.getItem(LOGO_CACHE_KEY));
    if (c && Date.now() - c.savedAt < LOGO_CACHE_MAX_AGE_MS) return c;
  } catch {}
  return { savedAt: Date.now(), places: {}, brands: {} };
}

function saveLogoCache() {
  clearTimeout(saveLogoTimer);
  saveLogoTimer = setTimeout(() => {
    try {
      localStorage.setItem(LOGO_CACHE_KEY, JSON.stringify(logoCache));
    } catch {}
  }, 1000);
}

function websiteHost(url) {
  if (!url) return null;
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname;
  } catch {
    return null;
  }
}

function logoCandidates(tags) {
  const list = [];
  const host = websiteHost(tags.website || tags["contact:website"]);
  if (host) list.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
  if (/^Q\d+$/.test(tags["brand:wikidata"] || "")) list.push({ brand: tags["brand:wikidata"] });
  return list;
}

// Markenlogos aller Ketten mit einer einzigen Anfrage pro 50 Marken holen
async function fetchBrandLogos(elements) {
  const ids = [...new Set(elements.map((e) => e.tags?.["brand:wikidata"]))].filter(
    (id) => /^Q\d+$/.test(id || "") && !(id in logoCache.brands)
  );
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    try {
      const url =
        "https://www.wikidata.org/w/api.php?action=wbgetentities&props=claims&format=json&origin=*&ids=" +
        chunk.join("|");
      const data = await fetch(url).then((r) => r.json());
      for (const id of chunk) {
        const file = data.entities?.[id]?.claims?.P154?.[0]?.mainsnak?.datavalue?.value;
        logoCache.brands[id] = file
          ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=128`
          : "";
      }
      saveLogoCache();
    } catch (err) {
      console.warn("Markenlogos nicht geladen:", err);
    }
  }
}

// Lädt ein Bild probeweise; true, wenn es groß genug ist
function imageOk(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.referrerPolicy = "no-referrer";
    const timer = setTimeout(() => resolve(false), 8000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img.naturalWidth >= LOGO_MIN_SIZE);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(false);
    };
    img.src = url;
  });
}

async function resolveLogo(place) {
  place.logoPending = true;
  let found = "";
  for (const candidate of place.logoCandidates) {
    let url = candidate;
    if (typeof candidate !== "string") {
      await brandsReady;
      url = logoCache.brands[candidate.brand];
    }
    if (url && (await imageOk(url))) {
      found = url;
      break;
    }
  }
  place.logoPending = false;
  logoCache.places[place.key] = found;
  saveLogoCache();
  if (!found || places.get(place.key) !== place) return;

  place.logo = found;
  styleMarker(place);
  if (detail.selectedKey === place.key || detail.lastKey === place.key) renderDetail();
}

// Nur Logos für Orte laden, die gerade sichtbar sind (spart Anfragen)
function loadVisibleLogos() {
  const bounds = map.getBounds().pad(0.2);
  places.forEach((place) => {
    if (place.logo !== undefined || place.logoPending || place.hidden) return;
    if (!layers[place.type].hasLayer(place.marker)) return;
    if (!bounds.contains(place.marker.getLatLng())) return;
    resolveLogo(place);
  });
}
map.on("moveend", loadVisibleLogos);

// Namen erst ab einer gewissen Zoomstufe zeigen, sonst wird es zu voll:
// bewertete Orte ab Zoom 15, alle anderen ab Zoom 17
function updateLabelVisibility() {
  const zoom = map.getZoom();
  const container = map.getContainer();
  container.classList.toggle("labels-rated", zoom >= 15);
  container.classList.toggle("labels-all", zoom >= 17);
}
map.on("zoomend", updateLabelVisibility);
updateLabelVisibility();

// ---------- Je weiter reingezoomt, desto mehr Orte ----------
// Die Karte wird in ein unsichtbares Raster geteilt; pro Feld wird nur ein Ort
// gezeigt. Beim Reinzoomen werden die Felder (in Metern) kleiner, also
// erscheinen mehr Orte. Ab Zoom 17 sind alle sichtbar.
// Bewertete Orte und der gerade ausgewählte Ort sind immer sichtbar.
// Weit rausgezoomt stehen die bewerteten Orte im Vordergrund: unbewertete
// gibt es dann nur vereinzelt, kleiner und blasser, und nicht direkt neben bewerteten.
const SHOW_ALL_ZOOM = 17;
const CELL_SIZE = { 12: 220, 13: 160, 14: 90, 15: 50, 16: 34 }; // Feldgröße in Bildschirmpixeln
const RATED_FOCUS_ZOOM = 14; // bis zu dieser Zoomstufe: Fokus auf bewertete Orte

function cellSizeFor(zoom) {
  if (zoom >= SHOW_ALL_ZOOM) return 0;
  return CELL_SIZE[Math.round(zoom)] || 280; // noch weiter raus: sehr große Felder
}

// Feste Reihenfolge pro Ort, damit beim Verschieben nichts flackert
function rankOf(key) {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return h >>> 0;
}

function priority(place) {
  if (place.key === detail.selectedKey) return 4e9 + 2;
  if (isRatedByAnyone(place.key)) return 4e9 + 1;
  // Orte mit Namen vor unbenannten
  return (place.name.startsWith("Unbenannt") ? 0 : 2e9) + (place.rank % 2e9);
}

function declutterMarkers() {
  const zoom = map.getZoom();
  const cell = cellSizeFor(zoom);
  const ratedFocus = zoom <= RATED_FOCUS_ZOOM;
  const taken = new Set();

  const onMap = [...places.values()].filter((p) => layers[p.type].hasLayer(p.marker));
  onMap.sort((a, b) => priority(b) - priority(a));

  for (const place of onMap) {
    let show = true;
    const always = priority(place) > 4e9; // bewertet oder ausgewählt
    if (cell) {
      // Raster in Weltkoordinaten: bleibt beim Verschieben der Karte gleich
      const pt = map.project(place.marker.getLatLng(), zoom);
      const cx = Math.floor(pt.x / cell);
      const cy = Math.floor(pt.y / cell);
      if (taken.has(`${cx}:${cy}`) && !always) show = false;
      taken.add(`${cx}:${cy}`);
      // Rausgezoomt: auch die Nachbarfelder freihalten, damit bewertete Orte herausstechen
      if (always && ratedFocus) {
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) taken.add(`${cx + dx}:${cy + dy}`);
      }
    }
    place.hidden = !show;
    const el = place.marker.getElement();
    el?.classList.toggle("is-hidden", !show);
    place.minor = ratedFocus && !always;
    el?.classList.toggle("is-minor", place.minor);
  }
  loadVisibleLogos();
}
map.on("zoomend", declutterMarkers);

function refreshPopup(place) {
  // Erst neu zeichnen, wenn der Klick fertig verarbeitet ist. Sonst ist der
  // geklickte Knopf schon aus dem Popup entfernt, Leaflet hält den Klick für
  // einen Klick auf die Karte und schließt das Popup (Bearbeiten ging nicht).
  setTimeout(() => {
    styleMarker(place);
    if (place.marker.isPopupOpen()) {
      place.marker.getPopup().update();
    }
    updateView();
  }, 0);
}

function renderPopup(place) {
  const el = document.createElement("div");
  el.className = "popup";
  // Tastatureingaben (z. B. Pfeiltasten im Kommentarfeld) nicht an die Karte weitergeben
  L.DomEvent.on(el, "keydown", L.DomEvent.stopPropagation);

  const type = sideType(place);
  const key = sideKey(place);
  if (place.flipAnim) {
    el.classList.add("flip-in"); // kleine Dreh-Animation beim Umdrehen
    place.flipAnim = false;
  }
  el.classList.toggle("is-flipped", isFlipped(place));
  if (isFlipped(place)) el.dataset.side = sideType(place);

  el.innerHTML = `
    <strong>${escapeHtml(place.name)}</strong>
    <span class="popup-type-row">
      <span class="popup-type ${type}">${TYPES[type].icon} ${TYPES[type].label}${
        !isFlipped(place) && place.subtype ? ` · ${escapeHtml(place.subtype)}` : ""
      }</span>
      ${isFlipped(place) ? `<span class="popup-side-hint">eigentlich ${TYPES[place.type].label}</span>` : ""}
    </span>
    ${flipButtonHtml(place)}
    ${place.address ? `<div class="popup-address">${escapeHtml(place.address)}</div>` : ""}
    ${place.custom ? `<div class="popup-custom">➕ Hinzugefügt von ${escapeHtml(authorName(place.custom.createdBy))}</div>` : ""}
    ${favoriteButtonHtml(sideInfo(place), true)}
  `;
  bindFavoriteButton(el, sideInfo(place));
  bindFlipButton(el, place);

  const rating = ratings[key];
  const community = renderCommunityHtml(key);
  if (rating && !place.editing) {
    el.append(renderRatingView(place, rating));
    if (community) el.insertAdjacentHTML("beforeend", community);
  } else {
    // Noch nicht selbst bewertet: erst zeigen, was die Freunde sagen
    if (community && !place.editing) el.insertAdjacentHTML("beforeend", community);
    el.append(renderRatingForm(place, rating));
  }
  return el;
}

function renderRatingView(place, rating) {
  const view = document.createElement("div");
  view.className = "rating-view" + (place.justSaved ? " just-saved" : "");
  place.justSaved = false;

  const criteriaRows = TYPES[sideType(place)].criteria
    .filter((c) => rating.scores?.[c] != null)
    .map(
      (c) => `
        <div class="criterion-row c-${c}">
          <span class="criterion-label">${CRITERIA[c].label}</span>
          <span class="criterion-stars" aria-label="${rating.scores[c]} von 5 Sternen">${starString(rating.scores[c])}</span>
        </div>`
    )
    .join("");

  view.innerHTML = `
    <div class="overall">
      <span class="overall-score ${scoreTier(rating.stars)}">${formatScore(rating.stars)}</span>
      <span class="overall-side">
        <span class="stars-display" aria-hidden="true">${starString(rating.stars)}</span>
        <span class="overall-label">Gesamt</span>
      </span>
    </div>
    ${criteriaRows ? `<div class="criteria-list">${criteriaRows}</div>` : ""}
    ${rating.visited ? `<div class="rating-date">Besucht am ${formatDate(rating.visited)}</div>` : ""}
    ${rating.comment ? `<p class="rating-comment">${escapeHtml(rating.comment)}</p>` : ""}
    <div class="popup-actions">
      <button type="button" class="btn btn-secondary" data-action="edit">Bearbeiten</button>
      <button type="button" class="btn btn-danger" data-action="delete">Löschen</button>
    </div>
  `;

  view.querySelector('[data-action="edit"]').onclick = () => {
    place.editing = true;
    refreshPopup(place);
  };
  view.querySelector('[data-action="delete"]').onclick = () => {
    const key = sideKey(place);
    const what = isSideKey(key) ? `${TYPES[sideOfKey(key)].label}-Bewertung` : "Bewertung";
    if (!confirm(`${what} für „${place.name}“ löschen?`)) return;
    delete ratings[key];
    saveRatings();
    cloudDelete(key);
    refreshPopup(place);
  };
  return view;
}

function renderRatingForm(place, rating) {
  const type = sideType(place);
  const key = sideKey(place);
  const criteria = TYPES[type].criteria;

  // Startwerte: bestehende Einzelnoten, bei alten Bewertungen (nur Gesamtnote) diese übernehmen
  const scores = {};
  criteria.forEach((c) => {
    // ältere Bar-Bewertungen hatten „Ambiente“ statt „Stimmung“
    scores[c] = rating?.scores?.[c] ?? (c === "mood" ? rating?.scores?.ambiance : undefined) ?? (rating ? Math.round(rating.stars) : 0);
  });

  const form = document.createElement("form");
  form.className = "rating-form";
  form.innerHTML = `
    <div class="form-label">${isFlipped(place) ? `Deine Bewertung als ${TYPES[type].label}` : "Deine Bewertung"}</div>
    <div class="criteria-input">
      ${criteria
        .map(
          (c) => `
          <div class="criterion-input c-${c}" data-criterion="${c}">
            <span class="criterion-text">
              <span class="criterion-label">${CRITERIA[c].label}</span>
              ${hintFor(type, c) ? `<span class="criterion-hint">${hintFor(type, c)}</span>` : ""}
            </span>
            <span class="star-input" role="radiogroup" aria-label="${CRITERIA[c].label}">
              ${[1, 2, 3, 4, 5]
                .map(
                  (n) =>
                    `<button type="button" class="star" data-value="${n}" role="radio" aria-label="${CRITERIA[c].label}: ${n} Stern${n > 1 ? "e" : ""}">★</button>`
                )
                .join("")}
            </span>
          </div>`
        )
        .join("")}
    </div>
    <div class="half-hint">Halber Stern: länger auf den Stern zeigen – am Handy gedrückt halten.</div>
    <div class="overall-preview" aria-live="polite"></div>
    <label class="form-label">
      Kommentar <span class="optional">(optional)</span>
      <textarea name="comment" rows="3" maxlength="500" placeholder="Was war gut, was nicht?"></textarea>
    </label>
    <label class="form-label">
      Besucht am <span class="optional">(optional)</span>
      <input type="date" name="visited" max="${todayIso()}">
    </label>
    <div class="popup-actions">
      <button type="submit" class="btn btn-primary">Speichern</button>
      ${rating ? '<button type="button" class="btn btn-secondary" data-action="cancel">Abbrechen</button>' : ""}
    </div>
  `;

  form.comment.value = rating?.comment || "";
  form.visited.value = rating ? rating.visited || "" : todayIso();

  const saveButton = form.querySelector('[type="submit"]');
  const preview = form.querySelector(".overall-preview");
  const allRated = () => criteria.every((c) => scores[c] > 0);

  function updateStars() {
    form.querySelectorAll(".criterion-input").forEach((row) => {
      const value = scores[row.dataset.criterion];
      row.querySelectorAll(".star").forEach((btn) => {
        const n = Number(btn.dataset.value);
        btn.classList.toggle("active", n <= value);
        btn.classList.toggle("half", n - 0.5 === value);
        btn.setAttribute("aria-checked", String(n === Math.ceil(value)));
      });
    });
    saveButton.disabled = !allRated();
    preview.innerHTML = allRated()
      ? `Gesamt: <strong>${formatScore(average(criteria.map((c) => scores[c])))}★</strong>`
      : `Bitte alle ${criteria.length} Kriterien bewerten.`;
  }

  // Halbe Sterne: mit der Maus etwas länger auf einem Stern bleiben (er wird dann halb
  // gefüllt angezeigt) und klicken – am Handy den Stern gedrückt halten.
  const HALF_DELAY_MS = 550;

  function setScore(row, value) {
    scores[row.dataset.criterion] = value;
    updateStars();
    // Sterne nacheinander „aufploppen“ lassen
    row.querySelectorAll(".star.active, .star.half").forEach((star, i) => {
      restartAnimation(star, "pop");
      star.style.animationDelay = `${i * 40}ms`;
    });
    restartAnimation(preview, "bump");
  }

  form.querySelectorAll(".criterion-input").forEach((row) => {
    row.querySelectorAll(".star").forEach((btn) => {
      const n = Number(btn.dataset.value);
      let hoverTimer;
      let pressTimer;
      let longPressed = false;

      const disarm = () => {
        clearTimeout(hoverTimer);
        btn.classList.remove("half-armed");
      };

      btn.addEventListener("pointerenter", (e) => {
        if (e.pointerType !== "mouse" || n === 1) return;
        hoverTimer = setTimeout(() => btn.classList.add("half-armed"), HALF_DELAY_MS);
      });
      btn.addEventListener("pointerleave", disarm);

      btn.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "mouse" || n === 1) return;
        longPressed = false;
        pressTimer = setTimeout(() => {
          longPressed = true;
          setScore(row, n - 0.5);
          navigator.vibrate?.(15);
        }, HALF_DELAY_MS);
      });
      ["pointerup", "pointercancel"].forEach((type) =>
        btn.addEventListener(type, () => clearTimeout(pressTimer))
      );
      // Langes Drücken soll kein Kontextmenü öffnen
      btn.addEventListener("contextmenu", (e) => e.preventDefault());

      btn.addEventListener("click", () => {
        if (longPressed) {
          longPressed = false; // Klick nach langem Drücken ignorieren
          return;
        }
        const half = btn.classList.contains("half-armed");
        disarm();
        setScore(row, half ? n - 0.5 : n);
      });
    });
  });
  updateStars();

  form.onsubmit = (event) => {
    event.preventDefault();
    if (!allRated()) return;
    ratings[key] = {
      stars: average(criteria.map((c) => scores[c])), // Gesamtnote
      scores: { ...scores },
      comment: form.comment.value.trim(),
      visited: form.visited.value,
      name: place.name,
      type,
      updatedAt: new Date().toISOString(),
    };
    saveRatings();
    cloudSave([key]);
    place.editing = false;
    place.justSaved = true; // für die „Gespeichert“-Animation
    refreshPopup(place);
    setTimeout(() => pulseMarker(place), 0);
  };

  const cancel = form.querySelector('[data-action="cancel"]');
  if (cancel) {
    cancel.onclick = () => {
      place.editing = false;
      refreshPopup(place);
    };
  }
  return form;
}

function showPlaces(elements) {
  Object.values(layers).forEach((layer) => layer.clearLayers());
  places.clear();
  brandsReady = fetchBrandLogos(elements);
  elements.forEach(addMarker);
  customPlaces.forEach(addCustomMarker); // selbst angelegte Orte wieder dazu
  updateView();

  const cafes = layers.cafe.getLayers().length;
  const restaurants = layers.restaurant.getLayers().length;
  console.log(`${cafes} Cafés und ${restaurants} Restaurants angezeigt.`);
}

// Eigene Kopie der Orte (wird nur bei Änderungen neu geschrieben);
// erst wenn sie über 2 Monate alt ist, zusätzlich Overpass fragen
const OWN_PLACES_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000;

async function fetchOwnPlaces() {
  try {
    const response = await fetch("places.json", { cache: "no-cache" });
    if (!response.ok) return null;
    const data = await response.json();
    if (!Array.isArray(data.elements) || data.elements.length === 0 || !data.savedAt) return null;
    return data;
  } catch (err) {
    console.warn("places.json nicht geladen:", err);
    return null;
  }
}

async function loadPlaces(forceRefresh = false) {
  const cached = readCache();

  // Gespeicherte Daten sofort anzeigen
  if (cached) showPlaces(cached.elements);
  else setStatus("Lade Cafés und Restaurants …");

  // Bei jedem Öffnen die eigene Kopie (places.json, täglich per GitHub Action
  // aktualisiert) prüfen: klein, schnell und unabhängig von Overpass
  const own = await fetchOwnPlaces();
  if (own) {
    if (!cached || cached.ownSavedAt !== own.savedAt) {
      writeCache(own.elements, own.savedAt);
      showPlaces(own.elements);
    }
    if (!forceRefresh && Date.now() - own.savedAt < OWN_PLACES_MAX_AGE_MS) {
      setStatus("");
      return;
    }
  } else if (cached && !forceRefresh && Date.now() - cached.savedAt < CACHE_MAX_AGE_MS) {
    setStatus("");
    return;
  }

  setStatus(
    cached ? "Aktualisiere Cafés und Restaurants …" : "Lade Cafés und Restaurants …"
  );
  try {
    const elements = await fetchPlaces();
    writeCache(elements);
    showPlaces(elements);
    setStatus("");
  } catch (err) {
    console.error(err);
    if (cached) {
      // Alte Daten sind noch sichtbar, also einfach weiterarbeiten
      setStatus("");
    } else {
      setStatus(
        "Die Kartenserver sind gerade überlastet. Die Orte konnten nicht geladen werden.",
        true,
        () => loadPlaces(true)
      );
    }
  }
}

// ---------- Seitenleiste: Suche, Filter, Liste ----------

const ui = {
  search: document.getElementById("search"),
  cafe: document.getElementById("filter-cafe"),
  restaurant: document.getElementById("filter-restaurant"),
  bar: document.getElementById("filter-bar"),
  onlyRated: document.getElementById("filter-rated"),
  minStars: document.getElementById("filter-min"),
  criterion: document.getElementById("filter-criterion"),
  sort: document.getElementById("sort"),
  list: document.getElementById("place-list"),
  title: document.getElementById("list-title"),
};

const MAX_SEARCH_RESULTS = 50;

function normalize(text) {
  return text.toLocaleLowerCase("de").trim();
}

function currentFilters() {
  return {
    query: normalize(ui.search.value),
    types: { cafe: ui.cafe.checked, restaurant: ui.restaurant.checked, bar: ui.bar.checked },
    onlyRated: ui.onlyRated.checked,
    minStars: Number(ui.minStars.value),
    criterion: ui.criterion.value, // "overall" oder z. B. "coffee"
  };
}

// Prüft, ob ein Ort (oder eine Bewertung ohne geladenen Ort) zu den Filtern passt
function matchesFilters(entry, filters) {
  const rating = ratings[entry.key];
  if (!filters.types[entry.type]) return false;
  // Kriterium gibt es nur bei einem Typ (z. B. Kaffee nur bei Cafés)
  if (filters.criterion !== "overall" && !TYPES[entry.type].criteria.includes(filters.criterion)) {
    return false;
  }
  if (filters.onlyRated && !rating) return false;
  if (filters.minStars > 0) {
    const score = scoreFor(rating, filters.criterion);
    if (score == null || score < filters.minStars) return false;
  }
  if (filters.query && !normalize(entry.name).includes(filters.query)) return false;
  return true;
}

// Marker ein- oder ausblenden
function applyFiltersToMap(filters) {
  places.forEach((place) => {
    const layer = layers[place.type];
    // Orte, die zusätzlich z. B. als Café bewertet wurden, erscheinen auch bei Café-Filtern
    // (z. B. „Bester Kaffee“) – auf der Karte aber weiter in ihrer Hauptkategorie
    const visible =
      matchesFilters(place, filters) ||
      Object.keys(TYPES).some((t) => {
        const k = keyForType(place, t);
        return k !== place.key && !!ratings[k] && matchesFilters({ ...place, key: k, type: t }, filters);
      });
    if (visible && !layer.hasLayer(place.marker)) {
      layer.addLayer(place.marker);
      styleMarker(place); // Tooltip nach erneutem Hinzufügen wiederherstellen
    } else if (!visible && layer.hasLayer(place.marker)) {
      layer.removeLayer(place.marker);
    }
  });
}

function sortEntries(entries, criterion) {
  const by = ui.sort.value;
  const stars = (e) => scoreFor(ratings[e.key], criterion) ?? 0;
  const date = (e) => {
    const r = ratings[e.key];
    return r ? r.visited || r.updatedAt.slice(0, 10) : "";
  };
  const byName = (a, b) => a.name.localeCompare(b.name, "de");

  return entries.sort((a, b) => {
    if (by === "rating") return stars(b) - stars(a) || byName(a, b);
    if (by === "date") return date(b).localeCompare(date(a)) || byName(a, b);
    return byName(a, b);
  });
}

function renderList(filters) {
  let entries;
  if (filters.query) {
    // Suche: alle geladenen Orte durchsuchen, bewertet oder nicht
    entries = [...places.values()].filter((p) => matchesFilters(p, filters));
    ui.title.textContent = `Suchergebnisse (${entries.length})`;
  } else {
    // Sonst: nur meine Bewertungen (auch wenn der Ort gerade nicht geladen ist)
    entries = Object.entries(ratings)
      .map(([key, r]) => {
        const place = places.get(baseKey(key));
        if (isSideKey(key)) {
          // z. B. Bar-Bewertung eines Restaurants: eigener Eintrag als Bar
          return { key, name: r.name, type: r.type, logo: place?.logo, sideOf: place?.type || null, isSide: true };
        }
        return place || { key, name: r.name, type: r.type };
      })
      .filter((e) => matchesFilters(e, filters));
    ui.title.textContent = `Meine Bewertungen (${entries.length})`;
  }

  const criterion = filters.criterion;
  const criterionLabel = criterion === "overall" ? "" : CRITERIA[criterion].label;
  if (criterionLabel) ui.title.textContent += ` · ${criterionLabel}`;

  sortEntries(entries, criterion);
  // Platz 1 hervorheben, wenn nach Bewertung sortiert wird
  const bestKey =
    ui.sort.value === "rating" && scoreFor(ratings[entries[0]?.key], criterion) != null
      ? entries[0].key
      : null;
  const shown = entries.slice(0, MAX_SEARCH_RESULTS);

  ui.list.innerHTML = "";
  if (shown.length === 0) {
    const empty = document.createElement("li");
    empty.className = "list-empty";
    empty.textContent = filters.query
      ? "Keine Treffer."
      : Object.keys(ratings).length === 0
        ? "Noch keine Bewertungen. Klick auf einen Marker auf der Karte, um loszulegen."
        : "Keine Bewertungen passen zu den Filtern.";
    ui.list.append(empty);
    return;
  }

  shown.forEach((entry, index) => {
    const rating = ratings[entry.key];
    const score = scoreFor(rating, criterion);
    const onMap = places.has(baseKey(entry.key));
    const isBest = entry.key === bestKey;
    const meta = [entry.isSide ? sideLabel(entry.type, entry.sideOf) : TYPES[entry.type].label];
    if (!entry.isSide && entry.subtype) meta[0] += ` · ${entry.subtype}`;
    if (isBest) meta.unshift(criterion === "overall" ? "Top-Bewertung" : CRITERIA[criterion].best);
    if (rating?.visited) meta.push(formatDate(rating.visited));
    if (!onMap) meta.push("nicht auf der Karte");

    const li = document.createElement("li");
    li.className = "list-in";
    li.style.setProperty("--i", Math.min(index, 12)); // gestaffeltes Einblenden
    li.innerHTML = `
      <button type="button" class="place-item ${entry.type}${isBest ? " best" : ""}" ${onMap ? "" : "disabled"}>
        <span class="place-icon ${entry.type}${!isBest && entry.logo ? " has-logo" : ""}" aria-hidden="true">${
          isBest ? "🏆" : entry.logo ? logoImg(entry) : TYPES[entry.type].icon
        }</span>
        <span class="place-main">
          <span class="place-name">${escapeHtml(entry.name)}</span>
          <span class="place-meta">${escapeHtml(meta.join(" · "))}</span>
        </span>
        ${score != null ? `<span class="place-stars ${scoreTier(score)}">${formatScore(score)}★</span>` : ""}
      </button>
    `;
    if (onMap) li.querySelector("button").onclick = () => focusPlace(entry.key);
    ui.list.append(li);
  });

  if (entries.length > shown.length) {
    const more = document.createElement("li");
    more.className = "list-empty";
    more.textContent = `… und ${entries.length - shown.length} weitere. Suche genauer eingrenzen.`;
    ui.list.append(more);
  }
}

// Karte zum Ort bewegen und Popup öffnen
// key mit "@cafe" öffnet die Café-Seite eines Restaurants
function focusPlace(key, keepSide = false) {
  const place = places.get(baseKey(key));
  if (!place) return;
  const target = place.marker.getLatLng();
  const zoom = Math.max(map.getZoom(), 17);

  // Auf dem Handy das Panel einklappen, damit die Karte sichtbar ist
  setSheetOpen(false);
  // closePopup setzt Bearbeiten-Modus und Seite zurück
  const wantsEdit = place.editing;
  const side = keepSide ? place.side : sideOfKey(key);
  map.closePopup();
  place.editing = wantsEdit;
  place.side = side;
  map.once("moveend", () => place.marker.openPopup());
  map.flyTo(target, zoom, { duration: 0.6 });
}

function updateView() {
  const filters = currentFilters();
  applyFiltersToMap(filters);
  renderList(filters);
  renderDetail(); // Bewertung im rechten Menü aktuell halten
  renderHeaderStats();
  declutterMarkers();
}

// Kleine Kennzahlen oben in der Kopfzeile
function renderHeaderStats() {
  const el = document.getElementById("header-stats");
  const all = Object.values(ratings);
  if (all.length === 0) {
    el.hidden = true;
    return;
  }
  const count = (t) => all.filter((r) => r.type === t).length;
  el.hidden = false;
  el.innerHTML = `
    <span class="stat"><b>${all.length}</b> bewertet</span>
    ${Object.keys(TYPES)
      .map((t) => `<span class="stat stat-${t}">${TYPES[t].icon} <b>${count(t)}</b></span>`)
      .join("")}
    <span class="stat stat-avg">Ø <b>${formatScore(average(all.map((r) => r.stars)))}</b></span>`;
}

// ---------- Rechtes Menü: ausgewählter Ort ----------

const LAST_PLACE_KEY = "foodmap-last-place";
const detail = {
  panel: document.getElementById("detail-panel"),
  toggle: document.getElementById("detail-toggle"),
  card: document.getElementById("detail-card"),
  selectedKey: null, // Ort, dessen Popup gerade offen ist
  lastKey: localStorage.getItem(LAST_PLACE_KEY), // zuletzt ausgewählter Ort
  tab: "place", // "place" | "ranking" | "profiles"
  rankType: "all", // Ranking-Filter: "all" | "cafe" | "restaurant" | "bar"
  openProfile: null, // aufgeklapptes Profil (user id)
};

function setDetailOpen(open) {
  detail.panel.classList.toggle("collapsed", !open);
  detail.toggle.setAttribute("aria-expanded", String(open));
  detail.toggle.title = open ? "Menü einklappen" : "Menü ausklappen";
}

function setDetailTab(tab) {
  detail.tab = tab;
  detail.panel.querySelectorAll(".panel-tab").forEach((btn) => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  detail.card.parentElement.scrollTop = 0;
  renderDetail();
}

detail.panel.querySelectorAll(".panel-tab").forEach((btn) => {
  btn.addEventListener("click", () => setDetailTab(btn.dataset.tab));
});

function selectPlace(place) {
  detail.selectedKey = place.key;
  detail.lastKey = place.key;
  localStorage.setItem(LAST_PLACE_KEY, place.key);
  setDetailTab("place");
  // Auf dem Handy verdeckt das Menü sonst das Popup: dort nur auf Wunsch ausklappen
  if (!isMobile()) setDetailOpen(true);
}

function deselectPlace(place) {
  if (detail.selectedKey !== place.key) return;
  detail.selectedKey = null;
  // nichts ausgewählt → einklappen (aber nicht, wenn gerade Ranking/Profile angeschaut werden)
  if (detail.tab === "place") setDetailOpen(false);
  else renderDetail();
}

detail.toggle.addEventListener("click", () => {
  const open = detail.panel.classList.contains("collapsed");
  if (open) renderDetail(); // beim Ausklappen den letzten Ort zeigen
  setDetailOpen(open);
});

function renderDetail() {
  if (detail.tab === "ranking") return renderRanking();
  if (detail.tab === "profiles") return renderProfiles();
  renderPlaceTab();
}

// Ort öffnen (aus Ranking oder Profil); nicht geladene Orte gehen nicht
function goToPlace(key) {
  if (places.has(baseKey(key))) focusPlace(key);
  else showTemporaryError("Dieser Ort ist gerade nicht auf der Karte geladen.");
}

// Alle Bewertungen eines Ortes: eigene + die der anderen
function allRatingsFor(key) {
  const list = othersFor(key).map((r) => ({ ...r }));
  if (ratings[key]) list.push({ ...ratings[key], userId: cloud.user?.id || "me", author: cloud.displayName || "Du", mine: true });
  return list;
}

function placeInfo(key) {
  const place = places.get(baseKey(key));
  if (place && isSideKey(key)) return { ...place, key, type: sideOfKey(key), isSide: true, sideOf: place.type };
  if (place) return place;
  const any = allRatingsFor(key)[0];
  return any ? { key, name: any.name, type: any.type, address: "" } : null;
}

function miniIcon(info) {
  return `<span class="place-icon ${info.type}${info.logo ? " has-logo" : ""}" aria-hidden="true">${
    info.logo ? logoImg(info) : TYPES[info.type].icon
  }</span>`;
}

// ---------- Reiter „Ranking“: alle bewerteten Orte nach Durchschnitt ----------
function renderRanking() {
  const keys = new Set([...Object.keys(ratings), ...others.keys()]);
  const entries = [...keys]
    .map((key) => {
      const list = allRatingsFor(key);
      const info = placeInfo(key);
      return info && list.length ? { key, info, avg: average(list.map((r) => r.stars)), count: list.length } : null;
    })
    .filter((e) => e && (detail.rankType === "all" || e.info.type === detail.rankType))
    .sort((a, b) => b.avg - a.avg || b.count - a.count || a.info.name.localeCompare(b.info.name, "de"));

  const medals = ["🥇", "🥈", "🥉"];
  const rows = entries
    .map(
      (e, i) => `
      <li>
        <button type="button" class="rank-item${i < 3 ? " top" : ""}" data-key="${escapeHtml(e.key)}">
          <span class="rank-pos">${medals[i] || i + 1}</span>
          ${miniIcon(e.info)}
          <span class="place-main">
            <span class="place-name">${escapeHtml(e.info.name)}</span>
            <span class="place-meta">${e.info.isSide ? sideLabel(e.info.type, e.info.sideOf) : TYPES[e.info.type].label} · ${e.count} ${e.count === 1 ? "Bewertung" : "Bewertungen"}</span>
          </span>
          <span class="place-stars ${scoreTier(e.avg)}">${formatScore(e.avg)}★</span>
        </button>
      </li>`
    )
    .join("");

  const seg = (value, label) =>
    `<button type="button" class="seg-btn${detail.rankType === value ? " active" : ""}" data-rank="${value}">${label}</button>`;

  detail.card.innerHTML = `
    <div class="tab-head">
      <h2>Ranking</h2>
      <p>${isLoggedIn() ? "Durchschnitt aller Bewertungen von dir und deinen Freunden." : "Deine Bewertungen. Melde dich an, um auch die deiner Freunde zu sehen."}</p>
    </div>
    <div class="seg">${seg("all", "Alle")}${seg("cafe", "☕ Cafés")}${seg("restaurant", "🍽️ Restaurants")}${seg("bar", "🍸 Bars")}</div>
    ${rows ? `<ol class="rank-list">${rows}</ol>` : `<p class="tab-empty">Noch keine Bewertungen.</p>`}`;

  detail.card.querySelectorAll("[data-rank]").forEach((btn) => {
    btn.onclick = () => {
      detail.rankType = btn.dataset.rank;
      renderRanking();
    };
  });
  detail.card.querySelectorAll(".rank-item").forEach((btn) => {
    btn.onclick = () => goToPlace(btn.dataset.key);
  });
}

// ---------- Reiter „Profile“: alle angemeldeten Nutzer ----------
function renderProfiles() {
  if (!isLoggedIn()) {
    detail.card.innerHTML = `
      <div class="tab-head">
        <h2>Profile</h2>
        <p>Melde dich an, um die Profile deiner Freunde, ihre Bewertungen und Lieblingsorte zu sehen.</p>
      </div>
      <div class="detail-actions"><button type="button" class="btn btn-primary" data-action="login">Anmelden</button></div>`;
    detail.card.querySelector('[data-action="login"]').onclick = openLogin;
    return;
  }

  // Bewertungen pro Person sammeln
  const byUser = new Map();
  const addTo = (userId, key, r) => {
    if (!byUser.has(userId)) byUser.set(userId, []);
    byUser.get(userId).push({ key, ...r });
  };
  Object.entries(ratings).forEach(([key, r]) => addTo(cloud.user.id, key, r));
  others.forEach((list, key) => list.forEach((r) => addTo(r.userId, key, r)));

  const people = [...profilesById.values()].sort((a, b) => {
    if (a.id === cloud.user.id) return -1;
    if (b.id === cloud.user.id) return 1;
    return (byUser.get(b.id)?.length || 0) - (byUser.get(a.id)?.length || 0) || a.display_name.localeCompare(b.display_name, "de");
  });

  const favLink = (icon, label, key, name) =>
    key
      ? `<button type="button" class="fav-link" data-key="${escapeHtml(key)}">${icon} <span><small>${label}</small>${escapeHtml(name || "?")}</span></button>`
      : `<span class="fav-link empty">${icon} <span><small>${label}</small>noch keins</span></span>`;

  const cards = people
    .map((p) => {
      const list = (byUser.get(p.id) || []).sort((a, b) => b.stars - a.stars);
      const isMe = p.id === cloud.user.id;
      const open = detail.openProfile === p.id;
      const avg = list.length ? formatScore(average(list.map((r) => r.stars))) : "–";
      const ratingRows = list
        .map(
          (r) => `
          <li><button type="button" class="profile-rating" data-key="${escapeHtml(r.key)}">
            <span>${TYPES[r.type]?.icon || ""} ${escapeHtml(r.name)}</span>
            <span class="place-stars ${scoreTier(r.stars)}">${formatScore(r.stars)}★</span>
          </button></li>`
        )
        .join("");
      return `
        <li class="profile-card${isMe ? " me" : ""}${open ? " open" : ""}">
          <button type="button" class="profile-head" data-profile="${p.id}" aria-expanded="${open}">
            <span class="friend-avatar big" style="--h:${hueFor(p.id)}" aria-hidden="true">${escapeHtml(p.display_name.slice(0, 1).toUpperCase())}</span>
            <span class="place-main">
              <span class="place-name">${escapeHtml(p.display_name)}${isMe ? ' <span class="me-badge">Du</span>' : ""}</span>
              <span class="place-meta">${list.length} ${list.length === 1 ? "Bewertung" : "Bewertungen"} · Ø ${avg}</span>
            </span>
            <span class="profile-chevron" aria-hidden="true">›</span>
          </button>
          <div class="profile-favs">
            ${Object.keys(TYPES)
              .map((t) => favLink(TYPES[t].icon, FAV_LABELS[t], favSideKey(p[`fav_${t}`], t), p[`fav_${t}_name`]))
              .join("")}
          </div>
          ${open ? (ratingRows ? `<ul class="profile-ratings">${ratingRows}</ul>` : '<p class="tab-empty">Noch keine Bewertungen.</p>') : ""}
        </li>`;
    })
    .join("");

  detail.card.innerHTML = `
    <div class="tab-head">
      <h2>Profile</h2>
      <p>${people.length} ${people.length === 1 ? "Person" : "Personen"} dabei. Klick auf ein Profil für alle Bewertungen.</p>
    </div>
    <ul class="profile-list">${cards}</ul>
    <p class="detail-hint">Dein Lieblingscafé, -restaurant oder deine Lieblingsbar legst du im Reiter „Ort“ fest.</p>`;

  detail.card.querySelectorAll("[data-profile]").forEach((btn) => {
    btn.onclick = () => {
      detail.openProfile = detail.openProfile === btn.dataset.profile ? null : btn.dataset.profile;
      renderProfiles();
    };
  });
  detail.card.querySelectorAll(".fav-link[data-key], .profile-rating").forEach((btn) => {
    btn.onclick = () => goToPlace(btn.dataset.key);
  });
}

// ---------- Reiter „Ort“ ----------
function renderPlaceTab() {
  const placeKey = detail.selectedKey || detail.lastKey;
  const place = placeKey ? places.get(placeKey) : null;
  // Bei einem umgedrehten Restaurant die Café-Seite zeigen
  const key = place ? sideKey(place) : placeKey;
  const rating = key ? ratings[key] : null;

  // Ort (noch) nicht geladen, aber bewertet: Daten aus der Bewertung nehmen
  const info = place
    ? sideInfo(place)
    : rating ? { key, name: rating.name, type: rating.type, address: "" } : null;

  if (!info) {
    detail.card.innerHTML = `
      <div class="detail-empty">
        <div class="detail-empty-icon" aria-hidden="true">☕</div>
        <p>Noch kein Ort ausgewählt.</p>
        <p class="detail-hint">Klick auf ein Café oder Restaurant auf der Karte.</p>
      </div>`;
    return;
  }

  const type = TYPES[info.type];
  const onMap = place && layers[place.type].hasLayer(place.marker);
  const isCurrent = detail.selectedKey === placeKey;

  const criteriaBars = rating?.scores
    ? type.criteria
        .map((c) => {
          const value = rating.scores[c];
          return `
            <div class="bar-row c-${c}">
              <span class="bar-label">${CRITERIA[c].label}</span>
              <span class="bar" aria-hidden="true"><i style="--w:${value * 20}%"></i></span>
              <span class="bar-value" aria-label="${formatStarValue(value)} von 5">${formatStarValue(value)}</span>
            </div>`;
        })
        .join("")
    : "";

  detail.card.innerHTML = `
    <div class="detail-hero ${info.type}">
      <div class="detail-kicker">${isCurrent ? "Ausgewählt" : "Zuletzt ausgewählt"}</div>
      <div class="detail-head">
        <span class="detail-icon ${info.type}${info.logo ? " has-logo" : ""}" aria-hidden="true">${placeSymbol(info)}</span>
        <div class="detail-title">
          <h2>${escapeHtml(info.name)}</h2>
          <span class="detail-type">${place && isFlipped(place) ? `${type.label} · eigentlich ${TYPES[place.type].label}` : type.label + (place?.subtype ? ` · ${escapeHtml(place.subtype)}` : "")}</span>
        </div>
      </div>
      ${info.address ? `<p class="detail-address">${escapeHtml(info.address)}</p>` : ""}
    </div>

    ${
      rating
        ? `
      <div class="detail-score">
        <span class="detail-score-value ${scoreTier(rating.stars)}">${formatScore(rating.stars)}</span>
        <span class="detail-score-side">
          <span class="stars-display" aria-hidden="true">${starString(rating.stars)}</span>
          <span class="overall-label">Gesamtnote</span>
        </span>
      </div>
      ${criteriaBars ? `<div class="detail-bars">${criteriaBars}</div>` : ""}
      ${rating.comment ? `<blockquote class="detail-comment">${escapeHtml(rating.comment)}</blockquote>` : ""}
      ${rating.visited ? `<div class="rating-date">Besucht am ${formatDate(rating.visited)}</div>` : ""}`
        : `<div class="detail-unrated">${othersFor(key).length ? "Du hast hier noch nicht bewertet." : "Noch nicht bewertet."}</div>`
    }
    ${renderCommunityHtml(key)}

    <div class="detail-actions">
      <button type="button" class="btn btn-primary" data-action="rate" ${onMap ? "" : "disabled"}>
        ${rating ? "Bearbeiten" : "Jetzt bewerten"}
      </button>
      ${
        isCurrent
          ? ""
          : `<button type="button" class="btn btn-secondary" data-action="show" ${onMap ? "" : "disabled"}>Auf Karte zeigen</button>`
      }
    </div>
    ${place && !onMap ? '<p class="detail-hint">Durch die Filter gerade ausgeblendet.</p>' : ""}
    ${favoriteButtonHtml(info)}
    ${place?.custom ? customPlaceInfoHtml(place) : ""}
  `;

  bindFavoriteButton(detail.card, info);
  bindCustomPlaceDelete(detail.card, place);
  detail.card.querySelector('[data-action="rate"]').onclick = () => {
    place.editing = true;
    if (place.marker.isPopupOpen()) refreshPopup(place);
    else focusPlace(place.key, true);
  };
  const show = detail.card.querySelector('[data-action="show"]');
  if (show) show.onclick = () => focusPlace(place.key, true);
}

[ui.search, ui.cafe, ui.restaurant, ui.bar, ui.onlyRated, ui.minStars, ui.criterion, ui.sort].forEach((el) =>
  el.addEventListener("input", updateView)
);

// Enter in der Suche: ersten Treffer anspringen
ui.search.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  const first = ui.list.querySelector(".place-item:not([disabled])");
  if (first) first.click();
});

// ---------- Handy: ausklappbares Panel am unteren Rand ----------

const sidebar = document.getElementById("sidebar");
const sheetHandle = document.getElementById("sheet-handle");
const sheetLabel = document.getElementById("sheet-label");

// ---------- Export / Import der Bewertungen ----------

const EXPORT_FORMAT = "muenster-food-map";
const EXPORT_VERSION = 1;

function exportRatings() {
  const count = Object.keys(ratings).length;
  if (count === 0) {
    showTemporaryError("Es gibt noch keine Bewertungen zum Exportieren.");
    return;
  }

  const data = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    ratings,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = `muenster-food-map-bewertungen-${todayIso()}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  showSuccess(`${count} Bewertung${count === 1 ? "" : "en"} exportiert.`);
}

// 1 bis 5, auch halbe Sterne (z. B. 3,5)
const isStarValue = (v) => typeof v === "number" && Number.isInteger(v * 2) && v >= 1 && v <= 5;

// Gültige Orts-Schlüssel: OpenStreetMap-Orte und selbst angelegte Orte
const PLACE_KEY_PATTERN = /^((node|way|relation)\/\d+|custom\/[0-9a-f-]{36})(@(cafe|restaurant|bar))?$/;

// Prüft eine einzelne Bewertung aus der Datei und gibt eine bereinigte Kopie zurück
// (oder null, wenn sie unbrauchbar ist). So landen keine kaputten Daten im Speicher.
function cleanImportedRating(key, r) {
  if (!PLACE_KEY_PATTERN.test(key)) return null;
  if (!r || typeof r !== "object" || !TYPES[r.type]) return null;
  if (isSideKey(key) && r.type !== sideOfKey(key)) return null; // Seite passt immer zur Endung
  if (typeof r.name !== "string" || !r.name.trim()) return null;

  const clean = {
    name: r.name.trim().slice(0, 200),
    type: r.type,
    comment: typeof r.comment === "string" ? r.comment.slice(0, 500) : "",
    visited: /^\d{4}-\d{2}-\d{2}$/.test(r.visited) ? r.visited : "",
    updatedAt: !isNaN(Date.parse(r.updatedAt)) ? r.updatedAt : new Date().toISOString(),
  };

  // Einzelnoten übernehmen, wenn alle Kriterien des Typs gültig sind
  const criteria = TYPES[r.type].criteria;
  if (r.scores && criteria.every((c) => isStarValue(r.scores[c]))) {
    clean.scores = Object.fromEntries(criteria.map((c) => [c, r.scores[c]]));
    clean.stars = average(criteria.map((c) => clean.scores[c]));
  } else if (typeof r.stars === "number" && r.stars >= 1 && r.stars <= 5) {
    clean.stars = r.stars; // ältere Bewertung mit nur einer Gesamtnote
  } else {
    return null;
  }
  return clean;
}

async function importRatings(file) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    showTemporaryError("Die Datei ist keine gültige JSON-Datei.");
    return;
  }

  // Eigenes Exportformat oder direkt das Bewertungs-Objekt akzeptieren
  const incoming = data?.format === EXPORT_FORMAT ? data.ratings : data;
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
    showTemporaryError("In der Datei wurden keine Bewertungen gefunden.");
    return;
  }

  const valid = {};
  let invalid = 0;
  for (const [key, r] of Object.entries(incoming)) {
    const clean = cleanImportedRating(key, r);
    if (clean) valid[key] = clean;
    else invalid++;
  }

  const total = Object.keys(valid).length;
  if (total === 0) {
    showTemporaryError("In der Datei wurden keine gültigen Bewertungen gefunden.");
    return;
  }

  const conflicts = Object.keys(valid).filter((key) => ratings[key]).length;
  const question =
    `${total} Bewertung${total === 1 ? "" : "en"} importieren?` +
    (conflicts
      ? `\n\n${conflicts} davon hast du hier schon bewertet. Es wird jeweils die neuere Bewertung behalten.`
      : "") +
    (invalid
      ? `\n\n${invalid} fehlerhafte${invalid === 1 ? "r Eintrag wird" : " Einträge werden"} übersprungen.`
      : "");
  if (!confirm(question)) return;

  // Zusammenführen: bei doppelten Orten gewinnt die zuletzt geänderte Bewertung
  let added = 0;
  let updated = 0;
  let kept = 0;
  const changed = [];
  for (const [key, r] of Object.entries(valid)) {
    const existing = ratings[key];
    if (!existing) {
      ratings[key] = r;
      added++;
      changed.push(key);
    } else if (Date.parse(r.updatedAt) > Date.parse(existing.updatedAt)) {
      ratings[key] = r;
      updated++;
      changed.push(key);
    } else {
      kept++;
    }
  }
  saveRatings();
  cloudSave(changed);
  places.forEach(styleMarker);
  updateView();

  const parts = [`${added} neu`];
  if (updated) parts.push(`${updated} aktualisiert`);
  if (kept) parts.push(`${kept} unverändert (hier neuer)`);
  showSuccess(`Import fertig: ${parts.join(", ")}.`);
}

document.getElementById("export-btn").addEventListener("click", exportRatings);

const importInput = document.getElementById("import-file");
document.getElementById("import-btn").addEventListener("click", () => importInput.click());
importInput.addEventListener("change", () => {
  const file = importInput.files[0];
  importInput.value = ""; // gleiche Datei später erneut wählbar
  if (file) importRatings(file);
});

// ---------- Kleine Animationen ----------

// CSS-Animation erneut starten (auch wenn die Klasse schon gesetzt ist)
function restartAnimation(el, className) {
  el.classList.remove(className);
  void el.offsetWidth; // Browser zwingen, den Zustand ohne Klasse zu übernehmen
  el.classList.add(className);
}

// Wellen-Effekt beim Drücken von Knöpfen, Filtern und Listeneinträgen
const RIPPLE_TARGETS = ".btn, .chip, .place-item, .retry, .sheet-handle";

document.addEventListener("pointerdown", (event) => {
  const target = event.target.closest(RIPPLE_TARGETS);
  if (!target || target.disabled) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const rect = target.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height) * 2;
  const ripple = document.createElement("span");
  ripple.className = "ripple";
  ripple.style.width = ripple.style.height = `${size}px`;
  ripple.style.left = `${event.clientX - rect.left - size / 2}px`;
  ripple.style.top = `${event.clientY - rect.top - size / 2}px`;
  target.append(ripple);
  ripple.addEventListener("animationend", () => ripple.remove());
});

// Filter-Schalter hüpfen kurz beim Umschalten
document.querySelectorAll(".chip input").forEach((input) => {
  input.addEventListener("change", () => restartAnimation(input.closest(".chip"), "bounce"));
});

// Neu bewertete Orte: Marker pulsiert kurz
function pulseMarker(place) {
  const pin = place.marker.getElement()?.querySelector(".pin");
  if (pin) restartAnimation(pin, "marker-pulse");
}

function setSheetOpen(open) {
  if (!isMobile()) open = false; // auf dem Desktop ist die Leiste immer sichtbar
  sidebar.classList.toggle("sheet-open", open);
  sheetHandle.setAttribute("aria-expanded", String(open));
  sheetLabel.textContent = open ? "Karte anzeigen" : "Liste anzeigen";
}

sheetHandle.addEventListener("click", () =>
  setSheetOpen(!sidebar.classList.contains("sheet-open"))
);

// Beim Suchen die Liste aufklappen, damit man die Treffer sieht
ui.search.addEventListener("focus", () => setSheetOpen(true));

// Wischen am Griff: nach oben öffnet, nach unten schließt
let touchStartY = null;
sheetHandle.addEventListener("touchstart", (e) => {
  touchStartY = e.touches[0].clientY;
}, { passive: true });
sheetHandle.addEventListener("touchend", (e) => {
  if (touchStartY == null) return;
  const delta = e.changedTouches[0].clientY - touchStartY;
  if (Math.abs(delta) > 30) setSheetOpen(delta < 0);
  touchStartY = null;
});

// Tippen auf die Karte klappt das Panel ein
map.on("click", () => setSheetOpen(false));
mobileQuery.addEventListener("change", () => setSheetOpen(false));


// ============================================================
// Anmeldung mit Name + Passwort und gemeinsame Bewertungen (Supabase)
// ============================================================

const account = {
  button: document.getElementById("account-btn"),
  dialog: document.getElementById("login-dialog"),
  form: document.getElementById("login-form"),
  title: document.getElementById("login-title"),
  sub: document.getElementById("login-sub"),
  error: document.getElementById("login-error"),
  note: document.getElementById("login-note"),
  submit: document.getElementById("login-submit"),
  password2Row: document.getElementById("password2-row"),
  mode: "login", // oder "register"
};

// Name → Schein-E-Mail für Supabase („Malte Müller“ → „malte_mueller@…“)
function usernameToEmail(name) {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/\s+/g, "_");
  if (!/^[a-z0-9](?:[a-z0-9._-]{1,18}[a-z0-9])$/.test(slug) || slug.includes("..")) return null;
  return `${slug}@${LOGIN_DOMAIN}`;
}

function ratingToRow(key, r) {
  return {
    user_id: cloud.user.id,
    place_key: key,
    place_name: String(r.name || "Unbenannt").slice(0, 200),
    place_type: r.type,
    scores: r.scores && typeof r.scores === "object" ? r.scores : {},
    stars: Math.round(r.stars * 100) / 100,
    comment: String(r.comment || "").slice(0, 500),
    visited: r.visited || null,
  };
}

// Eigene Bewertungen online speichern (nach dem Speichern im Formular / Import)
async function cloudSave(keys) {
  if (!isLoggedIn() || !keys.length) return;
  const rows = keys.filter((k) => ratings[k]).map((k) => ratingToRow(k, ratings[k]));
  const { error } = await cloud.client.from("ratings").upsert(rows, { onConflict: "user_id,place_key" });
  if (error) {
    console.error("Speichern fehlgeschlagen:", error);
    showTemporaryError("Die Bewertung konnte nicht online gespeichert werden. Bitte versuch es nochmal.");
    loadCloudRatings();
  }
}

async function cloudDelete(key) {
  if (!isLoggedIn()) return;
  const { error } = await cloud.client
    .from("ratings")
    .delete()
    .eq("user_id", cloud.user.id)
    .eq("place_key", key);
  if (error) {
    console.error("Löschen fehlgeschlagen:", error);
    showTemporaryError("Die Bewertung konnte online nicht gelöscht werden.");
    loadCloudRatings();
  }
}

// Alle Bewertungen laden: eigene → ratings, die der anderen → others
async function loadCloudRatings() {
  if (!isLoggedIn()) return;
  const userId = cloud.user.id;
  try {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await cloud.client
        .from("ratings")
        .select("user_id, place_key, place_name, place_type, scores, stars, comment, visited, updated_at")
        .range(from, from + 999);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) break;
    }
    // "*": funktioniert auch, wenn die Lieblingsort-Spalten noch nicht angelegt sind
    const { data: profiles, error } = await cloud.client.from("profiles").select("*");
    if (error) throw error;
    // Selbst angelegte Orte (Tabelle fehlt evtl. noch → dann einfach keine)
    const { data: custom, error: customError } = await cloud.client
      .from("custom_places")
      .select("id, created_by, name, place_type, lat, lon, address");
    if (customError) console.warn("Eigene Orte nicht geladen:", customError.message);
    if (cloud.user?.id !== userId) return; // inzwischen abgemeldet

    profilesById.clear();
    profiles.forEach((p) => profilesById.set(p.id, p));
    const me = profilesById.get(userId);
    if (me?.display_name) cloud.displayName = me.display_name;
    syncCustomPlaces(custom || []);

    const names = new Map(profiles.map((p) => [p.id, p.display_name]));
    const mine = {};
    others.clear();
    for (const r of rows) {
      const entry = {
        stars: Number(r.stars),
        scores: r.scores || {},
        comment: r.comment || "",
        visited: r.visited || "",
        name: r.place_name,
        type: r.place_type,
        updatedAt: r.updated_at,
      };
      if (r.user_id === userId) {
        mine[r.place_key] = entry;
      } else {
        if (!others.has(r.place_key)) others.set(r.place_key, []);
        others.get(r.place_key).push({ ...entry, userId: r.user_id, author: names.get(r.user_id) || "Unbekannt" });
      }
    }
    ratings = mine;
    refreshEverything();
  } catch (err) {
    console.error("Bewertungen nicht geladen:", err);
    showTemporaryError("Die gemeinsamen Bewertungen konnten nicht geladen werden.");
  }
}

// Marker, Liste, Menü und offenes Popup neu zeichnen
function refreshEverything() {
  places.forEach((p) => {
    p.iconKey = null;
    styleMarker(p);
  });
  updateView();
  const open = places.get(detail.selectedKey);
  if (open?.marker.isPopupOpen() && !open.editing) open.marker.getPopup().update();
}

async function ensureProfile(preferredName) {
  const { data } = await cloud.client
    .from("profiles")
    .select("display_name")
    .eq("id", cloud.user.id)
    .maybeSingle();
  if (data?.display_name) {
    cloud.displayName = data.display_name;
    return;
  }
  const name = (preferredName || cloud.user.email.split("@")[0]).trim().slice(0, 40);
  const { error } = await cloud.client.from("profiles").upsert({ id: cloud.user.id, display_name: name });
  if (error) console.error("Profil nicht angelegt:", error);
  cloud.displayName = name;
}

// Bewertungen, die bisher nur in diesem Browser lagen, einmalig ins Konto übernehmen
async function offerLocalMigration() {
  const flag = `foodmap-migrated-${cloud.user.id}`;
  if (localStorage.getItem(flag)) return;
  localStorage.setItem(flag, "1");

  const local = loadRatings();
  const missing = Object.keys(local).filter((k) => !ratings[k]);
  if (!missing.length) return;
  const n = missing.length;
  const ok = confirm(
    `In diesem Browser ${n === 1 ? "ist 1 Bewertung" : `sind ${n} Bewertungen`} gespeichert, ` +
      `die noch nicht in deinem Konto ${n === 1 ? "ist" : "sind"}.\n\nJetzt in dein Konto übernehmen?`
  );
  if (!ok) return;
  missing.forEach((k) => (ratings[k] = local[k]));
  await cloudSave(missing);
  refreshEverything();
  showSuccess(`${n} Bewertung${n === 1 ? "" : "en"} übernommen.`);
}

let pendingDisplayName = ""; // Name aus der Registrierung, bis das Profil angelegt ist

async function handleSession(session) {
  const user = session?.user || null;
  if ((user?.id || null) === (cloud.user?.id || null)) return; // nur Token erneuert o. Ä.
  cloud.user = user;

  if (user) {
    await ensureProfile(pendingDisplayName);
    pendingDisplayName = "";
    renderAccount();
    await loadCloudRatings();
    await offerLocalMigration();
  } else {
    // Abgemeldet: wieder die Bewertungen aus diesem Browser
    cloud.displayName = "";
    others.clear();
    profilesById.clear();
    syncCustomPlaces([]); // eigene Orte sieht man nur angemeldet
    ratings = loadRatings();
    refreshEverything();
    renderAccount();
  }
}

function renderAccount() {
  const btn = account.button;
  btn.hidden = !cloud.client;
  if (isLoggedIn()) {
    const name = cloud.displayName || "…";
    btn.classList.add("logged-in");
    btn.title = `Angemeldet als ${name} – klicken zum Abmelden`;
    btn.innerHTML = `
      <span class="friend-avatar" style="--h:${hueFor(cloud.user.id)}" aria-hidden="true">${escapeHtml(
        name.slice(0, 1).toUpperCase()
      )}</span>
      <span class="account-name">${escapeHtml(name)}</span>`;
  } else {
    btn.classList.remove("logged-in");
    btn.title = "Anmelden, um Bewertungen mit Freunden zu teilen";
    btn.innerHTML = `
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"
           stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>
      </svg>
      <span class="account-name">Anmelden</span>`;
  }
}

function setLoginMode(mode) {
  account.mode = mode;
  const register = mode === "register";
  account.form.querySelectorAll(".login-tab").forEach((tab) => {
    const active = tab.dataset.mode === mode;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  });
  account.title.textContent = register ? "Konto erstellen" : "Anmelden";
  account.sub.textContent = register
    ? "Such dir einen Namen und ein Passwort aus. Deine Freunde sehen deinen Namen bei deinen Bewertungen."
    : "Mit deinem Namen und Passwort – auf jedem Gerät.";
  account.submit.textContent = register ? "Konto erstellen" : "Anmelden";
  account.password2Row.hidden = !register;
  account.note.hidden = !register;
  account.form.password.autocomplete = register ? "new-password" : "current-password";
  showLoginError("");
}

function showLoginError(message) {
  account.error.textContent = message;
  account.error.hidden = !message;
}

function openLogin() {
  account.form.reset();
  setLoginMode("login");
  account.dialog.showModal();
  account.form.username.focus();
}

account.button.addEventListener("click", async () => {
  if (!isLoggedIn()) {
    openLogin();
    return;
  }
  if (!confirm(`Du bist als „${cloud.displayName}“ angemeldet.\n\nAbmelden?`)) return;
  await cloud.client.auth.signOut();
});

account.form.querySelectorAll(".login-tab").forEach((tab) => {
  tab.addEventListener("click", () => setLoginMode(tab.dataset.mode));
});

document.getElementById("login-cancel").addEventListener("click", () => account.dialog.close());

account.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = account.form.username.value.trim();
  const password = account.form.password.value;
  const email = usernameToEmail(name);

  if (!email) {
    showLoginError("Der Name muss 3–20 Zeichen lang sein: Buchstaben, Zahlen, Leerzeichen, Punkt, _ oder -.");
    return;
  }
  if (password.length < 6) {
    showLoginError("Das Passwort muss mindestens 6 Zeichen lang sein.");
    return;
  }

  account.submit.disabled = true;
  showLoginError("");
  try {
    if (account.mode === "register") {
      if (password !== account.form.password2.value) {
        showLoginError("Die beiden Passwörter stimmen nicht überein.");
        return;
      }
      pendingDisplayName = name;
      const { data, error } = await cloud.client.auth.signUp({ email, password });
      if (error) {
        pendingDisplayName = "";
        if (/already|registered|exists/i.test(error.message)) showLoginError("Diesen Namen gibt es schon. Bitte wähl einen anderen.");
        else if (/password/i.test(error.message)) showLoginError("Das Passwort ist zu schwach. Nimm ein längeres.");
        else showLoginError(`Registrieren ging nicht: ${error.message}`);
        return;
      }
      if (!data.session) {
        showLoginError("Konto angelegt, aber noch nicht aktiv. (In Supabase muss „Confirm email“ ausgeschaltet sein.)");
        return;
      }
      account.dialog.close();
      showSuccess(`Willkommen, ${name}!`);
    } else {
      const { error } = await cloud.client.auth.signInWithPassword({ email, password });
      if (error) {
        showLoginError(
          /invalid/i.test(error.message) ? "Name oder Passwort ist falsch." : `Anmelden ging nicht: ${error.message}`
        );
        return;
      }
      account.dialog.close();
    }
  } catch (err) {
    showLoginError("Keine Verbindung zum Server. Bitte versuch es gleich nochmal.");
    console.error(err);
  } finally {
    account.submit.disabled = false;
  }
});

// ---------- Lieblingscafé / Lieblingsrestaurant ----------

function authorName(userId) {
  if (userId === cloud.user?.id) return "dir";
  return profilesById.get(userId)?.display_name || "jemandem";
}

function myProfile() {
  return isLoggedIn() ? profilesById.get(cloud.user.id) : null;
}

function isMyFavorite(info) {
  const p = myProfile();
  return !!p && p[`fav_${info.type}`] === info.key;
}

// Wer hat diesen Ort als Liebling? (Namen)
function favoriteFans(info) {
  return [...profilesById.values()]
    .filter((p) => p[`fav_${info.type}`] === info.key)
    .map((p) => (p.id === cloud.user?.id ? "dir" : p.display_name));
}

const FAV_LABELS = { cafe: "Lieblingscafé", restaurant: "Lieblingsrestaurant", bar: "Lieblingsbar" };

function favoriteButtonHtml(info, compact = false) {
  if (!isLoggedIn() || !info) return "";
  const fav = isMyFavorite(info);
  const label = FAV_LABELS[info.type];
  const fans = favoriteFans(info);
  const fansText = fans.length ? `<span class="fav-fans">❤️ ${fans.length === 1 ? "Liebling von" : "Liebling von"} ${escapeHtml(fans.join(", "))}</span>` : "";
  return `
    <div class="fav-row${compact ? " compact" : ""}">
      <button type="button" class="fav-btn${fav ? " is-fav" : ""}" data-action="favorite" aria-pressed="${fav}">
        <span class="fav-heart" aria-hidden="true">${fav ? "❤️" : "🤍"}</span>
        ${fav ? `Dein ${label}` : `Als ${label} wählen`}
      </button>
      ${compact ? "" : fansText}
    </div>`;
}

function bindFavoriteButton(container, info) {
  const btn = container.querySelector('[data-action="favorite"]');
  if (btn && info) btn.onclick = () => toggleFavorite(info, btn);
}

async function toggleFavorite(info, btn) {
  const p = myProfile();
  if (!p) return;
  const fav = isMyFavorite(info);
  const update = {
    [`fav_${info.type}`]: fav ? null : info.key,
    [`fav_${info.type}_name`]: fav ? null : info.name,
  };
  btn.disabled = true;
  const { error } = await cloud.client.from("profiles").update(update).eq("id", cloud.user.id);
  if (error) {
    btn.disabled = false;
    console.error("Lieblingsort nicht gespeichert:", error);
    showTemporaryError(
      /column/i.test(error.message)
        ? "Lieblingsorte gehen erst, wenn das Datenbank-Update ausgeführt wurde."
        : "Der Lieblingsort konnte nicht gespeichert werden."
    );
    return;
  }
  Object.assign(p, update);
  if (!fav) showSuccess(`${info.name} ist jetzt ${info.type === "bar" ? "deine" : "dein"} ${FAV_LABELS[info.type]} ❤️`);
  // Popup und Menü neu zeichnen, wenn der Klick fertig ist
  setTimeout(() => {
    const place = places.get(info.key);
    if (place?.marker.isPopupOpen()) place.marker.getPopup().update();
    renderDetail();
  }, 0);
}

// ---------- Eigene Orte anlegen ----------

function customElement(row) {
  return {
    type: "custom",
    id: row.id,
    lat: row.lat,
    lon: row.lon,
    tags: { amenity: row.place_type, name: row.name },
  };
}

function addCustomMarker(row) {
  const key = `custom/${row.id}`;
  if (places.has(key)) return places.get(key);
  const place = addMarker(customElement(row));
  if (!place) return null;
  place.address = row.address || "";
  place.custom = { id: row.id, createdBy: row.created_by };
  return place;
}

function removeCustomMarker(key) {
  const place = places.get(key);
  if (!place) return;
  place.marker.closePopup();
  layers[place.type].removeLayer(place.marker);
  places.delete(key);
}

// Marker an die Liste aus der Datenbank anpassen
function syncCustomPlaces(rows) {
  const keep = new Set(rows.map((r) => `custom/${r.id}`));
  [...places.keys()].filter((k) => k.startsWith("custom/") && !keep.has(k)).forEach(removeCustomMarker);
  customPlaces = rows;
  rows.forEach(addCustomMarker);
}

function customPlaceInfoHtml(place) {
  const mine = place.custom.createdBy === cloud.user?.id;
  return `
    <div class="custom-info">
      <span>➕ Selbst angelegt von ${escapeHtml(authorName(place.custom.createdBy))}</span>
      ${mine ? '<button type="button" class="btn btn-danger btn-small" data-action="delete-place">Ort löschen</button>' : ""}
    </div>`;
}

function bindCustomPlaceDelete(container, place) {
  const btn = container.querySelector('[data-action="delete-place"]');
  if (!btn || !place) return;
  btn.onclick = async () => {
    const sides = allSideKeys(place.key);
    if (sides.some((k) => othersFor(k).length)) {
      showTemporaryError("Diesen Ort haben schon andere bewertet – er kann nicht mehr gelöscht werden.");
      return;
    }
    if (!confirm(`„${place.name}“ wirklich von der Karte löschen?`)) return;
    for (const k of sides) {
      if (!ratings[k]) continue;
      delete ratings[k];
      await cloudDelete(k);
    }
    const { error } = await cloud.client.from("custom_places").delete().eq("id", place.custom.id);
    if (error) {
      console.error(error);
      showTemporaryError("Der Ort konnte nicht gelöscht werden.");
      return;
    }
    customPlaces = customPlaces.filter((r) => r.id !== place.custom.id);
    removeCustomMarker(place.key);
    detail.lastKey = null;
    refreshEverything();
    showSuccess("Ort gelöscht.");
  };
}

let addMode = null; // { popup } während man einen Ort anlegt

function startAddPlace() {
  if (!cloud.client) {
    showTemporaryError("Eigene Orte gehen nur mit Anmeldung.");
    return;
  }
  if (!isLoggedIn()) {
    openLogin();
    showLoginError("Melde dich an, um einen neuen Ort hinzuzufügen.");
    return;
  }
  if (addMode) return cancelAddPlace();
  addMode = {};
  map.closePopup();
  setSheetOpen(false);
  map.getContainer().classList.add("adding-place");
  addPlaceControl.button.classList.add("active");
  setStatus("Tippe auf die Karte, wo der neue Ort liegt.", false, null);
  const status = document.getElementById("status");
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "retry";
  cancel.textContent = "Abbrechen";
  cancel.onclick = cancelAddPlace;
  status.append(cancel);
  map.once("click", onAddPlaceClick);
}

function cancelAddPlace() {
  if (!addMode) return;
  map.off("click", onAddPlaceClick);
  addMode.popup?.remove();
  addMode = null;
  map.getContainer().classList.remove("adding-place");
  addPlaceControl.button.classList.remove("active");
  setStatus("");
}

function onAddPlaceClick(event) {
  if (!addMode) return;
  const { lat, lng } = event.latlng;
  const [south, west, north, east] = MUENSTER_BBOX;
  if (lat < south || lat > north || lng < west || lng > east) {
    showTemporaryError("Bitte einen Ort im Stadtgebiet Münster wählen.");
    map.once("click", onAddPlaceClick);
    return;
  }
  map.getContainer().classList.remove("adding-place");
  setStatus("");

  const form = document.createElement("form");
  form.className = "add-place-form";
  form.innerHTML = `
    <strong>Neuer Ort</strong>
    <label class="form-label">Name
      <input type="text" name="name" maxlength="100" required placeholder="z. B. Café Sonnenschein">
    </label>
    <div class="form-label">Art</div>
    <div class="type-choice">
      <label><input type="radio" name="type" value="cafe" checked> ☕ Café</label>
      <label><input type="radio" name="type" value="restaurant"> 🍽️ Restaurant</label>
      <label><input type="radio" name="type" value="bar"> 🍸 Bar</label>
    </div>
    <label class="form-label">Adresse <span class="optional">(optional)</span>
      <input type="text" name="address" maxlength="200" placeholder="Straße Nr., PLZ Ort">
    </label>
    <p class="login-error" hidden></p>
    <div class="popup-actions">
      <button type="submit" class="btn btn-primary">Ort anlegen</button>
      <button type="button" class="btn btn-secondary" data-action="cancel">Abbrechen</button>
    </div>`;
  L.DomEvent.on(form, "keydown", L.DomEvent.stopPropagation);

  addMode.popup = L.popup({ minWidth: 260, maxWidth: 300, closeOnClick: false, autoPanPaddingTopLeft: [isMobile() ? 16 : 380, 16] })
    .setLatLng(event.latlng)
    .setContent(form)
    .openOn(map);
  addMode.popup.on("remove", () => {
    if (addMode?.popup) cancelAddPlace();
  });
  setTimeout(() => form.name.focus(), 50);

  form.querySelector('[data-action="cancel"]').onclick = () => setTimeout(cancelAddPlace, 0);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const name = form.name.value.trim();
    const errorEl = form.querySelector(".login-error");
    if (!name) {
      errorEl.textContent = "Bitte einen Namen eingeben.";
      errorEl.hidden = false;
      return;
    }
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    const { data, error } = await cloud.client
      .from("custom_places")
      .insert({
        name,
        place_type: form.type.value,
        lat: Math.round(lat * 1e6) / 1e6,
        lon: Math.round(lng * 1e6) / 1e6,
        address: form.address.value.trim(),
      })
      .select("id, created_by, name, place_type, lat, lon, address")
      .single();
    if (error) {
      submit.disabled = false;
      console.error("Ort nicht angelegt:", error);
      errorEl.textContent = /relation|does not exist|schema cache/i.test(error.message)
        ? "Eigene Orte gehen erst, wenn das Datenbank-Update ausgeführt wurde."
        : "Der Ort konnte nicht angelegt werden.";
      errorEl.hidden = false;
      return;
    }
    const popup = addMode.popup;
    addMode.popup = null;
    cancelAddPlace();
    popup.remove();
    customPlaces.push(data);
    const place = addCustomMarker(data);
    updateView();
    showSuccess(`„${name}“ wurde hinzugefügt – jetzt kannst du ihn bewerten.`);
    setTimeout(() => place && focusPlace(place.key), 0);
  };
}

// Supabase starten (nur wenn Zugangsdaten eingetragen sind und die Bibliothek geladen ist)
if (SUPABASE_URL && SUPABASE_KEY && window.supabase) {
  cloud.client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  // Supabase-Aufrufe nicht direkt im Callback ausführen (sonst kann es hängen bleiben)
  cloud.client.auth.onAuthStateChange((_event, session) => {
    setTimeout(() => handleSession(session), 0);
  });
}
renderAccount();

updateView();
loadPlaces();
