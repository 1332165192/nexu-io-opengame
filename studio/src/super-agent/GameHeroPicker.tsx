// The hero row of the remix panel: the look's own hero, two ready-made ones, an upload, and "draw one
// with AI". Ready-made and uploaded heroes swap in at once without an account; drawing asks for sign-in,
// then offers plans once the free tries are used. See drawHeroWithAi for what is still MOCK.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../icons/RemixIcons';
import { useI18n } from '../i18n/I18n';
import {
  addHeroToLibrary, countHeroAiUse, drawHeroWithAi, heroDataUrl, heroPreviewUrl, setPendingHeroAi, useRemixState,
  type GameSkinSelection, type GameSkinTemplate,
} from '../motion/game/gameSkins';
import { reportGameRemixClick, reportGameRemixResult } from '../motion/game/gameTracking';
import { openBalanceGate } from '../motion/monetization/monetizationGateBus';
import { reportEntitlementGateClick, reportEntitlementGateView } from '../motion/pageTracking';
import { newTrackingId } from '../motion/reporting';
import type { GameCard } from '../../../shared/game-contract';

const HOOK = 'game_remix_hero_ai' as const;
/** Shown to the player as the usual wait for one drawing. PROTOTYPE: to be measured once the service is connected. */
export const HERO_AI_SECONDS = 40;
const EXAMPLES = ['A corgi driving a tiny excavator', 'A robot miner with a glowing helmet', 'A panda in a hot-air balloon'];

