export const keyPoints = () => 100;
export const canEnterPortal = (hasKey, distance) => hasKey && distance < 26;
export const finalMaze = level => level === 2;

function resolve(hasKey, distance, level, elapsed) {
  const canExit = canEnterPortal(hasKey, distance);
  return {
    score: hasKey ? keyPoints() : 0,
    phase: canExit ? 'portal' : 'maze',
    result: canExit && finalMaze(level) ? 'win' : elapsed >= 90 ? 'loss' : null,
  };
}

export const meta = { minPlayers: 1, maxPlayers: 1, simulationScope: 'rule-observations' };

export function setup(_ctx, [player]) {
  return { player, score: 0, phase: 'ready', result: null };
}

export function validateAction(state, player, action) {
  return player === state.player && state.result === null && action?.type === 'resolve'
    && Array.isArray(action.facts)
    && action.facts.length === resolve.length
    && action.facts.every(value => typeof value === 'boolean' || Number.isFinite(value));
}

// Inputs represent the observations the browser's mechanics supply to the rules.
export function applyAction(state, _player, action) {
  if (action.type !== 'resolve') return state;
  return { ...state, ...resolve(...action.facts) };
}

export function viewFor({ score, phase, result }) {
  return { score, phase, result };
}

export function isGameOver({ result, player }) {
  return { over: result !== null, winners: result === 'win' ? [player] : [] };
}

export function referenceRoute() {
  return [
    [false, 10, 0, 7],
    [true, 26, 0, 10],
    [true, 10, 0, 13],
    [true, 10, 2, 35],
  ].map((facts, i) => ({ fromTick: i + 1, toTick: i + 1, action: { type: 'resolve', facts } }));
}

export function runSelfTests() {
  return {
    keyReward: { pass: keyPoints() === 100, detail: 'Collecting a key awards 100 points.' },
    portalGate: { pass: !canEnterPortal(false, 0) && !canEnterPortal(true, 26) && canEnterPortal(true, 25), detail: 'Require the key and a distance under 26 to enter the portal.' },
    finalMaze: { pass: !finalMaze(1) && finalMaze(2), detail: 'Only the third maze completes the run.' },
  };
}
