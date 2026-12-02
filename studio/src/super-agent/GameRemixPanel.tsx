// The remix side panel beside a game (prototype): pick a prebuilt look, drag a few numbers, make it mine,
// then keep tweaking or hand the copy to the Agent. See motion/game/gameSkins.ts for what is still MOCK.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../icons/RemixIcons';
import { useI18n } from '../i18n/I18n';
import {
  applyParamPatches, changedParams, clearAgentEdit, defaultSelection, finishAgentEdit, formatParamValue,
  isOriginalSelection, paramQuery, paramValue, skinAssetUrl, startAgentEdit, withBaseHref,
  type GameAgentEdit, type GameSkinSelection, type GameSkinTemplate,
} from '../motion/game/gameSkins';
import { reportGameRemixClick } from '../motion/game/gameTracking';
import type { GameCard } from '../../../shared/game-contract';
import './gameRemixPanel.css';

/** Typical length of one Agent edit turn on a copy: median 403 s over 277 turns (PostHog, 2026-12-01 to 12-02). */
export const AGENT_EDIT_MINUTES = 7;

const SUGGESTIONS: Record<string, string[]> = {
  'tile-stack': [
    'Add an "undo one move" power-up, 3 uses per round',
    'Add a combo bonus: the more clears in a row, the higher the score',
    'Add a daily challenge level with a 90-second limit',
  ],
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

const clock = (ms: number) => {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

/** Small look thumbnails for a template tile; a click opens the game with that look already on. */
export function GameSkinStrip({ template, activeSkinId, onPick }: {
  template: GameSkinTemplate;
  activeSkinId?: string | null;
  onPick: (skinId: string) => void;
}) {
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
          data-active={activeSkinId === skin.id || undefined}
          title={t('Try the {skin} look', { skin: t(skin.name) })}
          aria-label={t('Try the {skin} look', { skin: t(skin.name) })}
          onClick={event => {
            event.stopPropagation();
            onPick(skin.id);
          }}
        >
          {skinAssetUrl(skin.thumb) ? <img src={skinAssetUrl(skin.thumb)!} alt="" loading="lazy" decoding="async" /> : <RemixIcon name="palette-line" size={14} />}
        </Button>
      ))}
      <span className="om-remix-strip-count">{t('{count} looks', { count: template.skins.length })}</span>
    </div>
  );
}

