export const FIELD = {
  halfWidth: 5.5, spawnZ: -31, barricadeZ: -2.2, expandedZ: -8.8, backZ: 9.8,
  hull: 100, integrity: 100, speed: 6.5, range: 16, pickupRadius: 2.9,
  gunDamage: 19, gunInterval: 0.245, streakTime: 2.4,
};

export const PALETTE = {
  ground: 0x343635, road: 0x343d42, shoulder: 0x54514a, paint: 0xdcd2b6,
  concrete: 0x767d7c, metal: 0x253740, rust: 0xa7472a, amber: 0xffb054,
  mint: 0x6ee8cf, danger: 0xff7058, player: 0xe59448,
};

export const ENEMIES = {
  walker: { health: 32, speed: 3.1, damage: 4, cash: 9, score: 100, scale: 0.95, skin: 0x969c68, coat: 0x6b7351 },
  runner: { health: 19, speed: 5.3, damage: 3, cash: 10, score: 150, scale: 0.82, skin: 0xb2ab79, coat: 0x995e48 },
  brute: { health: 110, speed: 2.15, damage: 9, cash: 28, score: 360, scale: 1.38, skin: 0xa08e6e, coat: 0x644e4f },
};

export const PADS = [
  { id: 'turret', label: 'SENTRY', x: -3.55, z: 3.6, cost: 35, color: PALETTE.mint },
  { id: 'power', label: 'FIREPOWER', x: 3.55, z: 3.6, cost: 55, color: PALETTE.amber },
  { id: 'expand', label: 'EXPAND', x: 0, z: -0.7, cost: 70, color: PALETTE.mint },
  { id: 'forward', label: 'SENTRY II', x: 3.65, z: -5.7, cost: 95, color: PALETTE.mint },
];

// Each wave contains a timed formation. L, M and R anchor groups to highway lanes.
export const STAGES = [
  { name: 'First Contact', text: 'Build your first sentry. Keep the barricade standing.', cash: 25, waves: ['Lww Mww Rww', 'Rwr Mwww Lww Mrr', 'Lwww Rrr Mb Rww Mww'] },
  { name: 'Exit Closed', text: 'Runners push hard through both shoulders.', cash: 25, waves: ['Lrr Mww Rrr', 'Rwww Lrr Mrr Rwr', 'Lbw Rrr Mwww Lrr Mbw'] },
  { name: 'Broken Convoy', text: 'Brutes lead the attack. Upgrade your firepower early.', cash: 35, waves: ['Mbw Lww Rww', 'Rbw Mrr Lb Lww', 'Lb Rbw Mrr Lrwb Mrr'] },
  { name: 'Dead Lane', text: 'Alternating rushes force you to move for cash.', cash: 35, waves: ['Lrrr Rrrr Mww', 'Rb Lrr Mrrr Rwr Lbw', 'Mbb Rrrr Lrrr Mwww Mb'] },
  { name: 'Black Toll', text: 'Hold the centre while heavy packs attack the flanks.', cash: 40, waves: ['Lbw Rbw Mrrr', 'Mwww Lbr Rbr Mrr Lww', 'Lbbr Rbbr Mrrr Rww Mb'] },
  { name: 'Last Detour', text: 'Push the barricade forward to open a second sentry pad.', cash: 45, waves: ['Lrrr Mbw Rrrr Lww', 'Rbb Lrrr Mbr Rrrr Lbw', 'Mbbb Lrrr Rrrr Mrrr Lbw Rbw'] },
  { name: 'Red Mile', text: 'Short gaps leave little time to rest or resupply.', cash: 45, waves: ['Lrrr Rrrr Mbr Lbr', 'Rrrr Mbb Lrrr Rb Mrr', 'Lbbr Rbbr Mrrr Lrrr Rrrr Mbb'] },
  { name: 'No Evac', text: 'Reserve room to dodge when the centre lane floods.', cash: 50, waves: ['Mrrrr Lbr Rbr Mrrr', 'Mbbb Lrrr Rrrr Mrrr Lbr', 'Mbbbr Rrrrr Lrrrr Mrrr Lbb Rbb'] },
  { name: 'The Long Night', text: 'Heavy packs return before the last wave clears.', cash: 55, waves: ['Lbb Rbb Mrrrr Lrr', 'Rbbb Lrrrr Mbb Rrr Lbb Mrr', 'Lbbb Rbbb Mrrrr Lrrr Rrrr Mbbb'] },
  { name: 'Final Barricade', text: 'Everything left on the highway is coming for this gate.', cash: 60, waves: ['Mbbb Lrrrr Rrrrr Mbw', 'Lbbbr Rbbbr Mrrrr Lrr Rrr Mbb', 'Mbbbb Lrrrr Rrrrr Lbbb Rbbb Mrrrr Mbb'] },
];

export const LANES = { L: -3.6, M: 0, R: 3.6 };
export const TYPES = { w: 'walker', r: 'runner', b: 'brute' };
