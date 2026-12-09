import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const readStudioCss = (relativePath: string) =>
  readFileSync(resolve(import.meta.dirname, relativePath), 'utf8');

describe('Studio UI layout regressions', () => {
  it('swaps guest avatar icons for account triggers in every layout (OPEND-6448)', () => {
    const css = readStudioCss('./application.css');
    expect(css).toMatch(/^\.om-account-trigger \.om-default-avatar-icon-solid\s*\{\s*display: none;\s*\}/m);
    const activeTrigger = '.om-account-trigger:is(:hover, :focus-visible, [aria-expanded="true"])';
    expect(css.split('\n')).toContain(`${activeTrigger} .om-default-avatar-icon-outline { display: none; }`);
    expect(css.split('\n')).toContain(`${activeTrigger} .om-default-avatar-icon-solid { display: block; }`);
    expect(readStudioCss('./appSidebar.css')).not.toContain('.om-default-avatar-icon-solid');
  });

  it('scopes Black Friday negative hero offsets away from hosted MCP media guides (OPEND-6435)', () => {
    const css = readStudioCss('./McpConnectionPage.css');
    expect(css).toContain('.om-application[data-has-bf-banner="true"] .om-mcp-page:not([data-media-guide]) .om-mcp-hero-h1');
    expect(css).toContain('.om-application[data-has-bf-banner="true"] .om-mcp-page:not([data-media-guide]) .om-mcp-hero-endpoint');
    expect(css).not.toMatch(/\.om-application\[data-has-bf-banner="true"\]\s+\.om-mcp-hero-h1\s*\{/);
    expect(css).not.toMatch(/\.om-application\[data-has-bf-banner="true"\]\s+\.om-mcp-hero-endpoint\s*\{/);
  });

  it('moves leaderboard hover actions into flex flow so Remix never overlaps row text (OPEND-6450)', () => {
    const css = readStudioCss('./game/gameLeaderboards.css');
    const hoverBlock = css.match(
      /\.om-game-boards-scroll \.om-game-board-row:hover \.om-game-board-action-wrap,[\s\S]*?\{([\s\S]*?)\}/,
    );
    expect(hoverBlock?.[1]).toContain('position: relative;');
    expect(hoverBlock?.[1]).toContain('transform: none;');
  });

  it('centers ChipRail scroll arrow icons and sizes the rail for narrow split panes (OPEND-6457)', () => {
    const chipRailCss = readStudioCss('./game/chipRail.css');
    const arrowBlock = chipRailCss.match(/:root \.om-chip-rail-arrow\s*\{([\s\S]*?)\}/);
    expect(arrowBlock?.[1]).toContain('display: inline-flex;');
    expect(arrowBlock?.[1]).toContain('align-items: center;');
    expect(arrowBlock?.[1]).toContain('justify-content: center;');

    const superAgentCss = readStudioCss('../super-agent/superAgent.css');
    expect(superAgentCss).toContain('.om-sa-showcase-bar > :is(.om-sa-showcase-tabs, .om-sa-showcase-tabs-rail, .om-chip-rail)');
    expect(superAgentCss).toContain(':root .om-chip-rail-arrow');
  });
});
