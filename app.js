// Münster Food Map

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
    color: "#a8662f",
    icon: "☕",
    criteria: ["coffee", "ambiance", "price"],
  },
  restaurant: {
    label: "Restaurant",
    color: "#c63f33",
    icon: "🍽️",
    criteria: ["food", "service", "ambiance", "price"],
  },
};

// Bewertungskriterien (je 1–5 Sterne). Die Gesamtnote ist der Durchschnitt.
const CRITERIA = {
  coffee: { label: "Kaffee", best: "Bester Kaffee" },
  food: { label: "Essen", best: "Bestes Essen" },
  service: { label: "Service", best: "Bester Service" },
  ambiance: { label: "Ambiente", best: "Bestes Ambiente" },
  price: { label: "Preis", best: "Bester Preis", hint: "5★ = preiswert" },
};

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

L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende',
}).addTo(map);

// Eigene Ebene pro Typ, damit man sie später filtern kann
const layers = {
  cafe: L.layerGroup().addTo(map),
  restaurant: L.layerGroup().addTo(map),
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

function writeCache(elements) {
  try {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ savedAt: Date.now(), elements })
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
      nwr["amenity"="cafe"](${bbox});
      nwr["amenity"="restaurant"](${bbox});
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
  const type = tags.amenity;
  if (!TYPES[type]) return;

  // Knoten haben lat/lon, Gebäude (ways/relations) einen Mittelpunkt "center"
  const lat = element.lat ?? element.center?.lat;
  const lon = element.lon ?? element.center?.lon;
  if (lat == null || lon == null) return;

  const place = {
    key: `${element.type}/${element.id}`, // eindeutige OSM-ID, z. B. "node/123"
    name: tags.name || `Unbenanntes ${TYPES[type].label}`,
    type,
    address: formatAddress(tags),
    editing: false,
  };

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
      autoPanPaddingTopLeft: [16, 16],
      // Desktop: rechts Platz für das Detail-Menü lassen
      autoPanPaddingBottomRight: [isMobile() ? 16 : 340, isMobile() ? 170 : 16],
    })
    .on("popupopen", () => selectPlace(place))
    .on("popupclose", () => {
      place.editing = false;
      deselectPlace(place);
    })
    .addTo(layers[type]);

  places.set(place.key, place);
  styleMarker(place);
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
  localStorage.setItem(RATINGS_KEY, JSON.stringify(ratings));
}

function todayIso() {
  return new Date().toLocaleDateString("sv-SE"); // Format JJJJ-MM-TT
}

function formatDate(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

function starString(stars) {
  const full = Math.round(stars);
  return "★".repeat(full) + "☆".repeat(5 - full);
}

// 4.333 -> "4,3"
function formatScore(value) {
  return value.toLocaleString("de-DE", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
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
};

// Lange Namen kürzen: an einer Wortgrenze abschneiden, sonst hart mit „…“
function shortName(name, max = 18) {
  if (name.length <= max) return name;
  const cut = name.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > max / 2 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.\-–]+$/, "") + "…";
}

function buildIcon(place) {
  const rating = ratings[place.key];
  const label = place.name.startsWith("Unbenannt") ? "" : shortName(place.name);

  return L.divIcon({
    className: `place-marker place-marker-${place.type}${rating ? " is-rated" : ""}`,
    html: `
      <div class="pin">
        ${ICON_SVG[place.type]}
        ${rating ? `<span class="pin-score">${formatScore(rating.stars)}</span>` : ""}
      </div>
      ${label ? `<div class="pin-label">${escapeHtml(label)}</div>` : ""}
    `,
    iconSize: rating ? [34, 34] : [28, 28],
    iconAnchor: rating ? [17, 17] : [14, 14],
    popupAnchor: [0, rating ? -18 : -15],
  });
}

