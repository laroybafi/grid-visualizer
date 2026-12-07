// Default sample from user request
const SAMPLE_WKT =
  'POLYGON((106.832578602303 -6.17360905332175, 106.832587204746 -6.1735841062366, 106.832587204746 -6.17233262266945, 106.831112211779 -6.17238032213458, 106.831112211779 -6.1736564842467, 106.832578602303 -6.17360905332175))';

const PALETTE = ['#2563eb', '#059669', '#d97706', '#dc2626', '#7c3aed', '#0891b2'];

// DOM Elements
const wktInput = document.getElementById('wkt-input');
const btnRender = document.getElementById('btn-render');
const btnClear = document.getElementById('btn-clear');
const btnSample = document.getElementById('btn-sample');
const btnFit = document.getElementById('btn-fit');
const btnExport = document.getElementById('btn-export-geojson');
const colorPicker = document.getElementById('color-picker');
const toggleLabels = document.getElementById('toggle-labels');
const toggleVertices = document.getElementById('toggle-vertices');
const errorBox = document.getElementById('error-box');
const resultsList = document.getElementById('results-list');
const featureCount = document.getElementById('feature-count');

// Initialize Leaflet Map (centered on Jakarta by default)
const map = L.map('map', {
  center: [-6.173, 106.832],
  zoom: 16,
  zoomControl: true,
});

const basemaps = {
  // OSM France: menggunakan data & gaya OpenStreetMap, aman dibuka langsung via file:// maupun http://
  osm: L.tileLayer('https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors &copy; OSM France',
    maxZoom: 20,
  }),
  hot: L.tileLayer('https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors, Tiles style by Humanitarian OSM Team',
    maxZoom: 19,
  }),
  topo: L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
    attribution: 'Map data: &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors, SRTM | Map style: &copy; OpenTopoMap',
    maxZoom: 17,
  }),
  // Tile resmi OSM (membutuhkan http://localhost atau domain, karena memblokir file://)
  osmOfficial: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors',
    maxZoom: 19,
    referrerPolicy: 'origin',
  }),
};

// Gunakan tile resmi OSM jika dibuka lewat http/https, atau OSM France jika dibuka langsung via file://
const isFileProtocol = window.location.protocol === 'file:';
let currentBasemap = (isFileProtocol ? basemaps.osm : basemaps.osmOfficial).addTo(map);
const featureGroup = L.featureGroup().addTo(map);
const vertexGroup = L.layerGroup().addTo(map);

// App state
let renderedItems = [];

/* ---------------- Basemap Switcher ---------------- */
document.querySelectorAll('.basemap-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.dataset.basemap;
    const targetLayer = key === 'osm' && !isFileProtocol ? basemaps.osmOfficial : basemaps[key];
    if (!targetLayer) return;
    map.removeLayer(currentBasemap);
    currentBasemap = targetLayer.addTo(map);
    document.querySelectorAll('.basemap-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
  });
});

/* ---------------- WKT & GeoJSON Parser ---------------- */
function parseCoordPair(pairStr) {
  const parts = pairStr.trim().split(/\s+/).map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) {
    throw new Error(`Koordinat tidak valid: "${pairStr}"`);
  }
  const [lon, lat] = parts;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new Error(`Koordinat di luar rentang (lon=${lon}, lat=${lat})`);
  }
  return [lon, lat];
}

function parseRing(ringStr) {
  return ringStr
    .trim()
    .split(',')
    .map((p) => parseCoordPair(p));
}

function splitTopLevelGroups(str) {
  const groups = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '(') {
      if (depth === 0) start = i + 1;
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0 && start !== -1) {
        groups.push(str.slice(start, i));
        start = -1;
      }
    }
  }
  if (depth !== 0) {
    throw new Error('Tanda kurung WKT tidak seimbang.');
  }
  return groups;
}