/** Plays one prebuilt look, with the chosen numbers written into its entry HTML. */
export function GameSkinFrame({ template, selection, title, reloadKey = 0, onMissingParams }: {
  template: GameSkinTemplate;
  selection: GameSkinSelection;
  title: string;
  reloadKey?: number;
  onMissingParams?: (ids: string[]) => void;
}) {
  const { t } = useI18n();
  const skin = template.skins.find(item => item.id === selection.skinId) ?? template.skins[0];
  const entryUrl = skinAssetUrl(skin.entry)!;
  const paramsKey = JSON.stringify(changedParams(template, selection));
  const query = paramQuery(template, selection);
  const [doc, setDoc] = useState<{ key: string; html: string | null; failed?: boolean }>({ key: '', html: null });
  const [retry, setRetry] = useState(0);
  const [frameFailed, setFrameFailed] = useState(false);
  const requestKey = `${entryUrl}|${paramsKey}|${retry}`;
  const needsPatch = template.params.some(param => param.via === 'patch' && paramValue(param, selection) !== param.default);
  const missingRef = useRef(onMissingParams);
  missingRef.current = onMissingParams;

  useEffect(() => {
    setFrameFailed(false);
    let live = true;
    // Always fetched once so a missing skin folder shows a retry state instead of a blank frame.
    fetch(entryUrl, { cache: 'no-store' })
      .then(res => (res.ok ? res.text() : Promise.reject(new Error(String(res.status)))))
      .then(html => {
        if (!live) return;
        if (!needsPatch) {
          missingRef.current?.([]);
          setDoc({ key: requestKey, html: null });
          return;
        }
        const patched = applyParamPatches(html, template, selection);
        missingRef.current?.(patched.missing);
        setDoc({ key: requestKey, html: withBaseHref(patched.html, new URL(entryUrl, location.href).href) });
      })
      .catch(() => { if (live) setDoc({ key: requestKey, html: null, failed: true }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  if (doc.key === requestKey && (doc.failed || frameFailed)) {
    return (
      <div className="om-remix-frame-state" role="alert">
        <RemixIcon name="error-warning-line" size={22} />
        <p>{t('Could not load this look.')}</p>
        <Button variant="ghost" className="om-button h-auto" onClick={() => setRetry(v => v + 1)}>{t('Retry')}</Button>
      </div>
    );
  }
  if (doc.key !== requestKey) {
    return <div className="om-remix-frame-state" aria-busy="true"><RemixIcon name="loader-4-line" size={22} /></div>;
  }
  // PROTOTYPE: local preview builds run same-origin so their relative fetches work; production must serve
  // skinned builds from the isolated game origin like every other playable game.
  return (
    <iframe
      key={`${requestKey}:${reloadKey}`}
      className="om-remix-frame"
      title={title}
      data-testid="game-skin-frame"
      data-skin={skin.id}
      {...(doc.html ? { srcDoc: doc.html } : { src: `${entryUrl}?${query ? `${query}&` : ''}r=${reloadKey}` })}
      sandbox="allow-scripts allow-same-origin allow-pointer-lock"
      allow="fullscreen; gamepad; autoplay"
      onError={() => setFrameFailed(true)}
    />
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

function SkinAndNumbers({ template, selection, missingParams, onChange, game }: {
  template: GameSkinTemplate;
  selection: GameSkinSelection;
  missingParams: string[];
  onChange: (next: GameSkinSelection, what: 'skin' | 'param' | 'reset', id?: string) => void;
  game: GameCard | null;
}) {
  const { t } = useI18n();
  // The number shown while dragging; committed to the game on release so it restarts once, not per pixel.
  const [dragging, setDragging] = useState<Record<string, number>>({});
  const changedCount = Object.keys(changedParams(template, selection)).length;
  const commit = (id: string, value: number) => {
    setDragging(prev => {
      const { [id]: _done, ...rest } = prev;
      return rest;
    });
    if (paramValue(template.params.find(item => item.id === id)!, selection) === value) return;
    reportGameRemixClick('param_slider', game, id);
    onChange({ ...selection, params: { ...selection.params, [id]: value } }, 'param', id);
  };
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
                  onChange({ ...selection, skinId: skin.id }, 'skin', skin.id);
                }}
              >
                <span className="om-remix-skin-thumb">
                  {skinAssetUrl(skin.thumb) ? <img src={skinAssetUrl(skin.thumb)!} alt="" decoding="async" /> : <RemixIcon name="palette-line" size={18} />}
                </span>
                <span className="om-remix-skin-name">{t(skin.name)}</span>
                {index === 0 && <small>{t('Original version')}</small>}
              </Button>
            ))}
          </div>
        </Section>
      )}
      {template.params.length > 0 && (
        <Section icon="equalizer-line" title={t('Tune the numbers')} hint={t('Let go of the slider and the game restarts with the new number.')} testId="remix-params">
          <div className="om-remix-params">
            {template.params.map(param => {
              const value = dragging[param.id] ?? paramValue(param, selection);
              const unavailable = missingParams.includes(param.id);
              return (
                <label key={param.id} className="om-remix-param" data-changed={paramValue(param, selection) !== param.default || undefined}>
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
                    onChange={event => setDragging(prev => ({ ...prev, [param.id]: Number(event.target.value) }))}
                    onPointerUp={event => commit(param.id, Number(event.currentTarget.value))}
                    onKeyUp={event => commit(param.id, Number(event.currentTarget.value))}
                    onBlur={event => { if (dragging[param.id] !== undefined) commit(param.id, Number(event.currentTarget.value)); }}
                  />
                  {unavailable && <small className="om-remix-warn">{t('This number is not available on this look.')}</small>}
                </label>
              );
            })}
          </div>
          {changedCount > 0 && (
            <Button
              variant="plain"
              type="button"
              className="om-remix-link"
              onClick={() => {
                reportGameRemixClick('reset_params', game);
                onChange({ ...selection, params: {} }, 'reset');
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
    count > 0 ? t('{count} numbers changed', { count }) : '',
  ].filter(Boolean).join(' · ');
}

export type GameRemixPanelProps = {
  mode: 'trial' | 'copy';
  game: GameCard | null;
  title: string;
  /** Null for templates without prebuilt looks: a copy still gets the Agent actions, a trial gets no panel. */
  template: GameSkinTemplate | null;
  selection: GameSkinSelection | null;
  missingParams: string[];
  onChangeSelection: (next: GameSkinSelection) => void;
  // trial
  signedIn?: boolean;
  resumedAfterSignIn?: boolean;
  makeMineState?: 'idle' | 'busy' | 'error' | 'needs-sign-in';
  onMakeMine?: () => void;
  onSignIn?: () => void;
  onMockSignIn?: () => void;
  // copy
  copyId?: string;
  compare?: 'mine' | 'original';
  onCompare?: (side: 'mine' | 'original') => void;
  canCompare?: boolean;
  chatRunning?: boolean;
  agentEdit?: GameAgentEdit | null;
  onSendPrompt?: (prompt: string) => void | Promise<unknown>;
  onShare?: () => void;
  onReplay?: () => void;
  /** Shows the prototype-only shortcuts (mock sign-in, mock Agent finish). */
  showMockControls?: boolean;
};

export function GameRemixPanel(props: GameRemixPanelProps) {
  const { t } = useI18n();
  const { mode, game, template, selection, title } = props;
  const effective = selection ?? (template ? defaultSelection(template) : null);
  const summary = selectionSummary(template, effective, t);
  const [subject, setSubject] = useState('');
  const [picture, setPicture] = useState<{ name: string; url: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const edit = props.agentEdit ?? null;
  const editRunning = Boolean(edit && !edit.finishedAt);

  useEffect(() => () => { if (picture) URL.revokeObjectURL(picture.url); }, [picture]);
  useEffect(() => {
    if (!editRunning) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [editRunning]);

  // The Agent turn that this panel started has ended: show the result card.
  const sawRunningRef = useRef(false);
  useEffect(() => {
    if (!props.copyId || !editRunning) { sawRunningRef.current = false; return; }
    if (props.chatRunning) sawRunningRef.current = true;
    else if (sawRunningRef.current) finishAgentEdit(props.copyId);
  }, [editRunning, props.chatRunning, props.copyId]);

  const suggestions = useMemo(() => SUGGESTIONS[template?.id ?? game?.remixOf ?? ''] ?? SUGGESTIONS.default, [game?.remixOf, template?.id]);

  const send = (prompt: string, kind: GameAgentEdit['kind']) => {
    if (!props.copyId || !props.onSendPrompt || editRunning) return;
    startAgentEdit(props.copyId, { prompt, kind });
    void props.onSendPrompt(prompt);
  };

  const mockNote = (
    <p className="om-remix-mock" data-testid="remix-mock-note">
      <RemixIcon name="information-line" size={12} />
      <span>{t('Prototype (mock): looks are prebuilt offline. Your copy shows the chosen look from the preview folder until the service stores it.')}</span>
    </p>
  );

  if (mode === 'trial') {
    if (!template || !effective) return null;
    const state = props.makeMineState ?? 'idle';
    const untouched = isOriginalSelection(template, effective);
    return (
      <aside className="om-remix-panel" data-mode="trial" data-testid="game-remix-panel" aria-label={t('Make it yours')}>
        <div className="om-remix-head">
          <strong>{t('Make it yours')}</strong>
          <p>{t('Change the look or the numbers first, then keep it as your own game.')}</p>
        </div>
        {props.resumedAfterSignIn && (
          <p className="om-remix-notice" data-tone="success" data-testid="remix-resumed">
            <RemixIcon name="check-line" size={14} />
            <span>{t('Signed in. Your pick is still here: {summary}', { summary: summary || t('Original version') })}</span>
          </p>
        )}
        <SkinAndNumbers template={template} selection={effective} missingParams={props.missingParams} game={game} onChange={next => props.onChangeSelection(next)} />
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

      {edit && (
        <div className="om-remix-edit" data-state={editRunning ? 'running' : 'done'} data-testid={editRunning ? 'remix-agent-running' : 'remix-agent-done'} role="status">
          {editRunning ? (
            <>
              <strong><RemixIcon name="loader-4-line" size={15} />{t('The Agent is working on it')}</strong>
              <blockquote>{edit.prompt}</blockquote>
              <p>{t('Waited {time} · usually about {minutes} minutes · you can keep playing', { time: clock(now - edit.startedAt), minutes: AGENT_EDIT_MINUTES })}</p>
              {props.showMockControls && props.copyId && (
                <Button variant="plain" type="button" className="om-remix-link" data-testid="remix-mock-finish" onClick={() => finishAgentEdit(props.copyId!, true)}>
                  <RemixIcon name="information-line" size={12} />
                  <span>{t('Mock: finish now')}</span>
                </Button>
              )}
            </>
          ) : (
            <>
              <strong><RemixIcon name="sparkling-fill" size={15} />{t('Done. Your new version is ready to play')}</strong>
              <dl>
                <dt>{t('What changed')}</dt>
                <dd>{edit.prompt}</dd>
                <dt>{t('Took')}</dt>
                <dd>{clock((edit.finishedAt ?? now) - edit.startedAt)}{edit.mock ? ` · ${t('mock')}` : ''}</dd>
              </dl>
              <p className="om-remix-mock"><RemixIcon name="information-line" size={12} /><span>{t('The change summary will come from the Agent. This prototype shows your request (mock).')}</span></p>
              <div className="om-remix-row">
                <Button variant="ghost" className="om-button h-auto" data-primary onClick={() => { reportGameRemixClick('play_new_version', game); props.onReplay?.(); }}>
                  <RemixIcon name="play-fill" size={14} /><span>{t('Play the new version')}</span>
                </Button>
                <Button variant="ghost" className="om-button h-auto" data-testid="remix-again" onClick={() => { reportGameRemixClick('remix_again', game); if (props.copyId) clearAgentEdit(props.copyId); }}>
                  <RemixIcon name="sparkling-line" size={14} /><span>{t('Change it again')}</span>
                </Button>
                <Button variant="ghost" className="om-button h-auto" onClick={() => { reportGameRemixClick('share_copy', game, 'result'); props.onShare?.(); }}>
                  <RemixIcon name="share-forward-line" size={14} /><span>{t('Send to a friend')}</span>
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {!edit && (
        <>
          {template && effective && (
            <div className="om-remix-group" data-testid="remix-light-edits">
              <p className="om-remix-eyebrow">{t('Keep tweaking, no waiting')}</p>
              <SkinAndNumbers template={template} selection={effective} missingParams={props.missingParams} game={game} onChange={next => props.onChangeSelection(next)} />
            </div>
          )}
          <Section
            icon="user-3-line"
            title={t('Put your own hero in')}
            hint={t('Upload a picture or say who the hero should be. The Agent redraws it in the same style. About {minutes} minutes; keep playing meanwhile.', { minutes: AGENT_EDIT_MINUTES })}
            testId="remix-swap"
          >
            <div className="om-remix-swap">
              <input
                type="text"
                value={subject}
                maxLength={80}
                placeholder={t('e.g. my orange cat')}
                aria-label={t('Who should the hero be?')}
                onChange={event => setSubject(event.target.value)}
              />
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={event => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) setPicture({ name: file.name, url: URL.createObjectURL(file) });
                }}
              />
              <div className="om-remix-row">
                <Button variant="ghost" className="om-button h-auto" onClick={() => fileRef.current?.click()}>
                  {picture ? <img className="om-remix-picture" src={picture.url} alt="" /> : <RemixIcon name="image-line" size={14} />}
                  <span>{picture ? t('Change picture') : t('Upload a picture')}</span>
                </Button>
                <Button
                  variant="ghost"
                  className="om-button h-auto"
                  data-primary
                  data-testid="remix-swap-send"
                  disabled={!subject.trim() && !picture}
                  onClick={() => {
                    reportGameRemixClick('swap_hero', game, picture ? 'picture' : 'text');
                    send(
                      picture && !subject.trim()
                        ? t('Replace the main character with the one in my uploaded picture. Keep the art style and the gameplay the same.')
                        : t('Replace the main character with {subject}. Keep the art style and the gameplay the same.', { subject: subject.trim() }),
                      'swap',
                    );
                  }}
                >
                  <RemixIcon name="sparkling-fill" size={14} /><span>{t('Hand to the Agent')}</span>
                </Button>
              </div>
              {picture && <p className="om-remix-mock"><RemixIcon name="information-line" size={12} /><span>{t('Mock: the picture is not sent to the Agent yet. It needs the upload service.')}</span></p>}
            </div>
          </Section>
          <Section
            icon="sparkling-line"
            title={t('Ask the Agent to change the gameplay')}
            hint={t('Tap one and it is sent right away. About {minutes} minutes each.', { minutes: AGENT_EDIT_MINUTES })}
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
          </Section>
          <Button variant="ghost" className="om-button h-auto om-remix-share" data-testid="remix-share" onClick={() => { reportGameRemixClick('share_copy', game, 'panel'); props.onShare?.(); }}>
            <RemixIcon name="share-forward-line" size={15} /><span>{t('Send to a friend')}</span>
          </Button>
        </>
      )}
      {template && template.skins.length > 1 && mockNote}
    </aside>
  );
}
