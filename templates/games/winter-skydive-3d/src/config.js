export const FLIGHT = {
  width: 11.5,
  length: 430,
  openAt: 318,
  launchHeight: 103,
  glideHeight: 22,
  diveSpeed: 36,
  glideSpeed: 23,
  steering: 24,
  ringDistances: [38, 75, 113, 152, 192, 232, 273, 313, 354, 390],
  peakDistances: [95, 173, 253, 334],
};

export const PALETTES = {
  dawn: { fog: 0xaccde4, snow: 0xddeeff, rock: 0x526c93, light: 0xffe3d0 },
  blue: { fog: 0x95cfe8, snow: 0xdaf4ff, rock: 0x446d94, light: 0xe3f9ff },
  rose: { fog: 0xd2b9d7, snow: 0xf2e5ff, rock: 0x69678d, light: 0xffcab8 },
  frost: { fog: 0x93b7d1, snow: 0xe2f0f8, rock: 0x415779, light: 0xd6e3ff },
};

export const STAGES = [
  { name: 'Glacier Run',   palette: 'dawn',  rings: [0, 1, -2, -4, -2, 2, 4, 2, 0, 0], peaks: [-8, 8, -8, 8], target: 0, radius: 4.4, gate: 3.25, wind: 0 },
  { name: 'Frostline',     palette: 'blue',  rings: [0, -3, -5, -3, 1, 5, 7, 3, 1, -1], peaks: [7, -8, -6, 9], target: -2, radius: 4.2, gate: 3.1, wind: 0.4 },
  { name: 'Snowdrift',     palette: 'dawn',  rings: [2, 5, 7, 2, -2, -6, -7, -3, 1, 3], peaks: [-7, -8, 5, 7], target: 4, radius: 4, gate: 3, wind: 0.55 },
  { name: 'Blue Couloir',  palette: 'blue',  rings: [-2, -5, -7, -1, 5, 7, 1, -5, -4, -2], peaks: [6, -7, -7, 7], target: -3, radius: 3.8, gate: 2.9, wind: 0.7 },
  { name: 'Rose Ridge',    palette: 'rose',  rings: [3, 7, 2, -4, -7, -3, 4, 8, 5, 3], peaks: [-6, 6, 7, -7], target: 5, radius: 3.6, gate: 2.8, wind: 0.85 },
  { name: 'Ice Needle',    palette: 'frost', rings: [-4, -8, -4, 3, 8, 5, -3, -8, -6, -4], peaks: [5, -6, 7, 6], target: -5, radius: 3.4, gate: 2.7, wind: 1 },
  { name: 'Crosswind',     palette: 'blue',  rings: [5, 8, 1, -7, -5, 4, 8, 1, -6, -3], peaks: [-6, 7, -7, -7], target: -5, radius: 3.2, gate: 2.6, wind: 1.2 },
  { name: 'White Pass',    palette: 'frost', rings: [-5, -8, -1, 7, 5, -4, -8, -1, 6, 3], peaks: [6, -7, 7, 7], target: 5, radius: 3, gate: 2.5, wind: 1.4 },
  { name: 'Sundown Face',  palette: 'rose',  rings: [4, -3, -8, -1, 8, 2, -7, -2, 6, 7], peaks: [7, -7, 7, -7], target: 6, radius: 2.8, gate: 2.4, wind: 1.55 },
  { name: 'Summit Trial',  palette: 'frost', rings: [-4, 4, 8, 0, -8, -1, 8, 2, -7, -8], peaks: [-7, 7, -7, 7], target: -7, radius: 2.6, gate: 2.3, wind: 1.75 },
];
