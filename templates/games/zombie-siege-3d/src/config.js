export const RULES = {
  arena: 11.7, wallRadius: 5.5, coreRadius: 1.65,
  coreHealth: 100, wallHealth: 50, moveSpeed: 7.4,
  rifleRange: 9, rifleDamage: 20, rifleDelay: .31,
  buildTime: .52, pickupRadius: 2.15, maxUpgrade: 3,
  spawnRadius: 13.4, dropValue: 6, comboWindow: 2.3,
};

export const PADS = [
  { id: 'tower', label: 'Sentry', x: -3.35, z: 1.9, color: 0x5de3ef, cost: [18, 28, 40] },
  { id: 'wall', label: 'Wall', x: 2.8, z: 2.65, color: 0xffc476, cost: [16, 24, 34] },
  { id: 'trap', label: 'Blades', x: .1, z: -3.9, color: 0xff7954, cost: [15, 25, 35] },
];

export const ENEMIES = {
  shambler: { hp: 38, speed: 2.05, damage: 6, scale: 1, color: 0x9cbc68, points: 100 },
  runner: { hp: 26, speed: 3.55, damage: 5, scale: .84, color: 0xd5b467, points: 125 },
  brute: { hp: 112, speed: 1.38, damage: 15, scale: 1.38, color: 0x919e70, points: 275 },
};

// A wave defines an ordered mix, a cadence, and the lanes it rotates through.
// Lane 0 is east. The remaining lanes advance clockwise in world coordinates.
const wave = (mix, lanes, interval) => ({
  types: [...mix].map(type => ({ s: 'shambler', r: 'runner', b: 'brute' })[type]),
  lanes, interval,
});

export const STAGES = [
  { name: 'First Contact', intel: 'Slow scouts test your perimeter.', supply: 24, waves: [wave('ssssss', [5, 7, 3, 1], .72), wave('sssrssrs', [4, 0, 6, 2], .59)] },
  { name: 'Broken Relay', intel: 'Fast packs rush opposite gates.', supply: 25, waves: [wave('srrssrr', [4, 0], .64), wave('rssrrssrr', [6, 2, 7], .52)] },
  { name: 'The Quarry', intel: 'Heavy brutes lead the charge.', supply: 26, waves: [wave('bssrssr', [5, 7], .7), wave('sbsrsbsrr', [4, 6, 0], .58)] },
  { name: 'Crossfire', intel: 'Three approaches open at once.', supply: 28, waves: [wave('srssssrr', [1, 4, 6], .56), wave('brssrsbrrs', [3, 0, 5], .49), wave('ssrbssrrbs', [2, 6, 4], .46)] },
  { name: 'Rust Basin', intel: 'Armored waves grind down the wall.', supply: 30, waves: [wave('sbssbrrrr', [2, 3, 4], .62), wave('rsbrssbrss', [5, 7, 0], .46), wave('bsrsbrrsrbs', [0, 4, 6, 2], .43)] },
  { name: 'Night Shift', intel: 'Runner packs leave little time to build.', supply: 32, waves: [wave('rrrsrsrsrr', [5, 1, 7], .47), wave('rsbrrrsrrrs', [3, 0, 6], .43), wave('rrssrbrrsbrs', [2, 6, 4], .4)] },
  { name: 'Ash Corridor', intel: 'Brutes push through narrow lanes.', supply: 34, waves: [wave('bssrrbsrrs', [0, 1, 2], .48), wave('sbrbsrrbsrr', [4, 5, 6], .46), wave('brrssbrrsbrss', [7, 3, 5, 1], .38)] },
  { name: 'Dead Signal', intel: 'The horde alternates fast and heavy attacks.', supply: 35, waves: [wave('rrrsrrsrrrr', [7, 3, 6, 2], .43), wave('bssbssbsbsss', [3, 4, 5], .45), wave('rbrrsrbrrsrbrr', [0, 2, 4, 6], .36)] },
  { name: 'Blackout', intel: 'All eight approaches are compromised.', supply: 37, waves: [wave('srbrrssbrsrs', [0, 1, 2, 3, 4, 5, 6, 7], .42), wave('bsrrbsrrbssrr', [3, 7, 0, 4], .39), wave('rrbsrsbrrbsrsbr', [6, 2, 5, 1], .35)] },
  { name: 'Last Light', intel: 'Four waves decide the fate of the outpost.', supply: 39, waves: [wave('rrbsssrrbsrss', [4, 6, 0, 2], .44), wave('brrbsrsrrbrrrs', [5, 1, 7, 3], .39), wave('rsbrrsbrsbsrrbs', [0, 3, 6, 1], .35), wave('brrsbsrrbrsbrsrrb', [5, 2, 7, 4, 1, 6, 3, 0], .32)] },
];

export const PALETTE = {
  earth: 0x424b46, concrete: 0x526263, steel: 0x283b41,
  ice: 0x64e5eb, amber: 0xffbd72, warning: 0xff7257,
};
