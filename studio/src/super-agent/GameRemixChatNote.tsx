// What the conversation says about a remix copy the player handed to the Agent (prototype): how long
// it has been, then what changed and what to do next. The side panel shows none of this.
import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../icons/RemixIcons';
import { useI18n } from '../i18n/I18n';
import { clearAgentEdit, finishAgentEdit, startAgentEdit, useRemixState } from '../motion/game/gameSkins';
import { reportGameRemixClick } from '../motion/game/gameTracking';
import { AGENT_EDIT_MINUTES, clock, remixSuggestions } from './GameRemixPanel';
import './gameRemixPanel.css';

export function GameRemixChatNote({ gameId, busy, failed, wasSent, onSend, onShare, onReplay, showMockControls }: {
  /** Whether the conversation holds this request. A queued request that was removed never ran. */
  wasSent?: (prompt: string) => boolean;
  /** The turn ended without finishing (it failed or was stopped). */
  failed?: boolean;
  /** The game open in the viewer, when it is one. */
  gameId: string | null;
  /** The conversation's Agent turn is running. */
  busy: boolean;
  onSend: (prompt: string) => void | Promise<unknown>;
  onShare?: () => void;
  onReplay?: () => void;
  showMockControls?: boolean;
}) {
  const { t } = useI18n();
  const remix = useRemixState();
  const edit = gameId ? remix.agentEdits[gameId] ?? null : null;
  const running = Boolean(edit && !edit.finishedAt);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  // The Agent turn that the panel or this note started has ended: switch to the result.
  // `sawBusy` is only known while this game stays on screen, so a request the conversation holds also
  // counts as finished once it is no longer brand new (the player may have looked at another game meanwhile).
  const sawBusyRef = useRef(false);
  const [settleTick, setSettleTick] = useState(0);
  useEffect(() => {
    if (!gameId || !running || !edit) { sawBusyRef.current = false; return; }
    if (busy) { sawBusyRef.current = true; return; }
    const sent = wasSent ? wasSent(edit.prompt) : sawBusyRef.current;
    const settled = Date.now() - edit.startedAt > 2500;
    // A turn that failed, was stopped, or never ran changed nothing: give the panel back instead of a result card.
    if (sawBusyRef.current && (failed || !sent)) clearAgentEdit(gameId);
    else if (sent && (sawBusyRef.current || settled)) finishAgentEdit(gameId);
    else if (!settled) {
      const timer = window.setTimeout(() => setSettleTick(v => v + 1), 2600);
      return () => window.clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, failed, gameId, running, settleTick]);

  if (!gameId || !edit) return null;
  const templateId = remix.copies[gameId]?.templateId;

  if (running) {
    return (
      <div className="om-remix-chat-note" data-state="running" data-testid="remix-agent-running" role="status">
        <RemixIcon name="time-line" size={14} />
        <span>{t('Waited {time} · usually about {minutes} minutes · you can keep playing', { time: clock(now - edit.startedAt), minutes: AGENT_EDIT_MINUTES })}</span>
        {showMockControls && (
          <Button variant="plain" type="button" className="om-remix-link" data-testid="remix-mock-finish" onClick={() => finishAgentEdit(gameId, true)}>
            {t('Mock: finish now')}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="om-remix-chat-note om-remix-edit" data-state="done" data-testid="remix-agent-done" role="status">
      <strong><RemixIcon name="sparkling-fill" size={15} />{t('Done. Your new version is ready to play')}</strong>
      <dl>
        <dt>{t('What changed')}</dt>
        <dd>{edit.prompt}</dd>
        <dt>{t('Took')}</dt>
        <dd>{clock((edit.finishedAt ?? now) - edit.startedAt)}{edit.mock ? ` · ${t('mock')}` : ''}</dd>
      </dl>
      <p className="om-remix-mock"><RemixIcon name="information-line" size={12} /><span>{t('The change summary will come from the Agent. This prototype shows your request (mock).')}</span></p>
      <div className="om-remix-row">
        <Button variant="ghost" className="om-button h-auto" data-primary onClick={() => { reportGameRemixClick('play_new_version'); onReplay?.(); }}>
          <RemixIcon name="play-fill" size={14} /><span>{t('Play the new version')}</span>
        </Button>
        <Button variant="ghost" className="om-button h-auto" onClick={() => { reportGameRemixClick('share_copy', null, 'result'); onShare?.(); }}>
          <RemixIcon name="share-forward-line" size={14} /><span>{t('Send to a friend')}</span>
        </Button>
      </div>
      <p className="om-remix-eyebrow">{t('Change it again')}</p>
      <div className="om-remix-suggestions">
        {remixSuggestions(templateId).filter(item => t(item) !== edit.prompt).slice(0, 2).map((item, index) => (
          <Button
            key={item}
            variant="plain"
            type="button"
            className="om-remix-suggestion"
            data-testid="remix-again"
            onClick={() => {
              reportGameRemixClick('remix_again', null, undefined, index + 1);
              startAgentEdit(gameId, { prompt: t(item), kind: 'gameplay' });
              void Promise.resolve(onSend(t(item))).then(sent => { if (sent === false) clearAgentEdit(gameId); }, () => clearAgentEdit(gameId));
            }}
          >
            <span>{t(item)}</span>
            <RemixIcon name="arrow-right-up-line" size={14} />
          </Button>
        ))}
      </div>
    </div>
  );
}
