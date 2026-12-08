export const destructionPoints = guard => guard ? 150 : 25;
export const siegeReady = remaining => remaining <= 0;
export const finalCastle = level => level === 3;

function resolve(guardDestroyed, guardsLeft, remaining, level, elapsed) {
  return {
    score: destructionPoints(guardDestroyed),
    phase: guardsLeft > 0 ? 'siege' : siegeReady(remaining) ? 'advance' : 'settling',
    result: guardsLeft === 0 && finalCastle(level) ? 'win' : elapsed >= 90 ? 'loss' : null,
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
    [false, 2, 0, 0, 3],
    [true, 0, .9, 0, 12],
    [true, 0, 0, 0, 12.9],
    [true, 0, 0, 3, 70],
  ].map((facts, i) => ({ fromTick: i + 1, toTick: i + 1, action: { type: 'resolve', facts } }));
}

export function runSelfTests() {
  return {
    destructionReward: { pass: destructionPoints(true) === 150 && destructionPoints(false) === 25, detail: 'Award 150 points for a guard and 25 for building blocks.' },
    siegeDelay: { pass: !siegeReady(.01) && siegeReady(0), detail: 'Wait for the full stage delay before placing the next castle.' },
    finalCastle: { pass: !finalCastle(2) && finalCastle(3), detail: 'Only clearing the fourth castle wins.' },
  };
}
