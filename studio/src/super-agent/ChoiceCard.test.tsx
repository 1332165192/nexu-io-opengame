// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentChat, SuperAgentChoiceCard } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { ChoiceCard } from './ChoiceCard';
import { ExecutionTimeline } from './ExecutionTimeline';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(element: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(element);
  });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 15));
  });
}

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function makeChoiceCard(overrides: Partial<SuperAgentChoiceCard> = {}): SuperAgentChoiceCard {
  return {
    id: 'card-align-1',
    title: 'Pick your game direction',
    subtitle: 'Pre-selected defaults are ready to start immediately.',
    groups: [
      {
        id: 'loop',
        label: 'Core loop',
        selectionMode: 'single',
        options: [
          { id: 'waves', label: 'Arena waves', description: 'Fast escalating waves' },
          { id: 'explore', label: 'Dungeon crawl', description: 'Room-by-room exploration' },
        ],
        defaultOptionIds: ['waves'],
      },
      {
        id: 'extras',
        label: 'Features',
        selectionMode: 'multi',
        options: [
          { id: 'upgrades', label: 'Upgrade draft' },
          { id: 'bosses', label: 'Boss rounds' },
        ],
        defaultOptionIds: ['upgrades'],
      },
    ],
    conceptArtOption: {
      enabled: true,
      defaultChecked: false,
      label: 'Generate 1 concept art anchor first',
    },
    defaultActionLabel: 'Start with defaults',
    ...overrides,
  };
}

