// The remix side panel beside a game: pick a prebuilt look, drag numbers, drop in a hero picture,
// make it mine, then hand the copy to the Agent. See motion/game/gameSkins.ts for what is still MOCK.
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../icons/RemixIcons';
import { useI18n } from '../i18n/I18n';
import {
  changedParams, defaultSelection, formatParamValue, gamePlayFileUrl, heroDataUrl, isOriginalSelection, paramValue,
  startAgentEdit, type GameRemixEvent, type GameSkinSelection, type GameSkinTemplate,
} from '../motion/game/gameSkins';
import { reportGameRemixClick } from '../motion/game/gameTracking';
import type { GameCard } from '../../../shared/game-contract';
import './gameRemixPanel.css';

/** Typical length of one Agent edit turn on a copy: median 403 s over 277 turns (PostHog, 2026-12-01 to 12-02). */
export const AGENT_EDIT_MINUTES = 7;

const SUGGESTIONS: Record<string, string[]> = {
  'gold-miner': [
    'Add a moving mouse that costs time when you catch it',
    'Add a double-hook power-up that fires two hooks at once',
    'After every 3 levels add a night level where only the area near the hook is visible',
  ],
  default: [
    'Add a 60-second countdown and a best-score board',
    'Make every level harder and add a boss level at the end',
    'Add a power-up that appears every 20 seconds',
  ],
};

/** Ready-made gameplay requests for a template, or the general three. */
export const remixSuggestions = (templateId?: string | null) => SUGGESTIONS[templateId ?? ''] ?? SUGGESTIONS.default;