export function GameHeroPicker({ gameId, template, selection, onChange, game, signedIn, onSignIn, onMockSignIn, showMockControls }: {
  /** The game whose bundle the hero pictures are read from. */
  gameId: string;
  template: GameSkinTemplate;
  selection: GameSkinSelection;
  onChange: (next: GameSkinSelection) => void;
  game: GameCard | null;
  signedIn: boolean;
  onSignIn?: () => void;
  onMockSignIn?: () => void;
  showMockControls?: boolean;
}) {
  const { t } = useI18n();
  const remix = useRemixState();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadFailed, setUploadFailed] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [drawing, setDrawing] = useState<'idle' | 'busy' | 'failed'>('idle');
  const [justDrawn, setJustDrawn] = useState(false);
  const entryIdRef = useRef<string>('');
  if (!entryIdRef.current) entryIdRef.current = newTrackingId();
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
  // PROTOTYPE: `?remixHeroQuota=0` on a dev server shows the used-up state without drawing first.
  const forcedQuota = import.meta.env.DEV && typeof location !== 'undefined' ? new URLSearchParams(location.search).get('remixHeroQuota') : null;
  const triesLeft = ai ? Math.max(0, (forcedQuota !== null && /^\d+$/.test(forcedQuota) ? Number(forcedQuota) : ai.freeTries) - remix.heroAiUsed) : 0;
  const pendingHere = remix.pendingHeroAi?.gameId === gameId;
  const needsSignIn = pendingHere && !signedIn;
  const outOfTries = Boolean(ai) && signedIn && triesLeft === 0 && drawing !== 'busy';

  const draw = useCallback((sentence: string) => {
    setDrawing('busy');
    setJustDrawn(false);
    const startedAt = performance.now();
    const skinId = latest.current.selection.skinId;
    const askedFor = gameId;
    drawHeroWithAi(template, skinId, sentence).then(result => {
      countHeroAiUse();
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

  // Sign-in finished while a drawing was waiting: start it with the sentence that was kept.
  useEffect(() => {
    if (!pendingHere || !signedIn || drawing === 'busy') return;
    const kept = remix.pendingHeroAi!.prompt;
    setPendingHeroAi(null);
    setPrompt(kept);
    setAiOpen(true);
    reportGameRemixResult('hero_ai_sign_in', game);
    if (triesLeft > 0) draw(kept);
  }, [draw, drawing, game, pendingHere, remix.pendingHeroAi, signedIn, triesLeft]);

  // The sign-in card and the plans card each count as one gate view.
  const gateShownRef = useRef<string | null>(null);
  const gate = needsSignIn ? 'sign-in' : aiOpen && outOfTries ? 'plans' : null;
  useEffect(() => {
    if (!gate || gateShownRef.current === gate) return;
    gateShownRef.current = gate;
    reportEntitlementGateView('creative_studio', HOOK, { studio_id: 'game', modality: 'image', entry_id: entryIdRef.current });
  }, [gate]);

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
            onClick={() => {
              if (!aiOpen) reportGameRemixClick('hero_ai_open', game);
              setAiOpen(open => !open);
              setJustDrawn(false);
            }}
          >
            <RemixIcon name="sparkling-fill" size={18} />
            <small>{t('Draw with AI')}</small>
          </Button>
        )}
      </div>
      {uploadFailed && <p className="om-remix-notice" data-tone="error" role="alert">{t('Could not read this picture. Try a PNG or JPG.')}</p>}

      {ai && aiOpen && (
        <div className="om-remix-hero-ai" data-testid="remix-hero-ai-panel">
          {needsSignIn ? (
            <div className="om-remix-gate" data-testid="remix-hero-sign-in" role="group" aria-label={t('Sign in to draw your hero')}>
              <strong>{t('Sign in to draw your hero')}</strong>
              <p>{t('Your look, numbers and this description are kept. The drawing starts as soon as you are signed in.')}</p>
              <blockquote>{remix.pendingHeroAi?.prompt}</blockquote>
              <Button
                variant="ghost"
                className="om-button h-auto om-remix-primary"
                data-primary
                onClick={() => {
                  reportEntitlementGateClick('creative_studio', 'start_sign_in', HOOK, { studio_id: 'game', modality: 'image', entry_id: entryIdRef.current });
                  onSignIn?.();
                }}
              >
                <RemixIcon name="login-box-line" size={15} /><span>{t('Sign in')}</span>
              </Button>
              {showMockControls && (
                <Button variant="plain" type="button" className="om-remix-link" data-testid="remix-hero-mock-sign-in" onClick={onMockSignIn}>
                  <RemixIcon name="information-line" size={12} /><span>{t('Mock: pretend I signed in')}</span>
                </Button>
              )}
            </div>
          ) : drawing === 'busy' ? (
            <div className="om-remix-notice" data-testid="remix-hero-drawing" role="status">
              <RemixIcon name="loader-4-line" size={14} />
              <span>{t('Drawing your hero. About {seconds} seconds; keep playing meanwhile.', { seconds: HERO_AI_SECONDS })}</span>
            </div>
          ) : outOfTries && !justDrawn ? (
            <div className="om-remix-gate" data-testid="remix-hero-plans" role="group" aria-label={t('You have used your free drawings')}>
              <strong>{t('You have used your free drawings')}</strong>
              <p>{t('A plan lets you keep drawing heroes. You can also carry on with the pictures you already have.')}</p>
              <Button
                variant="ghost"
                className="om-button h-auto om-remix-primary"
                data-primary
                data-testid="remix-hero-see-plans"
                onClick={() => {
                  reportEntitlementGateClick('creative_studio', 'open_pricing', HOOK, { studio_id: 'game', modality: 'image', entry_id: entryIdRef.current });
                  // The existing plans dialog, with this touchpoint's attribution.
                  openBalanceGate({ modality: 'image', reason: 'quota_exceeded', hookId: HOOK, entryId: entryIdRef.current });
                }}
              >
                <RemixIcon name="sparkling-fill" size={15} /><span>{t('See plans')}</span>
              </Button>
              <Button variant="plain" type="button" className="om-remix-link" data-testid="remix-hero-keep-current" onClick={() => { reportGameRemixClick('hero_ai_keep_current', game); setAiOpen(false); }}>
                <span>{t('Carry on with the pictures I have')}</span>
              </Button>
            </div>
          ) : (
            <>
              {justDrawn && (
                <p className="om-remix-notice" data-tone="success" data-testid="remix-hero-drawn">
                  <RemixIcon name="check-line" size={14} />
                  <span>{t('Your new hero is in the game and stays among your heroes.')}</span>
                </p>
              )}
              {!(justDrawn && triesLeft === 0) && (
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
                    disabled={!prompt.trim()}
                    onClick={() => {
                      const sentence = prompt.trim();
                      reportGameRemixClick('hero_ai_generate', game);
                      if (!signedIn) {
                        setPendingHeroAi({ gameId, prompt: sentence });
                        return;
                      }
                      draw(sentence);
                    }}
                  >
                    <RemixIcon name="sparkling-fill" size={15} /><span>{t('Draw my hero')}</span>
                  </Button>
                  <p className="om-remix-hint">{signedIn
                    ? t('{count} free drawings left · about {seconds} seconds each', { count: triesLeft, seconds: HERO_AI_SECONDS })
                    : t('Needs sign-in · about {seconds} seconds each', { seconds: HERO_AI_SECONDS })}</p>
                </>
              )}
              {drawing === 'failed' && <p className="om-remix-notice" data-tone="error" role="alert">{t('Could not draw this hero. Try again.')}</p>}
              <p className="om-remix-mock"><RemixIcon name="information-line" size={12} /><span>{t('Prototype (mock): the drawing service is not connected yet. A sample hero is shown, and free drawings are counted in this browser.')}</span></p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
