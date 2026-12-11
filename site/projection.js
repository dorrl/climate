import { bandIndex, climates, layers, missing } from './layers.js';

const radians = Math.PI / 180;
const degrees = 1 / radians;
const twoPi = 2 * Math.PI;
const textureWidth = 1440;
const textureHeight = 720;
const ocean = [226, 233, 239];
const noData = [208, 213, 218];

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const wrapLongitude = (lon) => ((lon + 180) % 360 + 360) % 360 - 180;

function rgba(color) {
  const value = Number.parseInt(color.slice(1), 16);
  return [value >> 16, value >> 8 & 255, value & 255];
}

function drawLine(context, points) {
  points.forEach(([lon, lat], index) => {
    const x = (lon + 180) / 360 * textureWidth;
    const y = (90 - lat) / 180 * textureHeight;
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
}

function drawLand(context, geography) {
  context.beginPath();
  for (const feature of geography.features) {
    const { type, coordinates } = feature.geometry;
    const polygons = type === 'Polygon' ? [coordinates] : coordinates;
    for (const polygon of polygons) {
      for (const ring of polygon) {
        drawLine(context, ring);
        context.closePath();
      }
    }
  }
}

function makeSurface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export class AtlasTexture {
  constructor(land, borders, grid) {
    this.grid = grid;
    this.image = makeSurface(textureWidth, textureHeight);
    this.context = this.image.getContext('2d', { willReadFrequently: true });
    const mask = makeSurface(textureWidth, textureHeight).getContext('2d', { willReadFrequently: true });
    drawLand(mask, land);
    mask.fill('evenodd');
    this.landMask = mask.getImageData(0, 0, textureWidth, textureHeight).data;
    this.surface = this.context.createImageData(textureWidth, textureHeight);
    this.lines = this.makeLines(land, borders);
    this.refresh('temperature', null);
  }

  makeLines(land, borders) {
    const image = makeSurface(textureWidth, textureHeight);
    const context = image.getContext('2d');
    context.beginPath();
    for (let lon = -180; lon <= 180; lon += 15) {
      drawLine(context, [[lon, -90], [lon, 90]]);
    }
    for (let lat = -75; lat <= 75; lat += 15) {
      drawLine(context, [[-180, lat], [180, lat]]);
    }
    context.strokeStyle = '#1b293222';
    context.lineWidth = 0.8;
    context.stroke();
    context.beginPath();
    drawLine(context, [[-180, 0], [180, 0]]);
    drawLine(context, [[0, -90], [0, 90]]);
    context.strokeStyle = '#18232d42';
    context.stroke();
    context.beginPath();
    for (const { geometry } of borders.features) {
      const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
      for (const line of lines) drawLine(context, line);
    }
    context.lineWidth = 1;
    context.strokeStyle = '#2b2c3b40';
    context.stroke();
    drawLand(context, land);
    context.lineWidth = 1.75;
    context.strokeStyle = '#2b2c3b73';
    context.stroke();
    context.lineWidth = 0.75;
    context.strokeStyle = '#fdfdfd8a';
    context.stroke();
    return image;
  }

  columnFor(lon) {
    const { west, lonStep, width } = this.grid;
    const column = Math.round((lon - west) / lonStep);
    return ((column % width) + width) % width;
  }

  rowFor(lat) {
    const { north, latStep, height } = this.grid;
    return clamp(Math.round((north - lat) / latStep), 0, height - 1);
  }

  isLand(lat, lon) {
    const x = Math.floor((wrapLongitude(lon) + 180) / 360 * textureWidth);
    const y = clamp(Math.floor((90 - lat) / 180 * textureHeight), 0, textureHeight - 1);
    return this.landMask[(y * textureWidth + x) * 4 + 3] > 127;
  }

  valueAt(lat, lon, metric, data) {
    const layer = layers[metric];
    if (!data || (layer.landOnly && !this.isLand(lat, lon))) return null;
    const index = this.rowFor(lat) * this.grid.width + this.columnFor(lon);
    if (metric === 'climate') return this.grid.climateCodes[data.climate[index] - 1] ?? null;
    const value = data.values[layer.plane][index];
    return value === missing ? null : value / layer.scale;
  }

  refresh(metric, data) {
    const layer = layers[metric];
    const categorical = metric === 'climate';
    const shades = categorical
      ? [noData, ...this.grid.climateCodes.map((code) => rgba(climates[code][1]))]
      : layer.colors.map(rgba);
    const gridCells = this.grid.width * this.grid.height;
    const gridColors = new Array(gridCells);
    if (data) {
      if (categorical) {
        for (let index = 0; index < gridCells; index++) gridColors[index] = shades[data.climate[index]] ?? noData;
      } else {
        const values = data.values[layer.plane];
        for (let index = 0; index < gridCells; index++) {
          const raw = values[index];
          gridColors[index] = raw === missing ? noData : shades[bandIndex(raw / layer.scale, layer.limits)];
        }
      }
    }

    const columns = Array.from({ length: textureWidth }, (_, x) =>
      this.columnFor((x + 0.5) / textureWidth * 360 - 180),
    );
    const { data: pixels } = this.surface;
    for (let y = 0; y < textureHeight; y++) {
      const row = this.rowFor(90 - (y + 0.5) / textureHeight * 180) * this.grid.width;
      for (let x = 0; x < textureWidth; x++) {
        const offset = (y * textureWidth + x) * 4;
        const land = this.landMask[offset + 3] / 255;
        const weight = layer.landOnly || !data ? land : 1;
        const color = gridColors[row + columns[x]] ?? noData;
        pixels[offset] = ocean[0] + weight * (color[0] - ocean[0]);
        pixels[offset + 1] = ocean[1] + weight * (color[1] - ocean[1]);
        pixels[offset + 2] = ocean[2] + weight * (color[2] - ocean[2]);
        pixels[offset + 3] = 255;
      }
    }
    this.context.putImageData(this.surface, 0, 0);
    this.context.drawImage(this.lines, 0, 0);
    this.pixels = this.context.getImageData(0, 0, textureWidth, textureHeight).data;
  }
}

export function geometry(width, height, view, camera) {
  const padding = width < 480 ? 46 : 88;
  const x = width / 2;
  const y = height / 2 - (view === 'globe' ? 5 : 0);
  if (view === 'globe') {
    return { x, y, radius: Math.max(1, Math.min(width - padding, height - padding) / 2) * camera.zoom };
  }
  const mapWidth = Math.max(1, Math.min(width - padding, 2 * (height - padding))) * camera.zoom;
  const mapHeight = mapWidth / 2;
  return { x, y, mapWidth, mapHeight, left: x - mapWidth / 2, top: y - mapHeight / 2 + camera.lat * mapHeight / 180 };
}

export function locationAt(x, y, area, view, camera) {
  if (view === 'map') {
    if (x < area.left || x > area.left + area.mapWidth || y < area.top || y > area.top + area.mapHeight) return null;
    return {
      lat: 90 - (y - area.top) / area.mapHeight * 180,
      lon: wrapLongitude((x - area.x) / area.mapWidth * 360 + camera.lon),
    };
  }
  const globeX = (x - area.x) / area.radius;
  const globeY = (area.y - y) / area.radius;
  const squared = globeX ** 2 + globeY ** 2;
  if (squared > 1) return null;
  const z = Math.sqrt(1 - squared);
  const sin = Math.sin(camera.lat * radians);
  const cos = Math.cos(camera.lat * radians);
  return {
    lat: Math.asin(clamp(globeY * cos + z * sin, -1, 1)) * degrees,
    lon: wrapLongitude(camera.lon + Math.atan2(globeX, z * cos - globeY * sin) * degrees),
  };
}

export class MapRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.globe = makeSurface(1, 1).getContext('2d');
  }

  draw(texture, view, camera, moving) {
    const { canvas, context } = this;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 1.6);
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const area = geometry(width, height, view, camera);
    if (view === 'globe') this.drawGlobe(texture, area, camera, width, height, moving ? 0.75 : ratio);
    else this.drawMap(texture, area, camera);
  }

  drawMap(texture, area, camera) {
    const { context } = this;
    const { left, top, mapWidth, mapHeight } = area;
    const offset = camera.lon / 360 * mapWidth;
    context.save();
    context.beginPath();
    context.rect(left, top, mapWidth, mapHeight);
    context.clip();
    context.drawImage(texture.image, left - offset, top, mapWidth, mapHeight);
    if (offset !== 0) context.drawImage(texture.image, left - offset + Math.sign(offset) * mapWidth, top, mapWidth, mapHeight);
    context.restore();
    context.strokeStyle = '#626e7f5c';
    context.lineWidth = 1;
    context.strokeRect(left, top, mapWidth, mapHeight);
  }

  drawGlobe(texture, { x, y, radius }, camera, width, height, ratio) {
    const { context, globe } = this;
    const left = Math.max(0, Math.floor(x - radius - 1));
    const top = Math.max(0, Math.floor(y - radius - 1));
    const boxWidth = Math.min(width, Math.ceil(x + radius + 1)) - left;
    const boxHeight = Math.min(height, Math.ceil(y + radius + 1)) - top;
    const columns = Math.ceil(boxWidth * ratio);
    const rows = Math.ceil(boxHeight * ratio);
    const source = texture.pixels;
    const lon = camera.lon * radians;
    const sin = Math.sin(camera.lat * radians);
    const cos = Math.cos(camera.lat * radians);
    const image = globe.createImageData(columns, rows);
    const { data } = image;
    const xs = Array.from({ length: columns }, (_, column) =>
      (left + (column + 0.5) * boxWidth / columns - x) / radius,
    );

    if (radius < Math.min(width, height) / 2 - 6) {
      context.beginPath();
      context.arc(x, y, radius + 12, 0, twoPi);
      context.strokeStyle = '#68728122';
      context.lineWidth = 1;
      context.stroke();
    }
    for (let row = 0; row < rows; row++) {
      const globeY = (y - top - (row + 0.5) * boxHeight / rows) / radius;
      for (let column = 0; column < columns; column++) {
        const globeX = xs[column];
        const squared = globeX * globeX + globeY * globeY;
        if (squared >= 1) continue;
        const z = Math.sqrt(1 - squared);
        const lat = Math.asin(clamp(globeY * cos + z * sin, -1, 1));
        const longitude = lon + Math.atan2(globeX, z * cos - globeY * sin);
        const u = (longitude + Math.PI + twoPi) % twoPi / twoPi;
        const v = 0.5 - lat / Math.PI;
        const offset = (Math.min(textureHeight - 1, Math.floor(v * textureHeight)) * textureWidth +
          Math.floor(u * textureWidth)) * 4;
        const out = (row * columns + column) * 4;
        const shade = 0.80 + 0.20 * z + 0.042 * (globeY - globeX);
        data[out] = source[offset] * shade;
        data[out + 1] = source[offset + 1] * shade;
        data[out + 2] = source[offset + 2] * shade;
        data[out + 3] = clamp((1 - Math.sqrt(squared)) * radius * ratio, 0, 1) * 255;
      }
    }
    if (globe.canvas.width !== columns || globe.canvas.height !== rows) {
      globe.canvas.width = columns;
      globe.canvas.height = rows;
    }
    globe.putImageData(image, 0, 0);
    context.drawImage(globe.canvas, left, top, boxWidth, boxHeight);
  }
}