describe('ChoiceCard', () => {
  it('renders ODUI controls with pre-selected defaults, opt-in concept art unchecked by default, and prevents double-submit', async () => {
    let resolveSubmit!: (ok: boolean) => void;
    const onSubmit = vi.fn(
      () => new Promise<boolean>(resolve => { resolveSubmit = resolve; }),
    );
    const card = makeChoiceCard();

    mount(
      <I18nProvider initialLocale="en">
        <ChoiceCard card={card} isLatestTurn={true} onSubmit={onSubmit} />
      </I18nProvider>,
    );
    await flush();

    // Every button must come from shared ODUI Button (zero raw native <button>).
    const buttons = [...container!.querySelectorAll('button')];
    expect(buttons.length).toBeGreaterThanOrEqual(6);
    for (const btn of buttons) {
      expect(btn.getAttribute('data-odui-component')).toBe('button');
    }

    // Pre-selected defaults are active on mount.
    const wavesBtn = container!.querySelector<HTMLButtonElement>('[data-choice-option-id="waves"]')!;
    const exploreBtn = container!.querySelector<HTMLButtonElement>('[data-choice-option-id="explore"]')!;
    const bossesBtn = container!.querySelector<HTMLButtonElement>('[data-choice-option-id="bosses"]')!;
    expect(wavesBtn.getAttribute('aria-checked')).toBe('true');
    expect(exploreBtn.getAttribute('aria-checked')).toBe('false');

    // Concept art toggle starts strictly unchecked.
    const conceptBtn = container!.querySelector<HTMLButtonElement>('[data-choice-concept-art="true"]')!;
    expect(conceptBtn).toBeTruthy();
    expect(conceptBtn.getAttribute('aria-checked')).toBe('false');

    // Clean resting state: single primary CTA ("Start with defaults"), zero reset button.
    expect(container!.querySelector('[data-choice-action="reset"]')).toBeNull();
    expect(container!.querySelector('[data-choice-action="defaults"]')?.textContent).toContain('Start with defaults');

    // Change single-select, add multi-select option, and opt in to concept art.
    await act(async () => {
      exploreBtn.click();
      bossesBtn.click();
      conceptBtn.click();
    });
    expect(exploreBtn.getAttribute('aria-checked')).toBe('true');
    expect(wavesBtn.getAttribute('aria-checked')).toBe('false');
    expect(bossesBtn.getAttribute('aria-checked')).toBe('true');
    expect(conceptBtn.getAttribute('aria-checked')).toBe('true');
    expect(container!.querySelector('[data-choice-action="reset"]')).toBeTruthy();

    // Rapid double-click on "Confirm & start" MUST submit strictly once.
    const confirmBtn = container!.querySelector<HTMLButtonElement>('[data-choice-action="confirm"]')!;
    await act(async () => {
      confirmBtn.click();
      confirmBtn.click();
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const callArg = onSubmit.mock.calls[0][0];
    expect(callArg.response).toEqual({
      cardId: 'card-align-1',
      selections: { loop: ['explore'], extras: ['upgrades', 'bosses'] },
      generateConceptArt: true,
      usedDefaults: false,
    });
    expect(callArg.text).toContain('Dungeon crawl');
    expect(callArg.text).toContain('Boss rounds');
    expect(callArg.text).toContain('concept art style anchor');

    // Resolve submission -> transitions into compact resolved state with zero submit buttons.
    await act(async () => {
      resolveSubmit(true);
    });
    await flush();

    const resolved = container!.querySelector('[data-choice-card-resolved="true"]')!;
    expect(resolved).toBeTruthy();
    expect(resolved.textContent).toContain('Direction confirmed');
    expect(resolved.textContent).toContain('Dungeon crawl');
    expect(resolved.textContent).toContain('Concept art anchor');
    expect(container!.querySelector('[data-choice-action="confirm"]')).toBeNull();
  });

  it('supports resetting edits back to defaults, 1-click default submit, and hides concept art toggle when omitted', async () => {
    const onSubmit = vi.fn(async () => true);
    const card = makeChoiceCard({ conceptArtOption: undefined });

    mount(
      <I18nProvider initialLocale="en">
        <ChoiceCard card={card} isLatestTurn={true} onSubmit={onSubmit} />
      </I18nProvider>,
    );
    await flush();

    // Concept art toggle must not render when omitted (forbid / unavailable).
    expect(container!.querySelector('[data-choice-concept-art="true"]')).toBeNull();

    // Edit an option -> quiet Reset appears and primary switches to Confirm; clicking Reset restores defaults cleanly.
    const exploreBtn = container!.querySelector<HTMLButtonElement>('[data-choice-option-id="explore"]')!;
    await act(async () => {
      exploreBtn.click();
    });
    const resetBtn = container!.querySelector<HTMLButtonElement>('[data-choice-action="reset"]')!;
    expect(resetBtn).toBeTruthy();
    expect(container!.querySelector('[data-choice-action="confirm"]')).toBeTruthy();

    await act(async () => {
      resetBtn.click();
    });
    expect(container!.querySelector('[data-choice-action="reset"]')).toBeNull();
    const defaultsBtn = container!.querySelector<HTMLButtonElement>('[data-choice-action="defaults"]')!;
    await act(async () => {
      defaultsBtn.click();
    });
    await flush();

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].response).toEqual({
      cardId: 'card-align-1',
      selections: { loop: ['waves'], extras: ['upgrades'] },
      generateConceptArt: false,
      usedDefaults: true,
    });
    expect(container!.querySelector('[data-choice-card-resolved="true"]')?.textContent).toContain('Started with defaults');
  });

  it('localizes labels in zh-CN and renders superseded state on older turns without submit controls', async () => {
    const card = makeChoiceCard();
    mount(
      <I18nProvider initialLocale="zh-CN">
        <div>
          <ChoiceCard card={card} isLatestTurn={true} onSubmit={vi.fn(async () => true)} />
          <ChoiceCard card={{ ...card, id: 'card-old' }} isLatestTurn={false} onSubmit={vi.fn(async () => true)} />
        </div>
      </I18nProvider>,
    );
    await flush();

    const active = container!.querySelector('[data-choice-card-active="true"]')!;
    expect(active.textContent).toContain('按默认开始');
    expect(active.textContent).toContain('先生成 1 张概念图定画风');

    // Editing reveals localized Reset and switches primary CTA to Confirm.
    const exploreBtn = active.querySelector<HTMLButtonElement>('[data-choice-option-id="explore"]')!;
    await act(async () => {
      exploreBtn.click();
    });
    expect(active.textContent).toContain('确认并开始');
    expect(active.textContent).toContain('恢复默认');

    const superseded = container!.querySelector('[data-superseded="true"]')!;
    expect(superseded).toBeTruthy();
    expect(superseded.textContent).toContain('已跳过 — 已在对话中继续');
    expect(superseded.querySelector('button')).toBeNull();
  });

  it('renders ChoiceCard inside ExecutionTimeline at the bottom of the Turn 1 assistant message', async () => {
    const now = Date.now();
    const onSubmitChoiceCard = vi.fn(async () => true);
    const chat: SuperAgentChat = {
      id: 'chat-align-1',
      title: 'Cat cafe',
      engine: 'codex',
      permissionMode: 'auto',
      interactionTrack: 'creative-align',
      supportsChoiceCard: true,
      state: 'idle',
      createdAt: now,
      updatedAt: now,
      artifacts: [],
      approvals: [],
      messages: [
        {
          id: 'u1',
          role: 'user',
          text: 'Make a cozy cat cafe game',
          createdAt: now,
          interactionTrack: 'creative-align',
          supportsChoiceCard: true,
        },
        {
          id: 'a1',
          role: 'assistant',
          text: 'Pick a quick direction before I build:',
          status: 'completed',
          createdAt: now + 10,
          choiceCard: makeChoiceCard(),
        },
      ],
    };

    mount(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={chat}
          busy={false}
          sending={false}
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
          onSubmitChoiceCard={onSubmitChoiceCard}
        />
      </I18nProvider>,
    );
    await flush();

    const assistantArticle = container!.querySelector('article[data-role="assistant"]')!;
    expect(assistantArticle).toBeTruthy();
    expect(assistantArticle.textContent).toContain('Pick a quick direction before I build:');
    const activeCard = assistantArticle.querySelector('[data-choice-card-active="true"]')!;
    expect(activeCard).toBeTruthy();

    const primaryBtn = activeCard.querySelector<HTMLButtonElement>('[data-choice-action="defaults"]')!;
    await act(async () => {
      primaryBtn.click();
    });
    await flush();

    expect(onSubmitChoiceCard).toHaveBeenCalledTimes(1);
    expect(onSubmitChoiceCard.mock.calls[0][0].response.cardId).toBe('card-align-1');
  });

  it('strips streaming partial choice-card fences from live commentary and progress notes in ExecutionTimeline', async () => {
    const now = Date.now();
    const chat: SuperAgentChat = {
      id: 'chat-streaming-fence',
      title: 'Lantern glider',
      engine: 'codex',
      intent: 'game',
      permissionMode: 'auto',
      interactionTrack: 'creative-align',
      supportsChoiceCard: true,
      state: 'running',
      createdAt: now,
      updatedAt: now,
      artifacts: [],
      approvals: [],
      messages: [
        {
          id: 'u1',
          role: 'user',
          text: 'Make a lantern glider exploration game',
          createdAt: now,
          interactionTrack: 'creative-align',
          supportsChoiceCard: true,
        },
        {
          id: 'c1',
          role: 'assistant',
          phase: 'commentary',
          status: 'streaming',
          text: 'Preparing your options:\n\n```opendesign-choice-card\n{"id":"leak","title":"Hidden',
          createdAt: now + 5,
        },
        {
          id: 't1',
          role: 'tool',
          text: 'inspect',
          status: 'completed',
          createdAt: now + 10,
          toolEvent: { name: 'opendesign_project_read', status: 'completed' },
        },
        {
          id: 'c2',
          role: 'assistant',
          phase: 'commentary',
          status: 'streaming',
          text: 'Almost ready:\n\n```opendesign-choice',
          createdAt: now + 15,
        },
      ],
    };

    mount(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={chat}
          busy={true}
          sending={false}
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    );
    await flush();

    const textContent = container!.textContent ?? '';
    expect(textContent).toContain('Preparing your options:');
    expect(textContent).toContain('Almost ready:');
    expect(textContent).not.toContain('opendesign-choice');
    expect(textContent).not.toContain('"leak"');
    expect(textContent).not.toContain('Hidden');
  });
});
