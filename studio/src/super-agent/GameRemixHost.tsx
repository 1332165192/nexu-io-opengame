// Decides whether a game in the viewer gets the remix panel, and which build plays beside it (prototype).
// A template trial without prebuilt looks, and any game that is not a remix copy, render unchanged.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n/I18n';
import { getMotionSignedIn } from '../motion/trackingContext';
import {
  changedParams, defaultSelection, findSkinTemplate, isOriginalSelection, setMockSignedIn, setPendingMakeMine,
  setSkinSelection, updateGameCopy, useRemixState, useSkinCatalog, type GameSkinSelection,
} from '../motion/game/gameSkins';
import { reportGameRemixClick, reportGameRemixShown } from '../motion/game/gameTracking';
import type { GameCard, GameRemixOptions } from '../../../shared/game-contract';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { GameRemixPanel, GameSkinFrame } from './GameRemixPanel';

export type GameRemixOverrides = Pick<GameRemixOptions, 'skinId' | 'params'>;

export function GameRemixHost({
  artifact, isTrial, previewing, templateGame, orientation, canRemix, reloadKey,
  onMakeMine, onSendPrompt, onShare, onSignIn, children,
}: {
  artifact: SuperAgentArtifact;
  isTrial: boolean;
  /** False while the code or trailer view is on screen. */
  previewing: boolean;
  /** The template card when the game on screen is a built-in template trial. */
  templateGame?: GameCard;
  orientation?: GameCard['orientation'];
  canRemix: boolean;
  reloadKey: number;
  onMakeMine?: (overrides: GameRemixOverrides) => void | Promise<GameCard | null | void>;
  onSendPrompt?: (prompt: string) => void | Promise<unknown>;
  onShare?: () => void;
  onSignIn?: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const catalog = useSkinCatalog();
  const remix = useRemixState();
  const gameId = artifact.projectId || (artifact.id.startsWith('game:') ? artifact.id.slice('game:'.length) : '');
  const copy = !isTrial && gameId ? remix.copies[gameId] : undefined;
  const template = findSkinTemplate(catalog.templates, isTrial ? gameId : copy?.templateId);
  const mode: 'trial' | 'copy' | null = !previewing || !gameId ? null
    : isTrial ? (template && canRemix ? 'trial' : null)
      : copy ? 'copy' : null;

  const selection: GameSkinSelection | null = !template ? null
    : mode === 'copy' ? { skinId: copy!.skinId, params: copy!.params }
      : remix.selections[template.id] ?? defaultSelection(template);
  const [compare, setCompare] = useState<'mine' | 'original'>('mine');
  const [missingParams, setMissingParams] = useState<string[]>([]);
  const [makeState, setMakeState] = useState<'idle' | 'busy' | 'error'>('idle');
  const [resumed, setResumed] = useState(false);
  // PROTOTYPE: `?remixSignedOut=1` on a dev server shows the signed-out path without signing out for real.
  const forcedSignedOut = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('remixSignedOut');
  const signedIn = (!forcedSignedOut && getMotionSignedIn() === true) || remix.mockSignedIn;
  const pendingHere = mode === 'trial' && template ? remix.pendingMakeMine === template.id : false;

  useEffect(() => { setCompare('mine'); setMakeState('idle'); setResumed(false); setMissingParams([]); }, [gameId]);

  const shownRef = useRef<string | null>(null);
  useEffect(() => {
    if (!mode || !templateGame || shownRef.current === `${mode}:${gameId}`) return;
    shownRef.current = `${mode}:${gameId}`;
    reportGameRemixShown(templateGame);
  }, [gameId, mode, templateGame]);

  const runMakeMine = useCallback(async () => {
    if (!template || !selection || !onMakeMine) return;
    setMakeState('busy');
    setPendingMakeMine(null);
    try {
      const params = changedParams(template, selection);
      // CALL POINT: `gameApi.remix(id, { ready: true, skinId, params })` in SuperAgentWorkspace.handleRemixGame.
      const created = await onMakeMine({ skinId: selection.skinId, ...(Object.keys(params).length ? { params } : {}) });
      setMakeState(created === null ? 'error' : 'idle');
    } catch {
      setMakeState('error');
    }
  }, [onMakeMine, selection, template]);

  // Sign-in finished while "make it mine" was waiting: continue with the same look and numbers.
  useEffect(() => {
    if (!pendingHere || makeState === 'busy') return;
    if (signedIn) {
      setResumed(true);
      void runMakeMine();
      return;
    }
    const timer = window.setInterval(() => {
      if (!forcedSignedOut && getMotionSignedIn() === true) {
        window.clearInterval(timer);
        setResumed(true);
        void runMakeMine();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [forcedSignedOut, makeState, pendingHere, runMakeMine, signedIn]);

  if (!mode) return <>{children}</>;

  // Once the copy is handed to the Agent, the conversation carries every prompt and the panel steps aside.
  const agentEdit = mode === 'copy' ? remix.agentEdits[gameId] ?? null : null;
  const handedToAgent = Boolean(agentEdit);
  // MOCK: once a real Agent turn has edited the copy, its own files are the truth, so the stand-in look steps aside.
  const agentChangedCopy = Boolean(agentEdit?.finishedAt && !agentEdit.mock);
  const showOriginal = mode === 'copy' && compare === 'original' && template;
  const skinned = template && selection && (
    showOriginal
    || (mode === 'trial' && !isOriginalSelection(template, selection))
    || (mode === 'copy' && !agentChangedCopy && !isOriginalSelection(template, selection))
  );
  const stageSelection = showOriginal ? defaultSelection(template!) : selection;

  return (
    <div className="om-remix-layout" data-testid="game-remix-layout" data-mode={mode}>
      <div className="om-remix-stage" data-skinned={skinned || undefined} data-orientation={template?.orientation ?? orientation ?? 'landscape'}>
        {skinned && template && stageSelection ? (
          <GameSkinFrame
            template={template}
            selection={stageSelection}
            title={artifact.title}
            reloadKey={reloadKey}
            onMissingParams={showOriginal ? undefined : setMissingParams}
          />
        ) : children}
        {mode === 'copy' && template && !handedToAgent && (
          <span className="om-remix-stage-tag" data-testid="remix-stage-tag">{t(compare === 'original' ? 'Original version' : 'My version')}</span>
        )}
      </div>
      {!handedToAgent && <GameRemixPanel
        mode={mode}
        game={templateGame ?? null}
        title={artifact.title}
        template={template}
        selection={selection}
        missingParams={missingParams}
        onChangeSelection={next => {
          if (!template) return;
          setCompare('mine');
          if (mode === 'copy') updateGameCopy(gameId, next);
          else setSkinSelection(template.id, next);
        }}
        signedIn={signedIn}
        resumedAfterSignIn={resumed && makeState !== 'error'}
        makeMineState={pendingHere && !signedIn ? 'needs-sign-in' : makeState}
        onMakeMine={() => {
          if (!template) return;
          reportGameRemixClick('make_mine', templateGame ?? null, selection?.skinId);
          if (!signedIn) {
            setPendingMakeMine(template.id);
            return;
          }
          void runMakeMine();
        }}
        onSignIn={onSignIn}
        onMockSignIn={() => setMockSignedIn(true)}
        copyId={gameId}
        compare={compare}
        onCompare={setCompare}
        canCompare={Boolean(template)}
        agentEdit={agentEdit}
        onSendPrompt={onSendPrompt}
        onShare={onShare}
        showMockControls={import.meta.env.DEV}
      />}
    </div>
  );
}
