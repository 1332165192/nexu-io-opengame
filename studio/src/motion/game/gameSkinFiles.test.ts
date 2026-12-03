import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readRemixSpec } from './gameSkins';

// Every built-in template that declares looks must ship them, and its game must read `?skin=`.
const games = path.resolve(__dirname, '../../../../templates/games');
const withLooks = readdirSync(games)
  .filter(id => existsSync(path.join(games, id, 'game.json')))
  .map(id => ({ id, card: JSON.parse(readFileSync(path.join(games, id, 'game.json'), 'utf8')) }))
  .filter(({ card }) => card.remix?.skins?.length > 1);

describe('built-in template looks', () => {
  it('finds the templates that declare looks', () => {
    expect(withLooks.length).toBeGreaterThan(1);
  });

  // Hosted templates (Gold Miner) keep their files in templates/game-edits and are checked there.
  for (const { id, card } of withLooks.filter(({ id }) => existsSync(path.join(games, id, 'index.html')))) {
    it(`${id}: every declared look is well formed and shipped`, () => {
      const template = readRemixSpec({ id, orientation: card.orientation, remix: card.remix })!;
      expect(template.skins.map(skin => skin.id)).toEqual(card.remix.skins.map((skin: { id: string }) => skin.id));
      expect(template.skins[0].id).toBe('original');
      for (const skin of template.skins) expect(existsSync(path.join(games, id, skin.thumb)), skin.thumb).toBe(true);

      const shipped = existsSync(path.join(games, id, 'skins')) ? readdirSync(path.join(games, id, 'skins')).sort() : [];
      expect(shipped).toEqual(template.skins.slice(1).map(skin => skin.id).sort());
      for (const look of shipped) {
        // A look only replaces pictures the original has, under the same name.
        for (const file of readdirSync(path.join(games, id, 'skins', look, 'assets'))) {
          expect(existsSync(path.join(games, id, 'assets', file)), `${look}/${file}`).toBe(true);
        }
      }
    });

    it(`${id}: the game reads the look from the address`, () => {
      expect(readFileSync(path.join(games, id, 'index.html'), 'utf8')).toMatch(/<script data-og-skin>[\s\S]*?get\("skin"\)[\s\S]*?<\/script>/);
    });
  }
});