export const clock = (ms: number) => {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

/** Look swatches on a template tile; a click opens the game with that look already on. */
export function GameSkinStrip({ template, onPick }: { template: GameSkinTemplate; onPick: (skinId: string) => void }) {
  const { t } = useI18n();
  if (template.skins.length < 2) return null;
  return (
    <div className="om-remix-strip" role="group" aria-label={t('{count} looks', { count: template.skins.length })}>
      {template.skins.slice(0, 4).map(skin => (
        <Button
          key={skin.id}
          variant="plain"
          type="button"
          className="om-remix-strip-item"
          data-skin={skin.id}
          style={skin.swatch ? { background: skin.swatch } : undefined}
          title={t('Try the {skin} look', { skin: t(skin.name) })}
          aria-label={t('Try the {skin} look', { skin: t(skin.name) })}
          onClick={event => {
            event.stopPropagation();
            onPick(skin.id);
          }}
        />
      ))}
      <span className="om-remix-strip-count">{t('{count} looks', { count: template.skins.length })}</span>
    </div>
  );
}

function Section({ icon, title, hint, children, testId }: { icon: string; title: string; hint?: string; children: ReactNode; testId?: string }) {
  return (
    <section className="om-remix-section" data-testid={testId}>
      <header>
        <RemixIcon name={icon} size={15} />
        <strong>{title}</strong>
      </header>
      {hint && <p className="om-remix-hint">{hint}</p>}
      {children}
    </section>
  );
}

/** The edits that never wait for an Agent: look, hero picture, numbers. */
function LightEdits({ gameId, template, selection, onChange, game }: {
  gameId: string;
  template: GameSkinTemplate;
  selection: GameSkinSelection;
  onChange: (next: GameSkinSelection) => void;
  game: GameCard | null;
}) {
  const { t } = useI18n();
  const fileRef = useRef<HTMLInputElement>(null);
  const [heroError, setHeroError] = useState(false);
  const changedCount = Object.keys(changedParams(template, selection)).length;
  return (
    <>
      {template.skins.length > 1 && (
        <Section icon="palette-line" title={t('Pick a look')} hint={t('Tap one and the game changes right away. No waiting.')} testId="remix-skins">
          <div className="om-remix-skins" role="radiogroup" aria-label={t('Pick a look')}>
            {template.skins.map((skin, index) => (
              <Button
                key={skin.id}
                variant="plain"
                type="button"
                role="radio"
                aria-checked={selection.skinId === skin.id}
                className="om-remix-skin"
                data-active={selection.skinId === skin.id || undefined}
                data-skin={skin.id}
                onClick={() => {
                  if (selection.skinId === skin.id) return;
                  reportGameRemixClick('skin_option', game, skin.id, index + 1);
                  onChange({ ...selection, skinId: skin.id });
                }}
              >
                <span className="om-remix-skin-thumb" style={skin.swatch ? { background: `color-mix(in srgb, ${skin.swatch} 22%, transparent)` } : undefined}>
                  <img src={gamePlayFileUrl(gameId, skin.thumb)} alt="" decoding="async" />
                </span>
                <span className="om-remix-skin-name">{t(skin.name)}</span>
                {index === 0 && <small>{t('Original version')}</small>}
              </Button>
            ))}
          </div>
        </Section>
      )}
      {template.heroAsset && (
        <Section icon="user-3-line" title={t('Put your own hero in')} hint={t('Upload a picture and the hero becomes it right away. No waiting.')} testId="remix-hero">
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
              setHeroError(false);
              void heroDataUrl(file).then(hero => {
                reportGameRemixClick('swap_hero', game, 'picture');
                onChange({ ...selection, hero });
              }).catch(() => setHeroError(true));
            }}
          />
          <div className="om-remix-row">
            <Button variant="ghost" className="om-button h-auto" data-testid="remix-hero-upload" onClick={() => fileRef.current?.click()}>
              {selection.hero ? <img className="om-remix-picture" src={selection.hero} alt="" /> : <RemixIcon name="image-line" size={14} />}
              <span>{selection.hero ? t('Change picture') : t('Upload a picture')}</span>
            </Button>
            {selection.hero && (
              <Button variant="ghost" className="om-button h-auto" data-testid="remix-hero-reset" onClick={() => onChange({ skinId: selection.skinId, params: selection.params })}>
                <RemixIcon name="refresh-line" size={14} /><span>{t('Back to the original hero')}</span>
              </Button>
            )}
          </div>
          {heroError && <p className="om-remix-notice" data-tone="error" role="alert">{t('Could not read this picture. Try a PNG or JPG.')}</p>}
        </Section>
      )}
      {template.params.length > 0 && (
        <Section icon="equalizer-line" title={t('Tune the numbers')} hint={t('Drag while you play. The game follows without restarting.')} testId="remix-params">
          <div className="om-remix-params">
            {template.params.map(param => {
              const value = paramValue(param, selection);
              return (
                <label key={param.id} className="om-remix-param" data-changed={value !== param.default || undefined}>
                  <span className="om-remix-param-head">
                    <span>{t(param.label)}</span>
                    <output>{formatParamValue(param, value)}</output>
                  </span>
                  <input
                    type="range"
                    min={param.min}
                    max={param.max}
                    step={param.step}
                    value={value}
                    data-param={param.id}
                    aria-label={t(param.label)}
                    onChange={event => onChange({ ...selection, params: { ...selection.params, [param.id]: Number(event.target.value) } })}
                    onPointerUp={() => reportGameRemixClick('param_slider', game, param.id)}
                    onKeyUp={() => reportGameRemixClick('param_slider', game, param.id)}
                  />
                </label>
              );
            })}
          </div>
          {changedCount > 0 && (
            <Button
              variant="plain"
              type="button"
              className="om-remix-link"
              data-testid="remix-reset-params"
              onClick={() => {
                reportGameRemixClick('reset_params', game);
                onChange({ ...selection, params: {} });
              }}
            >
              <RemixIcon name="refresh-line" size={13} />
              <span>{t('Back to default numbers')}</span>
            </Button>
          )}
        </Section>
      )}
    </>
  );
}

export function selectionSummary(template: GameSkinTemplate | null, selection: GameSkinSelection | null, t: (key: string, vars?: Record<string, string | number>) => string): string {
  if (!template || !selection) return '';
  const skin = template.skins.find(item => item.id === selection.skinId) ?? template.skins[0];
  const count = Object.keys(changedParams(template, selection)).length;
  return [
    template.skins.length > 1 ? t('{skin} look', { skin: t(skin.name) }) : '',
    selection.hero ? t('your own hero') : '',
    count > 0 ? t('{count} numbers changed', { count }) : '',
  ].filter(Boolean).join(' · ');
}