function parseWKT(raw) {
  // Strip optional SRID prefix like SRID=4326;
  const cleaned = raw.trim().replace(/^SRID=\d+;\s*/i, '');
  const match = cleaned.match(/^([A-Z]+)\s*\(([\s\S]*)\)$/i);
  if (!match) {
    throw new Error('Format WKT tidak dikenali. Contoh: POLYGON((lon lat, ...))');
  }

  const type = match[1].toUpperCase();
  const body = match[2].trim();

  if (type === 'POINT') {
    const coords = parseCoordPair(body.replace(/[()]/g, ''));
    return { type: 'Point', coordinates: coords };
  }

  if (type === 'LINESTRING') {
    return { type: 'LineString', coordinates: parseRing(body) };
  }

  if (type === 'MULTIPOINT') {
    const coords = body
      .split(',')
      .map((s) => parseCoordPair(s.replace(/[()]/g, '')));
    return { type: 'MultiPoint', coordinates: coords };
  }

  if (type === 'MULTILINESTRING') {
    const rings = splitTopLevelGroups(body).map(parseRing);
    if (!rings.length) throw new Error('MULTILINESTRING kosong.');
    return { type: 'MultiLineString', coordinates: rings };
  }

  if (type === 'POLYGON') {
    const rings = splitTopLevelGroups(body).map(parseRing);
    if (!rings.length) throw new Error('POLYGON tidak memiliki koordinat.');
    return { type: 'Polygon', coordinates: rings };
  }

  if (type === 'MULTIPOLYGON') {
    const polyGroups = splitTopLevelGroups(body);
    if (!polyGroups.length) throw new Error('MULTIPOLYGON kosong.');
    const polygons = polyGroups.map((pg) => splitTopLevelGroups(pg).map(parseRing));
    return { type: 'MultiPolygon', coordinates: polygons };
  }

  throw new Error(`Tipe geometri "${type}" belum didukung.`);
}

function parseInput(text) {
  const trimmed = text.trim();
  if (!trimmed) return [];

  // Try GeoJSON first if it starts with { or [
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const json = JSON.parse(trimmed);
    const features = [];
    if (json.type === 'FeatureCollection' && Array.isArray(json.features)) {
      json.features.forEach((f, idx) => {
        if (f && f.geometry) {
          features.push({
            label: f.properties?.name || f.properties?.nama || `Area ${idx + 1}`,
            geometry: f.geometry,
          });
        }
      });
    } else if (json.type === 'Feature' && json.geometry) {
      features.push({
        label: json.properties?.name || json.properties?.nama || 'Area 1',
        geometry: json.geometry,
      });
    } else if (json.type && json.coordinates) {
      features.push({ label: 'Area 1', geometry: json });
    } else {
      throw new Error('JSON tidak memiliki struktur GeoJSON yang valid.');
    }
    return features;
  }

  // Otherwise parse WKT line by line (optional prefix: "Label | POLYGON((...))")
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  return lines.map((line, idx) => {
    let customLabel = null;
    let wktPart = line;

    if (line.includes('|')) {
      const [left, ...rest] = line.split('|');
      customLabel = left.trim();
      wktPart = rest.join('|').trim();
    }

    const geometry = parseWKT(wktPart);
    return {
      label: customLabel || `Area ${idx + 1}`,
      geometry,
    };
  });
}

/* ---------------- Geodesic Calculations ---------------- */
const EARTH_RADIUS = 6378137; // meters

function haversineDistance([lon1, lat1], [lon2, lat2]) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.sqrt(a));
}

function ringAreaSqMeters(ring) {
  if (ring.length < 3) return 0;
  const toRad = (d) => (d * Math.PI) / 180;
  let total = 0;
  for (let i = 0; i < ring.length; i++) {
    const [lon1, lat1] = ring[i];
    const [lon2, lat2] = ring[(i + 1) % ring.length];
    total += toRad(lon2 - lon1) * (2 + Math.sin(toRad(lat1)) + Math.sin(toRad(lat2)));
  }
  return Math.abs((total * EARTH_RADIUS * EARTH_RADIUS) / 2);
}

