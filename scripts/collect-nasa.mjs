import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import Blosc from 'numcodecs/blosc';

const root = fileURLToPath(new URL('../', import.meta.url));
const cache = join(root, '.cache', 'power');
const output = join(root, 'site', 'data');
const archive = 'https://nasa-power.s3.us-west-2.amazonaws.com/merra2/spatial/';
const dataset = (frequency) => `power_merra2_${frequency}_spatial_utc.zarr`;
const firstSourceYear = 1981;
const normalYears = 30;
const firstNormalEndYear = firstSourceYear + normalYears - 1;
const missing = -32768;
const codec = new Blosc();
const climateCodes = [
  'Af', 'Am', 'Aw', 'BWh', 'BWk', 'BSh', 'BSk',
  'Csa', 'Csb', 'Csc', 'Cwa', 'Cwb', 'Cwc', 'Cfa', 'Cfb', 'Cfc',
  'Dsa', 'Dsb', 'Dsc', 'Dsd', 'Dwa', 'Dwb', 'Dwc', 'Dwd',
  'Dfa', 'Dfb', 'Dfc', 'Dfd', 'ET', 'EF',
];
const codeIndex = new Map(climateCodes.map((code, index) => [code, index + 1]));

const [startArg = String(firstSourceYear), endArg = '2025', ...extraArgs] = process.argv.slice(2);
const startYear = Number(startArg);
const endYear = Number(endArg);
const latestFullYear = new Date().getUTCFullYear() - 1;
if (extraArgs.length || !Number.isInteger(startYear) || !Number.isInteger(endYear) ||
    startYear < firstSourceYear || endYear < startYear || endYear > latestFullYear) {
  throw Error(`Usage: npm run collect -- <start year ${firstSourceYear} or later> <end year up to ${latestFullYear}>`);
}

async function writeAtomic(path, contents) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, contents);
  await rename(temporary, path);
}

async function download(key, useCache = true) {
  const path = join(cache, key);
  if (useCache) {
    try {
      return await readFile(path);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const bytes = await fetchBytes(archive + key);
  if (useCache) await writeAtomic(path, bytes);
  return bytes;
}

async function fetchBytes(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(45_000) });
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 3) throw Error(`${url}: ${error.message}`, { cause: error });
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
}

async function ensureGeography() {
  const base = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/';
  const files = {
    'land.geojson': 'ne_110m_land.geojson',
    'borders.geojson': 'ne_110m_admin_0_boundary_lines_land.geojson',
  };
  await Promise.all(Object.entries(files).map(async ([name, source]) => {
    const path = join(output, name);
    try {
      await readFile(path);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const bytes = await fetchBytes(base + source);
      if (JSON.parse(bytes).type !== 'FeatureCollection') throw Error(`Invalid map data: ${source}`);
      await writeAtomic(path, bytes);
    }
  }));
}

const metadata = Object.fromEntries(await Promise.all(['monthly', 'annual'].map(async (frequency) => {
  const entry = JSON.parse(await download(`${dataset(frequency)}/.zmetadata`, false));
  return [frequency, entry.metadata];
})));

async function coordinates(name) {
  const info = metadata.monthly[`${name}/.zarray`];
  if (info.dtype !== '<f8' || info.shape[0] !== info.chunks[0]) {
    throw Error(`Unexpected POWER ${name} grid encoding`);
  }
  const bytes = await codec.decode(await download(`${dataset('monthly')}/${name}/0`, false));
  return new Float64Array(bytes.buffer, bytes.byteOffset, info.shape[0]);
}

const [latitudes, longitudes] = await Promise.all(['lat', 'lon'].map(coordinates));
const width = longitudes.length;
const height = latitudes.length;
const cells = width * height;
const rowOrder = Array.from(latitudes.keys()).sort((a, b) => latitudes[b] - latitudes[a]);
const columnOrder = Array.from(longitudes.keys()).sort((a, b) => longitudes[a] - longitudes[b]);
const sourceCells = Int32Array.from({ length: cells }, (_, target) =>
  rowOrder[Math.floor(target / width)] * width + columnOrder[target % width],
);

async function readField(frequency, name, index) {
  const info = metadata[frequency][`${name}/.zarray`];
  const attrs = metadata[frequency][`${name}/.zattrs`];
  const filter = info.filters?.[0];
  if (info.chunks.join(',') !== `1,${height},${width}` || info.dtype !== '<f4' ||
      info.order !== 'C' || info.compressor.id !== 'blosc' ||
      filter?.id !== 'fixedscaleoffset' || filter.astype !== '<f4') {
    throw Error(`Unexpected POWER encoding for ${name}`);
  }
  const bytes = await codec.decode(await download(`${dataset(frequency)}/${name}/${index}.0.0`));
  if (bytes.byteLength !== cells * 4) throw Error(`Invalid length for ${name} at index ${index}`);
  const values = new Float32Array(bytes.buffer, bytes.byteOffset, cells);
  let valid = 0;
  for (let i = 0; i < cells; i++) {
    const value = values[i] / filter.scale + filter.offset;
    if (value >= attrs.valid_min && value <= attrs.valid_max) {
      values[i] = value;
      valid++;
    } else {
      values[i] = NaN;
    }
  }
  if (!valid) throw Error(`POWER has no usable ${name} data at index ${index}`);
  return values;
}