// Icon nur austauschen, wenn sich etwas Sichtbares geändert hat
function styleMarker(place) {
  const rating = ratings[place.key];
  const iconKey = rating ? `rated-${rating.stars}` : "plain";
  if (place.iconKey === iconKey) return;

  place.iconKey = iconKey;
  place.marker.setIcon(buildIcon(place));
  // Bewertete Orte liegen über den anderen
  place.marker.setZIndexOffset(rating ? 1000 : 0);
}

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

  el.innerHTML = `
    <strong>${escapeHtml(place.name)}</strong>
    <span class="popup-type ${place.type}">${TYPES[place.type].icon} ${TYPES[place.type].label}</span>
    ${place.address ? `<div class="popup-address">${escapeHtml(place.address)}</div>` : ""}
  `;

  const rating = ratings[place.key];
  if (rating && !place.editing) {
    el.append(renderRatingView(place, rating));
  } else {
    el.append(renderRatingForm(place, rating));
  }
  return el;
}

function renderRatingView(place, rating) {
  const view = document.createElement("div");
  view.className = "rating-view" + (place.justSaved ? " just-saved" : "");
  place.justSaved = false;

  const criteriaRows = TYPES[place.type].criteria
    .filter((c) => rating.scores?.[c] != null)
    .map(
      (c) => `
        <div class="criterion-row">
          <span class="criterion-label">${CRITERIA[c].label}</span>
          <span class="criterion-stars" aria-label="${rating.scores[c]} von 5 Sternen">${starString(rating.scores[c])}</span>
        </div>`
    )
    .join("");

  view.innerHTML = `
    <div class="overall">
      <span class="overall-score">${formatScore(rating.stars)}</span>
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
    if (!confirm(`Bewertung für „${place.name}“ löschen?`)) return;
    delete ratings[place.key];
    saveRatings();
    refreshPopup(place);
  };
  return view;
}

function renderRatingForm(place, rating) {
  const criteria = TYPES[place.type].criteria;

  // Startwerte: bestehende Einzelnoten, bei alten Bewertungen (nur Gesamtnote) diese übernehmen
  const scores = {};
  criteria.forEach((c) => {
    scores[c] = rating?.scores?.[c] ?? (rating ? Math.round(rating.stars) : 0);
  });

  const form = document.createElement("form");
  form.className = "rating-form";
  form.innerHTML = `
    <div class="form-label">Deine Bewertung</div>
    <div class="criteria-input">
      ${criteria
        .map(
          (c) => `
          <div class="criterion-input" data-criterion="${c}">
            <span class="criterion-text">
              <span class="criterion-label">${CRITERIA[c].label}</span>
              ${CRITERIA[c].hint ? `<span class="criterion-hint">${CRITERIA[c].hint}</span>` : ""}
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
        btn.setAttribute("aria-checked", String(n === value));
      });
    });
    saveButton.disabled = !allRated();
    preview.innerHTML = allRated()
      ? `Gesamt: <strong>${formatScore(average(criteria.map((c) => scores[c])))}★</strong>`
      : `Bitte alle ${criteria.length} Kriterien bewerten.`;
  }

  form.querySelectorAll(".criterion-input").forEach((row) => {
    row.querySelectorAll(".star").forEach((btn) => {
      btn.onclick = () => {
        scores[row.dataset.criterion] = Number(btn.dataset.value);
        updateStars();
        // Sterne nacheinander „aufploppen“ lassen
        row.querySelectorAll(".star.active").forEach((star, i) => {
          restartAnimation(star, "pop");
          star.style.animationDelay = `${i * 40}ms`;
        });
        restartAnimation(preview, "bump");
      };
    });
  });
  updateStars();

  form.onsubmit = (event) => {
    event.preventDefault();
    if (!allRated()) return;
    ratings[place.key] = {
      stars: average(criteria.map((c) => scores[c])), // Gesamtnote
      scores: { ...scores },
      comment: form.comment.value.trim(),
      visited: form.visited.value,
      name: place.name,
      type: place.type,
      updatedAt: new Date().toISOString(),
    };
    saveRatings();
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
  elements.forEach(addMarker);
  updateView();

  const cafes = layers.cafe.getLayers().length;
  const restaurants = layers.restaurant.getLayers().length;
  console.log(`${cafes} Cafés und ${restaurants} Restaurants angezeigt.`);
}

async function loadPlaces(forceRefresh = false) {
  const cached = readCache();
  const cacheIsFresh =
    cached && Date.now() - cached.savedAt < CACHE_MAX_AGE_MS;

  // Gespeicherte Daten sofort anzeigen
  if (cached) showPlaces(cached.elements);
  if (cacheIsFresh && !forceRefresh) {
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
    types: { cafe: ui.cafe.checked, restaurant: ui.restaurant.checked },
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
    const visible = matchesFilters(place, filters);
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
      .map(([key, r]) => places.get(key) || { key, name: r.name, type: r.type })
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
    const onMap = places.has(entry.key);
    const isBest = entry.key === bestKey;
    const meta = [TYPES[entry.type].label];
    if (isBest) meta.unshift(criterion === "overall" ? "Top-Bewertung" : CRITERIA[criterion].best);
    if (rating?.visited) meta.push(formatDate(rating.visited));
    if (!onMap) meta.push("nicht auf der Karte");

    const li = document.createElement("li");
    li.className = "list-in";
    li.style.setProperty("--i", Math.min(index, 12)); // gestaffeltes Einblenden
    li.innerHTML = `
      <button type="button" class="place-item${isBest ? " best" : ""}" ${onMap ? "" : "disabled"}>
        <span class="place-icon ${entry.type}" aria-hidden="true">${isBest ? "🏆" : TYPES[entry.type].icon}</span>
        <span class="place-main">
          <span class="place-name">${escapeHtml(entry.name)}</span>
          <span class="place-meta">${escapeHtml(meta.join(" · "))}</span>
        </span>
        ${score != null ? `<span class="place-stars">${formatScore(score)}★</span>` : ""}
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
function focusPlace(key) {
  const place = places.get(key);
  if (!place) return;
  const target = place.marker.getLatLng();
  const zoom = Math.max(map.getZoom(), 17);

  // Auf dem Handy das Panel einklappen, damit die Karte sichtbar ist
  setSheetOpen(false);
  const wantsEdit = place.editing; // closePopup setzt den Bearbeiten-Modus zurück
  map.closePopup();
  place.editing = wantsEdit;
  map.once("moveend", () => place.marker.openPopup());
  map.flyTo(target, zoom, { duration: 0.6 });
}

function updateView() {
  const filters = currentFilters();
  applyFiltersToMap(filters);
  renderList(filters);
  renderDetail(); // Bewertung im rechten Menü aktuell halten
}

// ---------- Rechtes Menü: ausgewählter Ort ----------

const LAST_PLACE_KEY = "foodmap-last-place";
const detail = {
  panel: document.getElementById("detail-panel"),
  toggle: document.getElementById("detail-toggle"),
  card: document.getElementById("detail-card"),
  selectedKey: null, // Ort, dessen Popup gerade offen ist
  lastKey: localStorage.getItem(LAST_PLACE_KEY), // zuletzt ausgewählter Ort
};

function setDetailOpen(open) {
  detail.panel.classList.toggle("collapsed", !open);
  detail.toggle.setAttribute("aria-expanded", String(open));
  detail.toggle.title = open ? "Menü einklappen" : "Menü ausklappen";
}

function selectPlace(place) {
  detail.selectedKey = place.key;
  detail.lastKey = place.key;
  localStorage.setItem(LAST_PLACE_KEY, place.key);
  renderDetail();
  // Auf dem Handy verdeckt das Menü sonst das Popup: dort nur auf Wunsch ausklappen
  if (!isMobile()) setDetailOpen(true);
}

function deselectPlace(place) {
  if (detail.selectedKey !== place.key) return;
  detail.selectedKey = null;
  setDetailOpen(false); // nichts ausgewählt → einklappen
}

detail.toggle.addEventListener("click", () => {
  const open = detail.panel.classList.contains("collapsed");
  if (open) renderDetail(); // beim Ausklappen den letzten Ort zeigen
  setDetailOpen(open);
});

function renderDetail() {
  const key = detail.selectedKey || detail.lastKey;
  const place = key ? places.get(key) : null;
  const rating = key ? ratings[key] : null;

  // Ort (noch) nicht geladen, aber bewertet: Daten aus der Bewertung nehmen
  const info = place || (rating ? { key, name: rating.name, type: rating.type, address: "" } : null);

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
  const isCurrent = detail.selectedKey === key;

  const criteriaBars = rating?.scores
    ? type.criteria
        .map((c) => {
          const value = rating.scores[c];
          return `
            <div class="bar-row">
              <span class="bar-label">${CRITERIA[c].label}</span>
              <span class="bar" aria-hidden="true"><i style="--w:${value * 20}%"></i></span>
              <span class="bar-value" aria-label="${value} von 5">${value}</span>
            </div>`;
        })
        .join("")
    : "";

  detail.card.innerHTML = `
    <div class="detail-kicker">${isCurrent ? "Ausgewählt" : "Zuletzt ausgewählt"}</div>
    <div class="detail-head">
      <span class="detail-icon ${info.type}" aria-hidden="true">${ICON_SVG[info.type]}</span>
      <div class="detail-title">
        <h2>${escapeHtml(info.name)}</h2>
        <span class="detail-type">${type.label}</span>
      </div>
    </div>
    ${info.address ? `<p class="detail-address">${escapeHtml(info.address)}</p>` : ""}

    ${
      rating
        ? `
      <div class="detail-score">
        <span class="detail-score-value">${formatScore(rating.stars)}</span>
        <span class="detail-score-side">
          <span class="stars-display" aria-hidden="true">${starString(rating.stars)}</span>
          <span class="overall-label">Gesamtnote</span>
        </span>
      </div>
      ${criteriaBars ? `<div class="detail-bars">${criteriaBars}</div>` : ""}
      ${rating.comment ? `<blockquote class="detail-comment">${escapeHtml(rating.comment)}</blockquote>` : ""}
      ${rating.visited ? `<div class="rating-date">Besucht am ${formatDate(rating.visited)}</div>` : ""}`
        : `<div class="detail-unrated">Noch nicht bewertet.</div>`
    }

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
  `;

  detail.card.querySelector('[data-action="rate"]').onclick = () => {
    place.editing = true;
    if (place.marker.isPopupOpen()) refreshPopup(place);
    else focusPlace(place.key);
  };
  const show = detail.card.querySelector('[data-action="show"]');
  if (show) show.onclick = () => focusPlace(place.key);
}

[ui.search, ui.cafe, ui.restaurant, ui.onlyRated, ui.minStars, ui.criterion, ui.sort].forEach((el) =>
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

const isStarValue = (v) => Number.isInteger(v) && v >= 1 && v <= 5;

// Prüft eine einzelne Bewertung aus der Datei und gibt eine bereinigte Kopie zurück
// (oder null, wenn sie unbrauchbar ist). So landen keine kaputten Daten im Speicher.
function cleanImportedRating(key, r) {
  if (!/^(node|way|relation)\/\d+$/.test(key)) return null;
  if (!r || typeof r !== "object" || !TYPES[r.type]) return null;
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
  for (const [key, r] of Object.entries(valid)) {
    const existing = ratings[key];
    if (!existing) {
      ratings[key] = r;
      added++;
    } else if (Date.parse(r.updatedAt) > Date.parse(existing.updatedAt)) {
      ratings[key] = r;
      updated++;
    } else {
      kept++;
    }
  }
  saveRatings();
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

updateView();
loadPlaces();