function ringPerimeterMeters(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += haversineDistance(ring[i], ring[i + 1]);
  }
  return sum;
}

function computeStats(geometry) {
  let area = 0;
  let perimeter = 0;
  let vertices = [];

  if (geometry.type === 'Polygon') {
    const [outer, ...holes] = geometry.coordinates;
    area = ringAreaSqMeters(outer) - holes.reduce((acc, h) => acc + ringAreaSqMeters(h), 0);
    perimeter = ringPerimeterMeters(outer);
    vertices = outer;
  } else if (geometry.type === 'MultiPolygon') {
    geometry.coordinates.forEach(([outer, ...holes]) => {
      area += ringAreaSqMeters(outer) - holes.reduce((acc, h) => acc + ringAreaSqMeters(h), 0);
      perimeter += ringPerimeterMeters(outer);
      vertices.push(...outer);
    });
  } else if (geometry.type === 'LineString') {
    perimeter = ringPerimeterMeters(geometry.coordinates);
    vertices = geometry.coordinates;
  } else if (geometry.type === 'MultiLineString') {
    geometry.coordinates.forEach((line) => {
      perimeter += ringPerimeterMeters(line);
      vertices.push(...line);
    });
  } else if (geometry.type === 'Point') {
    vertices = [geometry.coordinates];
  } else if (geometry.type === 'MultiPoint') {
    vertices = geometry.coordinates;
  }

  return { area: Math.max(0, area), perimeter, vertices };
}

function formatArea(sqMeters) {
  if (!sqMeters) return '—';
  if (sqMeters >= 10000) {
    return `${(sqMeters / 10000).toFixed(2)} ha (${Math.round(sqMeters).toLocaleString('id-ID')} m²)`;
  }
  return `${Math.round(sqMeters).toLocaleString('id-ID')} m²`;
}

function formatLength(meters) {
  if (!meters) return '—';
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} km`;
  }
  return `${Math.round(meters).toLocaleString('id-ID')} m`;
}

/* ---------------- Reverse Geocoding (Nominatim + Fallback Photon OSM) ---------------- */
async function reverseGeocodePhoton(lat, lon) {
  const url = `https://photon.komoot.io/reverse?lon=${encodeURIComponent(lon)}&lat=${encodeURIComponent(lat)}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Photon HTTP ${res.status}`);
  const data = await res.json();
  const props = data?.features?.[0]?.properties;
  if (!props) throw new Error('Alamat tidak ditemukan');

  const primary = props.name || props.street || props.district || props.city || 'Lokasi Terdeteksi';
  const locality = [props.district || props.locality, props.city || props.county, props.state]
    .filter(Boolean)
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .slice(0, 2)
    .join(', ');

  const fullParts = [
    props.name,
    props.street ? (props.housenumber ? `${props.street} No. ${props.housenumber}` : props.street) : null,
    props.district || props.locality,
    props.city || props.county,
    props.state,
    props.postcode,
    props.country,
  ]
    .filter(Boolean)
    .filter((v, i, arr) => arr.indexOf(v) === i);

  return {
    shortTitle: primary,
    subTitle: locality || props.country || '',
    fullAddress: fullParts.join(', ') || `${lat.toFixed(6)}, ${lon.toFixed(6)}`,
  };
}

