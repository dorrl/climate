import { climateGroups, climates, groupNumber, layers } from './layers.js';
import { AtlasTexture, MapRenderer, clamp, geometry, locationAt, wrapLongitude } from './projection.js';

const element = (id) => document.getElementById(id);
const canvas = element('map-canvas');
const stage = element('stage');
const legend = element('legend');
const range = element('year-range');
const yearSelect = element('year-select');
const previous = element('previous-year');
const next = element('next-year');
const status = element('status');
const retry = element('retry');
const point = element('point');
const renderer = new MapRenderer(canvas);
const defaults = {
  globe: { lat: 22, lon: 28, zoom: 1 },
  map: { lat: 0, lon: 0, zoom: 1 },
};
const cameras = { globe: { ...defaults.globe }, map: { ...defaults.map } };
const minZoom = 0.72;
const maxZoom = 5;
const dataFiles = new Map();
const pointers = new Map();
const touch = window.matchMedia('(pointer: coarse)').matches;
const state = { view: 'globe', metric: 'temperature', manifest: null, year: null, data: null, texture: null };
let frame = 0;
let yearRequest = 0;
let rangeTimer = 0;
let moved = false;

function node(tag, content, className) {
  const result = document.createElement(tag);
  if (content) result.textContent = content;
  if (className) result.className = className;
  return result;
}

async function responseFor(path) {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw Error(`${path}: HTTP ${response.status}`);
  return response;
}

async function json(path) {
  return (await responseFor(path)).json();
}

async function getYear(year) {
  if (dataFiles.has(year)) return dataFiles.get(year);
  const response = await responseFor(`./data/${year}.bin.gz`);
  let bytes = await response.arrayBuffer();
  const marker = new Uint8Array(bytes, 0, 2);
  if (marker[0] === 31 && marker[1] === 139) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    bytes = await new Response(stream).arrayBuffer();
  }
  const cells = state.manifest.width * state.manifest.height;
  if (bytes.byteLength !== cells * 7) throw Error(`${year}: 잘못된 데이터 크기`);
  const packed = new DataView(bytes, 0, cells * 6);
  const values = Array.from({ length: 3 }, (_, plane) => {
    const values = new Int16Array(cells);
    for (let index = 0; index < cells; index++) values[index] = packed.getInt16((plane * cells + index) * 2, true);
    return values;
  });
  const data = { values, climate: new Uint8Array(bytes, cells * 6, cells) };
  dataFiles.set(year, data);
  if (dataFiles.size > 6) dataFiles.delete(dataFiles.keys().next().value);
  return data;
}

function setStatus(text, canRetry = false) {
  status.textContent = text;
  status.hidden = !text;
  retry.hidden = !canRetry;
}

function swatch(color) {
  const chip = node('span', '', 'swatch');
  chip.style.backgroundColor = color;
  return chip;
}

function renderLegend() {
  const { metric, year, manifest } = state;
  const layer = layers[metric];
  const description = node('h2', layer.title);
  legend.replaceChildren(description);
  if (layer.unit) {
    description.append(node('span', layer.unit));
    const strip = node('div', '', 'color-strip');
    strip.setAttribute('role', 'list');
    layer.colors.forEach((color, index) => {
      const item = node('span');
      const low = layer.limits[index - 1];
      const high = layer.limits[index];
      const format = (value) => `${groupNumber.format(value)} ${layer.unit}`;
      const label = low === undefined ? `${format(high)} 미만` :
        high === undefined ? `${format(low)} 이상` : `${format(low)} 이상, ${format(high)} 미만`;
      item.style.backgroundColor = color;
      item.setAttribute('role', 'listitem');
      item.setAttribute('aria-label', label);
      item.title = label;
      strip.append(item);
    });
    const ticks = node('div', '', 'color-ticks');
    ticks.setAttribute('aria-hidden', 'true');
    layer.ticks.forEach((index) => {
      const tick = node('span', groupNumber.format(layer.limits[index]));
      tick.style.left = `${(index + 1) / layer.colors.length * 100}%`;
      ticks.append(tick);
    });
    legend.append(strip, ticks);
    if (layer.landOnly) legend.append(node('p', '육지 기준', 'legend-description'));
    return;
  }

  let normal = '30년 평균';
  if (manifest && year) {
    const normalEnd = Math.max(year, manifest.firstNormalEndYear ?? year);
    const normalStart = normalEnd - manifest.normalYears + 1;
    const description = year < normalEnd ? '첫 30년 평균' : '30년 평균';
    normal = `${normalStart}–${normalEnd} · ${description}`;
  }
  legend.append(node('p', normal, 'legend-description'));
  const summary = node('ul', '', 'climate-legend');
  for (const [code, label, color] of climateGroups) {
    const row = node('li');
    row.append(swatch(color), node('span', `${code} · ${label}`));
    summary.append(row);
  }
  const details = node('details');
  const codes = manifest?.climateCodes ?? Object.keys(climates);
  details.append(node('summary', `세부 유형 ${codes.length}개`));
  const rows = node('ul', '', 'climate-detail');
  for (const code of codes) {
    const [label, color] = climates[code];
    const row = node('li');
    row.append(swatch(color), node('b', code), node('span', label));
    rows.append(row);
  }
  details.append(rows);
  legend.append(summary, details);
}