function classify(t, p) {
  const hot = Math.max(...t);
  const cold = Math.min(...t);
  const mean = t.reduce((sum, value) => sum + value, 0) / 12;
  const total = p.reduce((sum, value) => sum + value, 0);
  const aprilToSeptember = p.slice(3, 9);
  const octoberToMarch = [...p.slice(9), ...p.slice(0, 3)];
  const aprilToSeptemberTemp = t.slice(3, 9).reduce((sum, value) => sum + value, 0);
  const aprilToSeptemberIsWarmer = aprilToSeptemberTemp > mean * 6;
  const summer = aprilToSeptemberIsWarmer ? aprilToSeptember : octoberToMarch;
  const winter = aprilToSeptemberIsWarmer ? octoberToMarch : aprilToSeptember;
  const summerRain = summer.reduce((sum, value) => sum + value, 0);
  const aridity = 20 * mean + (summerRain > 0.7 * total ? 280 : total - summerRain > 0.7 * total ? 0 : 140);

  if (total < aridity) return (total < aridity / 2 ? 'BW' : 'BS') + (mean >= 18 ? 'h' : 'k');
  if (cold >= 18) {
    const dry = Math.min(...p);
    return dry >= 60 ? 'Af' : dry >= 100 - total / 25 ? 'Am' : 'Aw';
  }
  if (hot <= 10) return hot > 0 ? 'ET' : 'EF';

  const drySummer = Math.min(...summer);
  const dryWinter = Math.min(...winter);
  const summerDry = drySummer < 40 && drySummer < Math.max(...winter) / 3;
  const winterDry = dryWinter < Math.max(...summer) / 10;
  let rain = 'f';
  if (summerDry && (!winterDry || summerRain <= total / 2)) rain = 's';
  else if (winterDry) rain = 'w';

  const group = cold > 0 ? 'C' : 'D';
  const warmMonths = t.filter((value) => value > 10).length;
  const heat = hot >= 22 ? 'a' : warmMonths >= 4 ? 'b' : group === 'D' && cold < -38 ? 'd' : 'c';
  return group + rain + heat;
}

const monthFields = ['T2M', 'PRECTOTCORR_SUM'];
const totals = monthFields.map(() => Array.from({ length: 12 }, () => new Float64Array(cells)));
const counts = monthFields.map(() => Array.from({ length: 12 }, () => new Uint8Array(cells)));

async function addYearToNormal(year, direction) {
  const start = (year - firstSourceYear) * 12;
  for (let month = 0; month < 12; month += 4) {
    const work = Array.from({ length: 4 }, (_, offset) => month + offset).flatMap((index) =>
      monthFields.map(async (name, field) => {
        const values = await readField('monthly', name, start + index);
        const sums = totals[field][index];
        const samples = counts[field][index];
        for (let cell = 0; cell < cells; cell++) {
          const value = values[cell];
          if (Number.isFinite(value)) {
            sums[cell] += value * direction;
            samples[cell] += direction;
          }
        }
      }),
    );
    await Promise.all(work);
  }
}

function storeNumber(buffer, index, value) {
  const rounded = Math.round(value);
  buffer.writeInt16LE(Number.isFinite(rounded) && rounded > missing && rounded <= 32767 ? rounded : missing, index * 2);
}

function calculateClimate() {
  const climate = Buffer.alloc(cells);
  const monthlyT = new Array(12);
  const monthlyP = new Array(12);
  for (let target = 0; target < cells; target++) {
    const source = sourceCells[target];
    let complete = true;
    for (let month = 0; month < 12; month++) {
      if (counts[0][month][source] !== normalYears || counts[1][month][source] !== normalYears) {
        complete = false;
        break;
      }
      monthlyT[month] = totals[0][month][source] / normalYears;
      monthlyP[month] = totals[1][month][source] / normalYears;
    }
    if (complete) climate[target] = codeIndex.get(classify(monthlyT, monthlyP));
  }
  return climate;
}

async function saveYear(year, climate) {
  const index = year - firstSourceYear;
  const days = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000;
  const [t, p, e] = await Promise.all(['T2M', 'PRECTOTCORR_SUM', 'EVLAND'].map(
    (name) => readField('annual', name, index),
  ));
  const buffer = Buffer.alloc(cells * 7);
  for (let target = 0; target < cells; target++) {
    const source = sourceCells[target];
    storeNumber(buffer, target, t[source] * 10);
    storeNumber(buffer, cells + target, p[source]);
    storeNumber(buffer, cells * 2 + target, e[source] * days);
  }
  climate.copy(buffer, cells * 6);
  const compressed = gzipSync(buffer, { level: 6 });
  await writeAtomic(join(output, `${year}.bin.gz`), compressed);
  console.log(`${year}: ${Math.round(compressed.length / 1024)} KiB`);
}

await ensureGeography();
const initialNormalEnd = Math.max(startYear, firstNormalEndYear);
for (let year = initialNormalEnd - normalYears + 1; year <= initialNormalEnd; year++) {
  await addYearToNormal(year, 1);
  if (year % 5 === 0) console.log(`Monthly climate normal through ${year}`);
}
let climate = calculateClimate();
for (let year = startYear; year <= endYear; year++) {
  if (year > initialNormalEnd) {
    await addYearToNormal(year - normalYears, -1);
    await addYearToNormal(year, 1);
    climate = calculateClimate();
  }
  await saveYear(year, climate);
}

const manifest = {
  version: 1,
  source: 'NASA POWER / MERRA-2',
  startYear,
  endYear,
  normalYears,
  firstNormalEndYear,
  width,
  height,
  west: longitudes[columnOrder[0]],
  north: latitudes[rowOrder[0]],
  lonStep: longitudes[columnOrder[1]] - longitudes[columnOrder[0]],
  latStep: latitudes[rowOrder[0]] - latitudes[rowOrder[1]],
  climateCodes,
};
await writeAtomic(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