async function reverseGeocode(lat, lon) {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      lat
    )}&lon=${encodeURIComponent(lon)}&zoom=18&addressdetails=1&accept-language=id`;

    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
      },
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const data = await res.json();
    const addr = data.address || {};

    const primary =
      data.name ||
      addr.amenity ||
      addr.building ||
      addr.road ||
      addr.pedestrian ||
      addr.neighbourhood ||
      addr.suburb ||
      addr.village ||
      'Lokasi Terdeteksi';

    const locality = [
      addr.suburb || addr.village || addr.neighbourhood,
      addr.city_district || addr.district,
      addr.city || addr.town || addr.county || addr.state,
    ]
      .filter(Boolean)
      .filter((v, i, arr) => arr.indexOf(v) === i)
      .slice(0, 2)
      .join(', ');

    return {
      shortTitle: primary,
      subTitle: locality || addr.state || '',
      fullAddress: data.display_name || `${lat.toFixed(6)}, ${lon.toFixed(6)}`,
    };
  } catch {
    // Fallback ke Photon (berbasis data OpenStreetMap) jika Nominatim memblokir request
    return await reverseGeocodePhoton(lat, lon);
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ---------------- Rendering ---------------- */
function showError(msg) {
  errorBox.textContent = msg;
  errorBox.classList.remove('hidden');
}

function clearError() {
  errorBox.textContent = '';
  errorBox.classList.add('hidden');
}

function buildPopupHtml(item) {
  const { center, stats, address, label } = item;
  const osmUrl = `https://www.openstreetmap.org/?mlat=${center.lat}&mlon=${center.lng}#map=18/${center.lat}/${center.lng}`;
  const addrTitle = address ? address.shortTitle : 'Memuat alamat...';
  const addrFull = address ? address.fullAddress : `${center.lat.toFixed(6)}, ${center.lng.toFixed(6)}`;

  return `
    <div class="popup-content">
      <div class="popup-title">${escapeHtml(label)} — ${escapeHtml(addrTitle)}</div>
      <div class="popup-address">${escapeHtml(addrFull)}</div>
      <div class="popup-stats">
        <div><strong>Koordinat Pusat:</strong> ${center.lat.toFixed(6)}, ${center.lng.toFixed(6)}</div>
        ${stats.area ? `<div><strong>Luas Area:</strong> ${formatArea(stats.area)}</div>` : ''}
        ${stats.perimeter ? `<div><strong>Keliling / Panjang:</strong> ${formatLength(stats.perimeter)}</div>` : ''}
      </div>
      <a class="popup-link" href="${osmUrl}" target="_blank" rel="noopener noreferrer">
        Buka di OpenStreetMap &rarr;
      </a>
    </div>
  `;
}

function buildTooltipHtml(item) {
  if (item.addressError) {
    return `<span>${escapeHtml(item.label)}</span><span class="label-sub">${item.center.lat.toFixed(5)}, ${item.center.lng.toFixed(5)}</span>`;
  }
  if (!item.address) {
    return `<span>Memuat alamat...</span>`;
  }
  const sub = item.address.subTitle
    ? `<span class="label-sub">${escapeHtml(item.address.subTitle)}</span>`
    : '';
  return `<span>${escapeHtml(item.address.shortTitle)}</span>${sub}`;
}

function updateLabelVisibility() {
  const show = toggleLabels.checked;
  renderedItems.forEach((item) => {
    if (!item.labelMarker) return;
    if (show) {
      if (!featureGroup.hasLayer(item.labelMarker)) {
        item.labelMarker.addTo(featureGroup);
      }
      item.labelMarker.openTooltip();
    } else {
      item.labelMarker.closeTooltip();
      featureGroup.removeLayer(item.labelMarker);
    }
  });
}

function updateVertexVisibility() {
  vertexGroup.clearLayers();
  if (!toggleVertices.checked) return;

  renderedItems.forEach((item) => {
    item.stats.vertices.forEach(([lon, lat], idx) => {
      L.circleMarker([lat, lon], {
        radius: 4.5,
        color: '#ffffff',
        weight: 1.5,
        fillColor: item.color,
        fillOpacity: 1,
      })
        .bindTooltip(`Titik #${idx + 1}<br>${lat.toFixed(6)}, ${lon.toFixed(6)}`, {
          direction: 'top',
        })
        .addTo(vertexGroup);
    });
  });
}

