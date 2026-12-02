// The hero row of the remix panel: the look's own hero, two ready-made ones, an upload, and "draw one
// with AI". Ready-made and uploaded heroes swap in at once without an account. Drawing follows the same
// account rules as media generation in the Super Agent and shows the same card: sign in first, then
// upgrade when the plan does not include AI media. See drawHeroWithAi for what is still MOCK.
import { useCallback, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { Popover } from '../components/ui/Popover';
import { RemixIcon } from '../icons/RemixIcons';
import { useI18n } from '../i18n/I18n';
import {
  addHeroToLibrary, countHeroAiUse, drawHeroWithAi, heroDataUrl, heroPreviewUrl, useRemixState,
  type GameSkinSelection, type GameSkinTemplate,
} from '../motion/game/gameSkins';
import { reportGameRemixClick, reportGameRemixResult } from '../motion/game/gameTracking';
import { gatewayRequest } from '../motion/gatewayClient';
import type { AccountSummary } from '../../../shared/provider-directory';
import type { GameCard } from '../../../shared/game-contract';
import type { SuperAgentActionCard } from '../../../shared/super-agent';
import { AccountHandoffCard } from './AccountHandoffCard';
import { planMediaEntitlement } from './accountHandoff';

/** Shown to the player as the usual wait for one drawing. PROTOTYPE: to be measured once the service is connected. */
export const HERO_AI_SECONDS = 40;
const EXAMPLES = ['A corgi driving a tiny excavator', 'A robot miner with a glowing helmet', 'A panda in a hot-air balloon'];
type Gate = Extract<SuperAgentActionCard['kind'], 'sign_in' | 'upgrade_free' | 'upgrade_go'>;
const GATE_ENTRY = { sign_in: 'agent_media_signed_out', upgrade_free: 'agent_media_upgrade_free', upgrade_go: 'agent_media_upgrade_go' } as const;

export function GameHeroPicker({ gameId, template, selection, onChange, game, onOpenAccount, showMockControls }: {
  /** The game whose bundle the hero pictures are read from. */
  gameId: string;
  template: GameSkinTemplate;
  selection: GameSkinSelection;
  onChange: (next: GameSkinSelection) => void;
  game: GameCard | null;
  /** Opens account settings, for the card's "use your own key" path. */
  onOpenAccount?: () => void;
  /** Shows the prototype-only shortcut that stands in for finishing the account step. */
  showMockControls?: boolean;
}) {
  const { t } = useI18n();
  const remix = useRemixState();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadFailed, setUploadFailed] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [drawing, setDrawing] = useState<'idle' | 'checking' | 'busy' | 'failed'>('idle');
  const [justDrawn, setJustDrawn] = useState(false);
  // The account step standing between the player and the drawing; the description stays in `prompt` meanwhile.
  const [gate, setGate] = useState<Gate | null>(null);
  const [gateRound, setGateRound] = useState(0);
  // PROTOTYPE: once the mock shortcut stood in for signing in, the forced signed-out state no longer applies.
  const mockSignedInRef = useRef(false);
  // The latest pick, so a slow upload or drawing only changes the hero and keeps everything chosen meanwhile.
  const latest = useRef({ selection, onChange, gameId });
  latest.current = { selection, onChange, gameId };
  // `forGame`: a result that arrives after the player moved to another game is dropped.
  const setHero = useCallback((hero: string | undefined, forGame?: string) => {
    const { selection: current, onChange: change, gameId: shown } = latest.current;
    if (forGame && forGame !== shown) return;
    change({ skinId: current.skinId, params: current.params, ...(hero ? { hero } : {}) });
  }, []);

  const skin = template.skins.find(item => item.id === selection.skinId) ?? template.skins[0];
  const library = remix.heroLibrary[template.id] ?? [];
  const ai = template.heroAi;
  // Drawings a plan without AI media may still make, as declared by the card (0 today). MOCK: counted in this browser.
  const freeLeft = ai ? Math.max(0, ai.freeTries - remix.heroAiUsed) : 0;

  const draw = useCallback((sentence: string, free: boolean) => {
    setGate(null);
    setDrawing('busy');
    setJustDrawn(false);
    const startedAt = performance.now();
    const skinId = latest.current.selection.skinId;
    const askedFor = gameId;
    drawHeroWithAi(template, skinId, sentence).then(result => {
      if (free) countHeroAiUse();
      addHeroToLibrary(template.id, result, 'ai');
      setHero(result, askedFor);
      setDrawing('idle');
      setJustDrawn(true);
      reportGameRemixResult('hero_ai_generate', game, performance.now() - startedAt);
    }).catch(() => {
      setDrawing('failed');
      reportGameRemixResult('hero_ai_generate', game, performance.now() - startedAt, 'failure');
    });
  }, [game, gameId, setHero, template]);

  // The same account rules as media generation in the Super Agent: signed in, on a plan that includes AI media.
  const start = useCallback(async (sentence: string) => {
    setDrawing('checking');
    // PROTOTYPE: `?remixSignedOut=1` / `?remixPlan=free` on a dev server show the account steps without changing the account.
    const forced = import.meta.env.DEV && typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
    let summary: AccountSummary | null = null;
    try { summary = await gatewayRequest<AccountSummary>('settings/account'); } catch { /* treated as signed out below */ }
    const signedIn = summary?.state === 'signed-in' && !(forced?.has('remixSignedOut') && !mockSignedInRef.current);
    const plan = forced?.get('remixPlan') ?? summary?.plan;
    if (!signedIn) { setDrawing('idle'); setGateRound(v => v + 1); setGate('sign_in'); return; }
    if (planMediaEntitlement(plan) !== 'not-included') { draw(sentence, false); return; }
    if (freeLeft > 0) { draw(sentence, true); return; }
    setDrawing('idle');
    setGateRound(v => v + 1);
    setGate((plan ?? '').toLowerCase().includes('go') ? 'upgrade_go' : 'upgrade_free');
  }, [draw, freeLeft]);

  const options: Array<{ key: string; hero?: string; label: string; kind: 'default' | 'preset' | 'upload' | 'ai' }> = [
    { key: 'default', label: t('Original hero'), kind: 'default' },
    ...(skin.heroes ?? []).map(item => ({ key: item.id, hero: item.src, label: t(item.name), kind: 'preset' as const })),
    ...library.map(item => ({ key: item.id, hero: item.src, label: t(item.kind === 'ai' ? 'Drawn with AI' : 'Your picture'), kind: item.kind })),
  ];

  return (
    <section className="om-remix-section" data-testid="remix-hero">
      <header>
        <RemixIcon name="user-3-line" size={15} />
        <strong>{t('Put your own hero in')}</strong>
      </header>
      <p className="om-remix-hint">{t('Tap a hero and it swaps in right away. Upload your own, or have one drawn.')}</p>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        data-testid="remix-hero-file"
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          setUploadFailed(false);
          const askedFor = gameId;
          void heroDataUrl(file).then(hero => {
            reportGameRemixClick('swap_hero', game, 'picture');
            addHeroToLibrary(template.id, hero, 'upload');
            setHero(hero, askedFor);
          }).catch(() => setUploadFailed(true));
        }}
      />
      <div className="om-remix-heroes" role="radiogroup" aria-label={t('Put your own hero in')}>
        {options.map((option, index) => {
          const active = (selection.hero ?? undefined) === option.hero;
          const src = option.hero ? heroPreviewUrl(gameId, option.hero) : skin.hero ? heroPreviewUrl(gameId, skin.hero) : null;
          return (
            <Button
              key={option.key}
              variant="plain"
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={option.label}
              title={option.label}
              className="om-remix-hero"
              data-active={active || undefined}
              data-hero={option.key}
              data-kind={option.kind}
              onClick={() => {
                if (active) return;
                reportGameRemixClick('hero_option', game, option.kind, index + 1);
                setHero(option.hero);
              }}
            >
              {src ? <img src={src} alt="" decoding="async" /> : <RemixIcon name="user-3-line" size={18} />}
            </Button>
          );
        })}
        <Button variant="plain" type="button" className="om-remix-hero" data-action="upload" data-testid="remix-hero-upload" aria-label={t('Upload a picture')} title={t('Upload a picture')} onClick={() => fileRef.current?.click()}>
          <RemixIcon name="upload-2-line" size={18} />
          <small>{t('Upload')}</small>
        </Button>
        {ai && (
          <Popover
            open={aiOpen}
            onOpenChange={next => {
              if (next && !aiOpen) reportGameRemixClick('hero_ai_open', game);
              setAiOpen(next);
            }}
            side="left"
            align="start"
            aria-label={t('Draw with AI')}
            className="om-remix-hero-popover"
            trigger={(
            <Button
              variant="plain"
              type="button"
              className="om-remix-hero"
              data-action="ai"
              data-active={aiOpen || undefined}
              data-testid="remix-hero-ai"
              aria-expanded={aiOpen}
              aria-label={t('Draw with AI')}
              title={t('Draw with AI')}
            >
              <RemixIcon name="sparkling-fill" size={18} />
              <small>{t('Draw with AI')}</small>
            </Button>
            )}
          >
            <div className="om-remix-hero-ai" data-testid="remix-hero-ai-panel">
              <div className="om-remix-hero-ai-head">
                <strong>{t('Draw with AI')}</strong>
                <IconButton variant="plain" className="om-nav-item" aria-label={t('Close')} data-testid="remix-hero-ai-close" onClick={() => setAiOpen(false)} icon={<RemixIcon name="close-line" size={16} />} />
              </div>
              {gate ? (
                <div className="om-remix-hero-gate" data-testid="remix-hero-gate" data-gate={gate}>
                  <p className="om-remix-hint">{t('Your look, numbers and this description are kept. The drawing starts as soon as this is done.')}</p>
                  <blockquote>{prompt.trim()}</blockquote>
                  {/* The Super Agent's own sign-in / upgrade card: same copy, same sign-in and plans flow, same tracking. */}
                  <AccountHandoffCard
                    key={`${gate}:${gateRound}`}
                    card={{ id: `game-remix-hero-${gate}`, kind: gate, entry: GATE_ENTRY[gate] }}
                    handoffKey={`game-remix-hero:${gameId}:${gate}:${gateRound}`}
                    onResume={() => {
                      reportGameRemixResult('hero_ai_sign_in', game);
                      draw(prompt.trim(), false);
                    }}
                    onOpenSettings={() => onOpenAccount?.()}
                  />
                  <Button variant="plain" type="button" className="om-remix-link" data-testid="remix-hero-keep-current" onClick={() => { reportGameRemixClick('hero_ai_keep_current', game); setGate(null); setAiOpen(false); }}>
                    <span>{t('Carry on with the pictures I have')}</span>
                  </Button>
                  {showMockControls && (
                    <Button variant="plain" type="button" className="om-remix-link" data-testid="remix-hero-mock-account" onClick={() => { mockSignedInRef.current = true; draw(prompt.trim(), false); }}>
                      <RemixIcon name="information-line" size={12} /><span>{t('Mock: pretend this step is done')}</span>
                    </Button>
                  )}
                </div>
              ) : drawing === 'busy' ? (
                <div className="om-remix-notice" data-testid="remix-hero-drawing" role="status">
                  <RemixIcon name="loader-4-line" size={14} />
                  <span>{t('Drawing your hero. About {seconds} seconds; keep playing meanwhile.', { seconds: HERO_AI_SECONDS })}</span>
                </div>
              ) : (
                <>
                  <input
                    type="text"
                    value={prompt}
                    maxLength={120}
                    placeholder={t('Describe your hero')}
                    aria-label={t('Describe your hero')}
                    data-testid="remix-hero-prompt"
                    onChange={event => setPrompt(event.target.value)}
                  />
                  <div className="om-remix-chips">
                    {EXAMPLES.map(example => (
                      <Button key={example} variant="plain" type="button" className="om-remix-chip" data-testid="remix-hero-example" onClick={() => setPrompt(t(example))}>
                        {t(example)}
                      </Button>
                    ))}
                  </div>
                  <Button
                    variant="ghost"
                    className="om-button h-auto om-remix-primary"
                    data-primary
                    data-testid="remix-hero-generate"
                    disabled={!prompt.trim() || drawing === 'checking'}
                    onClick={() => {
                      reportGameRemixClick('hero_ai_generate', game);
                      void start(prompt.trim());
                    }}
                  >
                    <RemixIcon name="sparkling-fill" size={15} /><span>{t('Draw my hero')}</span>
                  </Button>
                  <p className="om-remix-hint">{t('About {seconds} seconds each. Needs sign-in and a plan with AI media.', { seconds: HERO_AI_SECONDS })}</p>
                  {drawing === 'failed' && <p className="om-remix-notice" data-tone="error" role="alert">{t('Could not draw this hero. Try again.')}</p>}
                  <p className="om-remix-mock"><RemixIcon name="information-line" size={12} /><span>{t('Prototype (mock): the drawing service is not connected yet, so a sample hero is shown.')}</span></p>
                </>
              )}
            </div>
          </Popover>
        )}
      </div>
      {uploadFailed && <p className="om-remix-notice" data-tone="error" role="alert">{t('Could not read this picture. Try a PNG or JPG.')}</p>}

      {drawing === 'busy' && !aiOpen && (
        <p className="om-remix-notice" data-testid="remix-hero-drawing-inline" role="status">
          <RemixIcon name="loader-4-line" size={14} />
          <span>{t('Drawing your hero. About {seconds} seconds; keep playing meanwhile.', { seconds: HERO_AI_SECONDS })}</span>
        </p>
      )}
      {justDrawn && (
        <p className="om-remix-notice" data-tone="success" data-testid="remix-hero-drawn">
          <RemixIcon name="check-line" size={14} />
          <span>{t('Your new hero is in the game and stays among your heroes.')}</span>
        </p>
      )}
    </section>
  );
}