function formatCoords({ lat, lon }) {
  const format = (value, positive, negative) =>
    `${Math.abs(value).toFixed(1)}°${value === 0 ? '' : value > 0 ? positive : negative}`;
  return `${format(lat, 'N', 'S')} · ${format(lon, 'E', 'W')}`;
}

function scheduleDraw() {
  if (frame || !state.texture) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const camera = cameras[state.view];
    renderer.draw(state.texture, state.view, camera, pointers.size > 0);
    element('coordinates').textContent = formatCoords(camera);
    element('zoom-level').value = `${Math.round(camera.zoom * 100)}%`;
    element('zoom-in').disabled = camera.zoom >= maxZoom;
    element('zoom-out').disabled = camera.zoom <= minZoom;
  });
}

function redrawLayer() {
  if (!state.texture) return;
  state.texture.refresh(state.metric, state.data);
  scheduleDraw();
}

function closePoint() {
  point.hidden = true;
}

function renderTimeline() {
  const { startYear, endYear } = state.manifest;
  yearSelect.replaceChildren();
  for (let year = endYear; year >= startYear; year--) {
    const option = node('option', `${year}년`);
    option.value = year;
    yearSelect.append(option);
  }
  range.min = startYear;
  range.max = endYear;
  range.disabled = startYear === endYear;
  yearSelect.disabled = false;
  const ticks = element('year-ticks');
  ticks.replaceChildren();
  const displayed = new Set([startYear, endYear]);
  if (endYear - startYear >= 10) {
    const spacing = Math.max(5, Math.ceil((endYear - startYear) / 25) * 5);
    for (let year = Math.ceil((startYear + 3) / spacing) * spacing; year <= endYear - 3; year += spacing) {
      displayed.add(year);
    }
  }
  for (const year of [...displayed].sort((a, b) => a - b)) {
    const tick = node('span', year);
    tick.style.left = `${(year - startYear) / Math.max(1, endYear - startYear) * 100}%`;
    ticks.append(tick);
  }
}

function updateYearControls(year) {
  const { startYear, endYear } = state.manifest;
  range.value = year;
  range.style.setProperty('--progress', `${(year - startYear) / Math.max(1, endYear - startYear) * 100}%`);
  range.setAttribute('aria-valuetext', `${year}년`);
  yearSelect.value = year;
  previous.disabled = year <= startYear;
  next.disabled = year >= endYear;
}

async function selectYear(year, delay = false) {
  if (!state.manifest || year < state.manifest.startYear || year > state.manifest.endYear) return;
  if (year === state.year && state.data) return;
  clearTimeout(rangeTimer);
  const request = ++yearRequest;
  state.year = year;
  state.data = null;
  closePoint();
  updateYearControls(year);
  if (state.metric === 'climate') renderLegend();
  setStatus(`${year}년 데이터 불러오는 중`);
  if (delay) {
    rangeTimer = setTimeout(() => selectYear(year), 140);
    return;
  }
  try {
    const data = await getYear(year);
    if (request !== yearRequest) return;
    state.data = data;
    redrawLayer();
    setStatus('');
  } catch (error) {
    if (request !== yearRequest) return;
    console.error(error);
    redrawLayer();
    setStatus(`${year}년 데이터를 불러오지 못했습니다.`, true);
  }
}

function updateView(view) {
  state.view = view;
  for (const button of document.querySelectorAll('[data-view]')) {
    button.setAttribute('aria-pressed', button.dataset.view === view);
  }
  const globe = view === 'globe';
  element('projection').textContent = globe ? '정사 투영' : '정거 원통 투영';
  const zoomHint = touch ? '두 손가락으로 확대' : '스크롤하여 확대';
  element('gesture').textContent = `드래그하여 ${globe ? '회전' : '이동'} · ${zoomHint}`;
  canvas.setAttribute('aria-label', `기후 ${globe ? '지구본' : '평면 지도'}`);
  closePoint();
  scheduleDraw();
}

function zoom(factor) {
  const camera = cameras[state.view];
  camera.zoom = clamp(camera.zoom * factor, minZoom, maxZoom);
  closePoint();
  scheduleDraw();
}

function pan(dx, dy) {
  const camera = cameras[state.view];
  const area = geometry(canvas.clientWidth, canvas.clientHeight, state.view, camera);
  const speed = state.view === 'globe' ? 57.3 / area.radius : 360 / area.mapWidth;
  camera.lon = wrapLongitude(camera.lon - dx * speed);
  camera.lat = clamp(camera.lat + dy * speed, -89, 89);
  closePoint();
  scheduleDraw();
}

function reset() {
  Object.assign(cameras[state.view], defaults[state.view]);
  closePoint();
  scheduleDraw();
}