function renderSidebarCards() {
  featureCount.textContent = `${renderedItems.length} area`;
  btnExport.disabled = renderedItems.length === 0;

  if (!renderedItems.length) {
    resultsList.innerHTML = `
      <div class="empty-state">
        <p>Belum ada geometri yang ditampilkan. Klik <strong>Tampilkan di Peta</strong> untuk memvisualisasikan area beserta alamatnya.</p>
      </div>
    `;
    return;
  }

  resultsList.innerHTML = '';

  renderedItems.forEach((item) => {
    const card = document.createElement('div');
    card.className = 'feature-card';

    const osmUrl = `https://www.openstreetmap.org/?mlat=${item.center.lat}&mlon=${item.center.lng}#map=18/${item.center.lat}/${item.center.lng}`;
    const addressHtml = item.addressError
      ? `<span class="address-full">Gagal mengambil alamat (${escapeHtml(item.addressError)}). Koordinat: ${item.center.lat.toFixed(6)}, ${item.center.lng.toFixed(6)}</span>`
      : item.address
        ? `<span class="address-short">${escapeHtml(item.address.shortTitle)}</span><span class="address-full">${escapeHtml(item.address.fullAddress)}</span>`
        : `<span class="address-loading">Mencari nama alamat dari koordinat...</span>`;

    card.innerHTML = `
      <div class="feature-card-header">
        <div class="feature-title">
          <span class="color-dot" style="background:${item.color}"></span>
          <span>${escapeHtml(item.label)}</span>
        </div>
        <span class="feature-type">${escapeHtml(item.geometry.type)}</span>
      </div>
      <div class="address-box">${addressHtml}</div>
      <div class="meta-grid">
        <div class="meta-item">
          <span>Luas Area</span>
          <strong>${formatArea(item.stats.area)}</strong>
        </div>
        <div class="meta-item">
          <span>Keliling / Panjang</span>
          <strong>${formatLength(item.stats.perimeter)}</strong>
        </div>
        <div class="meta-item" style="grid-column: span 2;">
          <span>Titik Tengah (Lat, Lon)</span>
          <strong>${item.center.lat.toFixed(6)}, ${item.center.lng.toFixed(6)}</strong>
        </div>
      </div>
      <div class="card-actions">
        <button class="card-action-btn btn-copy-addr" type="button">Salin Alamat</button>
        <a class="card-action-btn" href="${osmUrl}" target="_blank" rel="noopener noreferrer">OpenStreetMap &rarr;</a>
      </div>
    `;

    // Focus on map when clicking card
    card.addEventListener('click', (e) => {
      if (e.target.closest('.card-action-btn')) return;
      if (item.layer.getBounds) {
        map.fitBounds(item.layer.getBounds(), { padding: [50, 50], maxZoom: 18 });
      } else {
        map.setView(item.center, 18);
      }
      item.layer.openPopup();
    });

    // Copy address button
    const copyBtn = card.querySelector('.btn-copy-addr');
    copyBtn.addEventListener('click', async () => {
      const textToCopy = item.address
        ? item.address.fullAddress
        : `${item.center.lat.toFixed(6)}, ${item.center.lng.toFixed(6)}`;
      try {
        await navigator.clipboard.writeText(textToCopy);
        copyBtn.textContent = 'Tersalin!';
        setTimeout(() => (copyBtn.textContent = 'Salin Alamat'), 1600);
      } catch {
        copyBtn.textContent = 'Gagal menyalin';
      }
    });

    resultsList.appendChild(card);
  });
}

