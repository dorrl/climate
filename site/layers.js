export const layers = {
  temperature: {
    title: '연평균 기온', unit: '°C', plane: 0, scale: 10,
    limits: [-30, -20, -10, 0, 10, 20, 30],
    colors: ['#252665', '#3f51a5', '#648ac5', '#a9c7de', '#ede9d8', '#f2c483', '#e88a54', '#c7533c'],
    ticks: [0, 2, 3, 5, 6],
  },
  precipitation: {
    title: '연간 강수량', unit: 'mm', plane: 1, scale: 1,
    limits: [100, 250, 500, 1000, 1500, 2500, 3500],
    colors: ['#ede3ce', '#e3e8c9', '#bce0c8', '#90d1cb', '#5cbdc4', '#389ab5', '#3175a6', '#383f86'],
    ticks: [0, 2, 3, 5, 6],
  },
  evaporation: {
    title: '연간 육지 증발량', unit: 'mm', plane: 2, scale: 1, landOnly: true,
    limits: [100, 250, 500, 750, 1000, 1250, 1500],
    colors: ['#f2e9dd', '#eddbba', '#efc183', '#e9a15f', '#d48152', '#bc6659', '#9b4a62', '#713558'],
    ticks: [0, 2, 3, 5, 6],
  },
  climate: { title: '쾨펜 기후 유형', landOnly: true },
};

export const climateGroups = [
  ['A', '열대', '#32a39c'],
  ['B', '건조', '#edb251'],
  ['C', '온대', '#82a949'],
  ['D', '냉대', '#7768b0'],
  ['E', '한대', '#90adba'],
];

export const climates = {
  Af: ['열대 우림', '#148579'], Am: ['열대 몬순', '#32a39c'], Aw: ['열대 사바나', '#69c2a0'],
  BWh: ['고온 사막', '#eb993d'], BWk: ['저온 사막', '#f6c268'],
  BSh: ['고온 스텝', '#d78860'], BSk: ['저온 스텝', '#f3d293'],
  Csa: ['고온 지중해성', '#cab74b'], Csb: ['온난 지중해성', '#d5cf75'], Csc: ['냉량 지중해성', '#dedc9d'],
  Cwa: ['고온 온대 동계 건조', '#697842'], Cwb: ['온난 온대 동계 건조', '#91a161'], Cwc: ['냉량 온대 동계 건조', '#b6bc8d'],
  Cfa: ['온난 습윤', '#68913f'], Cfb: ['서안 해양성', '#9ec557'], Cfc: ['냉량 서안 해양성', '#c4d98e'],
  Dsa: ['냉대 하계 건조 · 고온', '#934e7e'], Dsb: ['냉대 하계 건조 · 온난', '#b56e9a'],
  Dsc: ['냉대 하계 건조 · 냉량', '#ca94b6'], Dsd: ['냉대 하계 건조 · 혹한', '#deb9d3'],
  Dwa: ['냉대 동계 건조 · 고온', '#55428d'], Dwb: ['냉대 동계 건조 · 온난', '#7768b0'],
  Dwc: ['냉대 동계 건조 · 냉량', '#a397ce'], Dwd: ['냉대 동계 건조 · 혹한', '#c4bade'],
  Dfa: ['냉대 습윤 · 고온', '#466497'], Dfb: ['냉대 습윤 · 온난', '#6388b7'],
  Dfc: ['냉대 습윤 · 냉량', '#8aaad0'], Dfd: ['냉대 습윤 · 혹한', '#b3c9e0'],
  ET: ['툰드라', '#90adba'], EF: ['빙설', '#cedde3'],
};

export const missing = -32768;
export const groupNumber = new Intl.NumberFormat('ko-KR');

export function bandIndex(value, limits) {
  let index = 0;
  while (index < limits.length && value >= limits[index]) index++;
  return index;
}