function inspect(x, y) {
  const camera = cameras[state.view];
  const { clientWidth: width, clientHeight: height } = canvas;
  const area = geometry(width, height, state.view, camera);
  const location = locationAt(x, y, area, state.view, camera);
  if (!location || !state.data) {
    closePoint();
    return;
  }
  const { lat, lon } = location;
  const value = state.texture.valueAt(lat, lon, state.metric, state.data);
  const layer = layers[state.metric];
  let text = '자료 없음';
  if (value !== null) {
    text = state.metric === 'climate' ? `${value} · ${climates[value][0]}` :
      `${layer.title} ${layer.scale === 10 ? value.toFixed(1) : groupNumber.format(value)} ${layer.unit}`;
  } else if (layer.landOnly && !state.texture.isLand(lat, lon)) {
    text = '육지에서 확인할 수 있어요.';
  }
  element('point-coordinates').textContent = formatCoords(location);
  element('point-value').textContent = text;
  point.hidden = false;
  point.style.left = `${clamp(x + 14, 8, width - point.offsetWidth - 8)}px`;
  point.style.top = `${clamp(y - point.offsetHeight - 13, 8, height - point.offsetHeight - 8)}px`;
}

for (const button of document.querySelectorAll('[data-view]')) {
  button.addEventListener('click', () => updateView(button.dataset.view));
}
for (const button of document.querySelectorAll('[data-metric]')) {
  button.addEventListener('click', () => {
    state.metric = button.dataset.metric;
    for (const item of document.querySelectorAll('[data-metric]')) {
      item.setAttribute('aria-pressed', String(item === button));
    }
    closePoint();
    renderLegend();
    redrawLayer();
  });
}
range.addEventListener('input', () => selectYear(Number(range.value), true));
range.addEventListener('change', () => selectYear(Number(range.value)));
yearSelect.addEventListener('change', () => selectYear(Number(yearSelect.value)));
previous.addEventListener('click', () => selectYear(state.year - 1));
next.addEventListener('click', () => selectYear(state.year + 1));
element('zoom-in').addEventListener('click', () => zoom(1.24));
element('zoom-out').addEventListener('click', () => zoom(1 / 1.24));
element('reset').addEventListener('click', reset);
element('close-point').addEventListener('click', closePoint);
retry.addEventListener('click', () => state.texture ? selectYear(state.year) : initialize());

canvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  const delta = event.deltaY * (event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? 180 : 1);
  zoom(Math.exp(-clamp(delta, -180, 180) * 0.002));
}, { passive: false });

canvas.addEventListener('keydown', (event) => {
  const actions = {
    '+': () => zoom(1.24),
    '=': () => zoom(1.24),
    '-': () => zoom(1 / 1.24),
    Home: reset,
    ArrowLeft: () => pan(24, 0),
    ArrowRight: () => pan(-24, 0),
    ArrowUp: () => pan(0, 24),
    ArrowDown: () => pan(0, -24),
    Enter: () => inspect(canvas.clientWidth / 2, canvas.clientHeight / 2),
    Escape: closePoint,
  };
  if (actions[event.key]) {
    event.preventDefault();
    actions[event.key]();
  }
});

canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || pointers.size === 2) return;
  if (!pointers.size) moved = false;
  else moved = true;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY });
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', (event) => {
  const pointer = pointers.get(event.pointerId);
  if (!pointer) return;
  const x = event.clientX;
  const y = event.clientY;
  const { x: lastX, y: lastY } = pointer;
  if (pointers.size > 1) {
    const other = [...pointers.values()].find((item) => item !== pointer);
    const distance = Math.hypot(lastX - other.x, lastY - other.y);
    if (distance > 1) zoom(Math.hypot(x - other.x, y - other.y) / distance);
    pan((x - lastX) / 2, (y - lastY) / 2);
  } else if (moved || Math.hypot(x - pointer.startX, y - pointer.startY) > 4) {
    moved = true;
    pan(x - lastX, y - lastY);
  }
  pointer.x = x;
  pointer.y = y;
  canvas.classList.toggle('dragging', moved);
});

function endPointer(event) {
  if (!pointers.delete(event.pointerId) || pointers.size) return;
  canvas.classList.remove('dragging');
  if (!moved && event.type === 'pointerup') {
    const rect = canvas.getBoundingClientRect();
    inspect(event.clientX - rect.left, event.clientY - rect.top);
  }
  scheduleDraw();
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, endPointer);
}

new ResizeObserver(scheduleDraw).observe(stage);

async function initialize() {
  setStatus('기후 데이터 불러오는 중');
  try {
    const [manifest, land, borders] = await Promise.all([
      json('./data/manifest.json'), json('./data/land.geojson'), json('./data/borders.geojson'),
    ]);
    if (manifest.version !== 1) throw Error('지원하지 않는 데이터 형식');
    state.manifest = manifest;
    state.texture = new AtlasTexture(land, borders, manifest);
    element('coverage').textContent = `전 세계 기후 데이터 · ${manifest.startYear}–${manifest.endYear}`;
    element('resolution').textContent = `격자 간격 ${manifest.latStep}° × ${manifest.lonStep}°`;
    renderTimeline();
    updateView(state.view);
    await selectYear(manifest.endYear);
  } catch (error) {
    console.error(error);
    setStatus('기후 데이터를 불러오지 못했습니다.', true);
  }
}

renderLegend();
initialize();
