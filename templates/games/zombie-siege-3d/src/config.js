export const FIELD = { radius: 12.5, coreRadius: 2.2, hull: 100, prep: 6, intermission: 7 };
export const PLAYER = { speed: 6.5, range: 11.5, damage: 20, cadence: 0.29, collectRadius: 1.35 };
export const PADS = [
  { id: 'tower', name: 'Sentry', x: -5, z: -2.7, cost: 24, color: 0x66e7dc },
  { id: 'wall', name: 'Barricade', x: 5, z: -2.7, cost: 20, color: 0xffc16d },
  { id: 'trap', name: 'Shock grid', x: 0, z: 5.8, cost: 22, color: 0xd7a4ff }
];

export const ENEMIES = {
  walker: { hp: 42, speed: 1.7, damage: 5, scrap: 4, score: 75, color: 0x9abd64, scale: 1 },
  runner: { hp: 30, speed: 3, damage: 4, scrap: 5, score: 110, color: 0xd9a86c, scale: 0.85 },
  brute: { hp: 120, speed: 1.17, damage: 13, scrap: 9, score: 240, color: 0xd57857, scale: 1.46 }
};

// Wave entries are [walkers, runners, brutes, entry pattern] in spawn order rotations.
export const LEVELS = [
  { name: 'First Contact', scrap: 24, cadence: 0.83, waves: [[6, 0, 0, 'N'], [7, 3, 0, 'NS'], [9, 4, 1, 'NESW']] },
  { name: 'Broken Perimeter', scrap: 24, cadence: 0.77, waves: [[7, 2, 0, 'WE'], [8, 4, 0, 'WEN'], [10, 3, 2, 'WENS']] },
  { name: 'Dead Freight', scrap: 26, cadence: 0.72, waves: [[8, 1, 1, 'E'], [8, 6, 0, 'ES'], [11, 4, 2, 'ESWN']] },
  { name: 'Night Shift', scrap: 26, cadence: 0.68, waves: [[5, 7, 0, 'SSN'], [10, 4, 2, 'SNE'], [9, 8, 2, 'SWEN']] },
  { name: 'Ash Corridor', scrap: 29, cadence: 0.64, waves: [[9, 4, 1, 'NW'], [7, 9, 1, 'WSE'], [11, 5, 4, 'NWSE']] },
  { name: 'Black Signal', scrap: 30, cadence: 0.62, waves: [[6, 7, 2, 'ENE'], [10, 7, 2, 'ESW'], [9, 10, 3, 'EWNS']] },
  { name: 'Hammer Street', scrap: 31, cadence: 0.59, waves: [[8, 5, 3, 'WWN'], [12, 8, 1, 'WSES'], [10, 8, 4, 'WNEW']] },
  { name: 'Red Horizon', scrap: 32, cadence: 0.56, waves: [[11, 6, 1, 'SNE'], [8, 10, 3, 'SWE'], [9, 8, 5, 'SEWN']] },
  { name: 'No Evacuation', scrap: 34, cadence: 0.53, waves: [[8, 10, 2, 'NSWE'], [12, 8, 3, 'WNES'], [12, 9, 5, 'ENWS']] },
  { name: 'Last Light', scrap: 36, cadence: 0.49, waves: [[10, 9, 3, 'NEWS'], [10, 11, 4, 'SWNE'], [12, 12, 5, 'NESW']] }
];

export const PALETTE = {
  night: 0x222c3b, concrete: 0x333c46, steel: 0x263745, panel: 0x586775,
  light: 0x71f9e5, amber: 0xffac52, danger: 0xff6844, scrap: 0xffd27c
};