async function visualize() {
  clearError();
  featureGroup.clearLayers();
  vertexGroup.clearLayers();
  renderedItems = [];

  let parsedFeatures;
  try {
    parsedFeatures = parseInput(wktInput.value);
  } catch (err) {
    showError(err.message);
    renderSidebarCards();
    return;
  }

  if (!parsedFeatures.length) {
    showError('Masukkan minimal satu data WKT atau GeoJSON.');
    renderSidebarCards();
    return;
  }

  const baseColor = colorPicker.value || '#2563eb';

  parsedFeatures.forEach((feat, idx) => {
    const color = parsedFeatures.length === 1 ? baseColor : idx === 0 ? baseColor : PALETTE[idx % PALETTE.length];
    const stats = computeStats(feat.geometry);

    const layer = L.geoJSON(
      {
        type: 'Feature',
        properties: { name: feat.label },
        geometry: feat.geometry,
      },
      {
        style: {
          color,
          weight: 2.5,
          fillColor: color,
          fillOpacity: 0.24,
        },
        pointToLayer: (_, latlng) =>
          L.circleMarker(latlng, {
            radius: 8,
            color: '#fff',
            weight: 2,
            fillColor: color,
            fillOpacity: 0.9,
          }),
      }
    ).addTo(featureGroup);

    const center = layer.getBounds().getCenter();

    // Invisible anchor marker at centroid to host permanent address label inside polygon
    const labelMarker = L.marker(center, {
      interactive: false,
      opacity: 0,
    });

    const item = {
      id: idx,
      label: feat.label,
      color,
      geometry: feat.geometry,
      stats,
      center,
      layer,
      labelMarker,
      address: null,
      addressError: null,
    };

    layer.bindPopup(buildPopupHtml(item));
    labelMarker.bindTooltip(buildTooltipHtml(item), {
      permanent: true,
      direction: 'center',
      className: 'address-map-label',
    });

    if (toggleLabels.checked) {
      labelMarker.addTo(featureGroup);
      labelMarker.openTooltip();
    }

    renderedItems.push(item);
  });

  updateVertexVisibility();
  renderSidebarCards();

  // Zoom map to fit all rendered geometries
  const bounds = featureGroup.getBounds();
  if (bounds.isValid()) {
    map.fitBounds(bounds, { padding: [55, 55], maxZoom: 18 });
  }

  // Fetch reverse geocoded addresses sequentially (respecting Nominatim 1 req/s policy)
  for (let i = 0; i < renderedItems.length; i++) {
    const item = renderedItems[i];
    try {
      const address = await reverseGeocode(item.center.lat, item.center.lng);
      item.address = address;
    } catch (err) {
      item.addressError = err.message || 'Jaringan tidak tersedia';
    }

    item.layer.setPopupContent(buildPopupHtml(item));
    item.labelMarker.setTooltipContent(buildTooltipHtml(item));
    renderSidebarCards();

    if (i < renderedItems.length - 1) {
      await new Promise((r) => setTimeout(r, 1100));
    }
  }
}

/* ---------------- Event Listeners ---------------- */
btnRender.addEventListener('click', visualize);

btnClear.addEventListener('click', () => {
  wktInput.value = '';
  clearError();
  featureGroup.clearLayers();
  vertexGroup.clearLayers();
  renderedItems = [];
  renderSidebarCards();
});

btnSample.addEventListener('click', () => {
  wktInput.value = SAMPLE_WKT;
  visualize();
});

btnFit.addEventListener('click', () => {
  const bounds = featureGroup.getBounds();
  if (bounds.isValid()) {
    map.fitBounds(bounds, { padding: [55, 55], maxZoom: 18 });
  }
});

toggleLabels.addEventListener('change', updateLabelVisibility);
toggleVertices.addEventListener('change', updateVertexVisibility);

colorPicker.addEventListener('input', () => {
  if (renderedItems.length === 1) {
    const newColor = colorPicker.value;
    renderedItems[0].color = newColor;
    renderedItems[0].layer.setStyle({ color: newColor, fillColor: newColor });
    updateVertexVisibility();
    renderSidebarCards();
  }
});

btnExport.addEventListener('click', () => {
  if (!renderedItems.length) return;
  const fc = {
    type: 'FeatureCollection',
    features: renderedItems.map((item) => ({
      type: 'Feature',
      properties: {
        name: item.label,
        address_short: item.address?.shortTitle || null,
        address_full: item.address?.fullAddress || null,
        area_m2: Math.round(item.stats.area),
        perimeter_m: Math.round(item.stats.perimeter),
      },
      geometry: item.geometry,
    })),
  };

  const blob = new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'wkt-visual-map.geojson';
  a.click();
  URL.revokeObjectURL(url);
});

// Load user's example immediately on startup
wktInput.value = SAMPLE_WKT;
visualize();