export type GameRemixPanelProps = {
  mode: 'trial' | 'copy';
  game: GameCard | null;
  /** The game whose bundle the look thumbnails are read from. */
  gameId: string;
  title: string;
  /** Null for templates without prebuilt looks: a copy still gets the Agent actions, a trial gets no panel. */
  template: GameSkinTemplate | null;
  selection: GameSkinSelection | null;
  onChangeSelection: (next: GameSkinSelection) => void;
  /** The level the player just cleared in the game beside the panel. */
  cleared?: GameRemixEvent | null;
  // trial
  resumedAfterSignIn?: boolean;
  makeMineState?: 'idle' | 'busy' | 'error' | 'needs-sign-in';
  onMakeMine?: () => void;
  onSignIn?: () => void;
  onMockSignIn?: () => void;
  // copy
  compare?: 'mine' | 'original';
  onCompare?: (side: 'mine' | 'original') => void;
  canCompare?: boolean;
  onSendPrompt?: (prompt: string) => void | Promise<unknown>;
  onShare?: () => void;
  /** Shows the prototype-only shortcut that stands in for signing in. */
  showMockControls?: boolean;
};

export function GameRemixPanel(props: GameRemixPanelProps) {
  const { t } = useI18n();
  const { mode, game, gameId, template, selection, title, cleared } = props;
  const effective = selection ?? (template ? defaultSelection(template) : null);
  const summary = selectionSummary(template, effective, t);
  const [subject, setSubject] = useState('');
  const suggestions = useMemo(() => remixSuggestions(template?.id ?? game?.remixOf), [game?.remixOf, template?.id]);

  const send = (prompt: string, kind: 'swap' | 'gameplay') => {
    if (!props.onSendPrompt) return;
    startAgentEdit(gameId, { prompt, kind });
    void props.onSendPrompt(prompt);
  };

  const mockNote = (
    <p className="om-remix-mock" data-testid="remix-mock-note">
      <RemixIcon name="information-line" size={12} />
      <span>{t('Prototype (mock): your look, numbers and hero picture are remembered in this browser only until the service stores them on the copy.')}</span>
    </p>
  );
  const clearedCard = cleared ? (
    <div className="om-remix-cleared" data-testid="remix-cleared" role="status">
      <strong><RemixIcon name="sparkling-fill" size={16} />{t('Level {level} cleared!', { level: cleared.level ?? 1 })}</strong>
      <p>{t('You made {score} against a goal of {goal}.', { score: `$${cleared.score ?? 0}`, goal: `$${cleared.goal ?? 0}` })}</p>
      {mode === 'copy' && (
        <Button variant="ghost" className="om-button h-auto" data-primary onClick={() => { reportGameRemixClick('share_copy', game, 'cleared'); props.onShare?.(); }}>
          <RemixIcon name="share-forward-line" size={14} /><span>{t('Send to a friend')}</span>
        </Button>
      )}
    </div>
  ) : null;

  if (mode === 'trial') {
    if (!template || !effective) return null;
    const state = props.makeMineState ?? 'idle';
    const untouched = isOriginalSelection(template, effective);
    return (
      <aside className="om-remix-panel" data-mode="trial" data-testid="game-remix-panel" aria-label={t('Make it yours')}>
        <div className="om-remix-head">
          <strong>{t('Make it yours')}</strong>
          <p>{t('Change the look, the hero or the numbers first, then keep it as your own game.')}</p>
        </div>
        {clearedCard}
        {props.resumedAfterSignIn && (
          <p className="om-remix-notice" data-tone="success" data-testid="remix-resumed">
            <RemixIcon name="check-line" size={14} />
            <span>{t('Signed in. Your pick is still here: {summary}', { summary: summary || t('Original version') })}</span>
          </p>
        )}
        <LightEdits gameId={gameId} template={template} selection={effective} game={game} onChange={props.onChangeSelection} />
        <div className="om-remix-cta">
          {state === 'needs-sign-in' ? (
            <div className="om-remix-gate" data-testid="remix-sign-in-gate" role="group" aria-label={t('Sign in to keep this game')}>
              <strong>{t('Sign in to keep this game')}</strong>
              <p>{t('Your pick is saved: {summary}', { summary: summary || t('Original version') })}</p>
              <Button variant="ghost" className="om-button h-auto om-remix-primary" data-primary onClick={props.onSignIn}>
                <RemixIcon name="login-box-line" size={15} />
                <span>{t('Sign in')}</span>
              </Button>
              {props.showMockControls && (
                <Button variant="plain" type="button" className="om-remix-link" data-testid="remix-mock-sign-in" onClick={props.onMockSignIn}>
                  <RemixIcon name="information-line" size={12} />
                  <span>{t('Mock: pretend I signed in')}</span>
                </Button>
              )}
            </div>
          ) : (
            <>
              <Button
                variant="ghost"
                className="om-button h-auto om-remix-primary"
                data-primary
                data-testid="remix-make-mine"
                data-busy={state === 'busy' || undefined}
                disabled={state === 'busy'}
                onClick={props.onMakeMine}
              >
                <RemixIcon name={state === 'busy' ? 'loader-4-line' : 'sparkling-fill'} size={15} />
                <span>{state === 'busy' ? t('Making your copy…') : untouched ? t('Make my own copy') : t('Make this my game')}</span>
              </Button>
              {state === 'error'
                ? <p className="om-remix-notice" data-tone="error" role="alert">{t('Could not make your copy. Try again.')}</p>
                : <p className="om-remix-hint">{t('Keeps this look and these numbers as your own game. About 3 seconds.')}</p>}
            </>
          )}
        </div>
        {mockNote}
      </aside>
    );
  }

  // ---- copy ----
  const compare = props.compare ?? 'mine';
  return (
    <aside className="om-remix-panel" data-mode="copy" data-testid="game-remix-panel" aria-label={t('This one is yours')}>
      <div className="om-remix-head" data-tone="success">
        <strong><RemixIcon name="checkbox-circle-fill" size={16} />{t('This one is yours')}</strong>
        <p>{[title, summary].filter(Boolean).join(' · ')}</p>
        {props.canCompare && (
          <div className="om-remix-compare" role="radiogroup" aria-label={t('Compare with the original')}>
            {(['original', 'mine'] as const).map(side => (
              <Button
                key={side}
                variant="plain"
                type="button"
                role="radio"
                aria-checked={compare === side}
                data-active={compare === side || undefined}
                data-side={side}
                onClick={() => {
                  if (compare === side) return;
                  reportGameRemixClick('compare_toggle', game, side);
                  props.onCompare?.(side);
                }}
              >
                {t(side === 'mine' ? 'My version' : 'Original version')}
              </Button>
            ))}
          </div>
        )}
      </div>
      {clearedCard}
      {template && effective && (
        <div className="om-remix-group" data-testid="remix-light-edits">
          <p className="om-remix-eyebrow">{t('Keep tweaking, no waiting')}</p>
          <LightEdits gameId={gameId} template={template} selection={effective} game={game} onChange={props.onChangeSelection} />
        </div>
      )}
      <Section
        icon="sparkling-line"
        title={t('Ask the Agent for bigger changes')}
        hint={t('Tap one and it is sent right away. About {minutes} minutes each; the conversation on the left shows the progress.', { minutes: AGENT_EDIT_MINUTES })}
        testId="remix-suggestions"
      >
        <div className="om-remix-suggestions">
          {suggestions.map((item, index) => (
            <Button
              key={item}
              variant="plain"
              type="button"
              className="om-remix-suggestion"
              data-testid="remix-suggestion"
              onClick={() => {
                reportGameRemixClick('agent_suggestion', game, undefined, index + 1);
                send(t(item), 'gameplay');
              }}
            >
              <span>{t(item)}</span>
              <RemixIcon name="arrow-right-up-line" size={14} />
            </Button>
          ))}
        </div>
        <div className="om-remix-swap">
          <input
            type="text"
            value={subject}
            maxLength={80}
            placeholder={t('Or redraw the hero, e.g. my orange cat')}
            aria-label={t('Who should the hero be?')}
            onChange={event => setSubject(event.target.value)}
          />
          <Button
            variant="ghost"
            className="om-button h-auto"
            data-testid="remix-swap-send"
            disabled={!subject.trim()}
            onClick={() => {
              reportGameRemixClick('swap_hero', game, 'text');
              send(t('Replace the main character with {subject}. Keep the art style and the gameplay the same.', { subject: subject.trim() }), 'swap');
            }}
          >
            <RemixIcon name="sparkling-fill" size={14} /><span>{t('Hand to the Agent')}</span>
          </Button>
        </div>
      </Section>
      <Button variant="ghost" className="om-button h-auto om-remix-share" data-testid="remix-share" onClick={() => { reportGameRemixClick('share_copy', game, 'panel'); props.onShare?.(); }}>
        <RemixIcon name="share-forward-line" size={15} /><span>{t('Send to a friend')}</span>
      </Button>
      {template && mockNote}
    </aside>
  );
}
