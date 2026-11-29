/**
 * One shared publish state per game. All 8 platforms (including WeChat Mini Game) run completely
 * inside the right-hand publish panel without polluting the conversation stream.
 * State lives in memory for the session; persisting it is a backend task.
 *
 * Only real work is reported as done: the OpenDesign link (webPublishClient), browser-built
 * packages, and WeChat local-service actions (gateway/wechat-minigame.ts).
 */
import { useSyncExternalStore } from 'react';
import { buildPlatformPackage, buildPlayablePackage, formatBytes, gameSlug, type GamePackageResult, type GamePackageTarget } from './gamePackage';
import { describeLinkError, publishGameLink, type GamePublishLinkTarget } from './gamePublishAdapter';
import type { GamePublishDevToolId } from './devTools';
import { gamePublishPlatform, storeLinkProblem, type GamePublishPlatform, type GamePublishPlatformId, type GamePublishStep } from './platforms';
import { queueSuperAgentHandoff } from '../../motion/superAgentHandoff';
import { startBackgroundSuperAgentTask } from '../backgroundSuperAgentTask';
import { deleteSuperAgentChat, getSuperAgentChat, SILENT_PUBLISH_CHAT_PREFIX, stopSuperAgentChat } from '../superAgentClient';
import { wechatClient, type WechatConfirmStepKey, type WechatPublishStatus } from './wechatClient';
import { readLocale, translate } from '../../i18n/I18n';
import wechatPortGuide from '../../../../skills/openmotion-game/references/wechat-minigame-port.md?raw';

export type GamePublishView = 'list' | 'step' | 'result';

export interface GamePublishStatus {
  tone: 'idle' | 'running' | 'done' | 'error';
  /** English source key; `vars` values are substituted as-is. */
  key: string;
  vars?: Record<string, string | number>;
}

export interface GamePublishPackageState {
  state: 'building' | 'adapting' | 'ready' | 'failed';
  target: GamePackageTarget;
  result?: GamePackageResult;
  error?: string;
  /** True once silent background Agent adaptation has run for this build attempt. */
  autoFixAttempted?: boolean;
}

/** WeChat Mini Game state, driven directly inside the right-hand publish panel. */
export interface WechatPortFailure {
  /** 'project' = content/compatibility hard blocker after auto-repair; 'transient' = timeout/env/network error worth retrying. */
  kind: 'project' | 'transient';
  /** English i18n key explaining the specific porting failure reason. */
  reasonKey: string;
  reasonVars?: Record<string, string | number>;
  /** Concrete next-step guidance key. */
  fixKey?: string;
  fixVars?: Record<string, string | number>;
}

export interface GamePublishWechatState {
  /** What the local service last reported. */
  status?: WechatPublishStatus;
  /** Saved AppIDs already present on this machine (~/.config/opendesign-wechat/). */
  savedAppIds?: string[];
  /** Could not read the progress (OpenDesign not running on this computer, …). */
  error?: string;
  keySaving?: boolean;
  keyError?: string;
  /** Active WeChat operation currently running inside the panel. */
  busyAction?: 'appid' | 'ip' | 'port' | 'preview' | 'upload' | 'confirm';
  /** Action-level error message (English source key or raw WeChat message). */
  actionError?: string;
  /** Specific porting failure diagnosis shown on Step 2 when porting fails or times out. */
  portFailure?: WechatPortFailure;
  /** Optional live sub-status shown while porting / auto-repairing in the background. */
  portStatusKey?: string;
  portStatusVars?: Record<string, string | number>;
  /** Explicit step index chosen via the 3-step WeChat top stepper (0: 配置, 1: 转包, 2: 预览与上传). */
  selectedStep?: number;
}

export interface GamePublishSession {
  artifactId: string;
  chatId: string | null;
  gameId: string;
  gameTitle: string;
  orientation?: 'portrait' | 'landscape';
  /** Share target for the OpenDesign link; missing when the game cannot be shared. */
  link?: GamePublishLinkTarget;
  open: boolean;
  view: GamePublishView;
  platformId?: GamePublishPlatformId;
  stepIndex: number;
  /** Furthest step index unlocked on the current platform (preserves progress when peeking at earlier steps). */
  maxStepIndex: number;
  picked?: string;
  inputs: Record<string, string>;
  /** Why the current step cannot continue yet (English source key). */
  stepProblem?: string;
  status: GamePublishStatus;
  linkUrl?: string;
  linkPublishing: boolean;
  /** OpenDesign is selected by default: picking a platform also publishes the OpenDesign play link. */
  linkToo: boolean;
  /** True when a platform was picked while account state was still loading, so link publish waits until resolved. */
  linkDeferred?: boolean;
  linkError?: { message: string; authRequired: boolean };
  published: GamePublishPlatformId[];
  /** Developer tool the user must confirm before the platform steps. */
  toolCheck?: { toolId: GamePublishDevToolId; state: 'checking' | 'missing' | 'ok'; path?: string };
  package?: GamePublishPackageState;
  wechat?: GamePublishWechatState;
}

export type GamePublishWorkKind = 'link' | 'package' | 'wechat-key';

export type GamePublishThreadEntry =
  | { id: string; artifactId: string; anchorTurnIndex?: number; kind: 'user'; key: string; name?: string }
  | { id: string; artifactId: string; anchorTurnIndex?: number; kind: 'agent'; work: GamePublishWorkKind; title: string; name?: string; lines: Array<{ text: string; vars?: Record<string, string | number>; done: boolean }>; failed?: boolean; packageResult?: GamePackageResult }
  | { id: string; artifactId: string; anchorTurnIndex?: number; kind: 'link'; state: 'publishing' | 'ready'; url?: string }
  | { id: string; artifactId: string; anchorTurnIndex?: number; kind: 'result'; title: string; detail: string; vars?: Record<string, string>; action?: string; href?: string; link?: boolean }
  | { id: string; artifactId: string; anchorTurnIndex?: number; kind: 'link-failed'; message: string; authRequired: boolean }
  ;

const sessions = new Map<string, GamePublishSession>();
const threads = new Map<string, GamePublishThreadEntry[]>();
const chatTurnCounts = new Map<string, number>();
const listeners = new Set<() => void>();
/** Monotonically bumped whenever a platform run starts or cancels, so stale async work can never touch a newer run. */
const platformRuns = new Map<string, number>();
let runSeq = 0;
function bumpPlatformRun(artifactId: string): number {
  const next = ++runSeq;
  platformRuns.set(artifactId, next);
  return next;
}
let entrySeq = 0;

function emit() { for (const listener of listeners) listener(); }
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }

function currentAnchorTurnIndex(session: GamePublishSession, offset: 'current' | 'next' = 'current'): number | undefined {
  if (!session.chatId) return undefined;
  const count = chatTurnCounts.get(session.chatId);
  if (count === undefined) return undefined;
  if (offset === 'next') return count;
  return count > 0 ? count - 1 : undefined;
}

function update(artifactId: string, patch: Partial<GamePublishSession>) {
  const current = sessions.get(artifactId);
  if (!current) return;
  sessions.set(artifactId, { ...current, ...patch });
  emit();
}

function threadKey(session: GamePublishSession) { return session.chatId ?? `artifact:${session.artifactId}`; }

type NewThreadEntry = GamePublishThreadEntry extends infer E ? E extends GamePublishThreadEntry ? Omit<E, 'id' | 'artifactId'> : never : never;

function pushEntry(session: GamePublishSession, entry: NewThreadEntry): string {
  const key = threadKey(session);
  const id = `publish-${++entrySeq}`;
  threads.set(key, [...(threads.get(key) ?? []), { ...entry, id, artifactId: session.artifactId } as GamePublishThreadEntry]);
  emit();
  return id;
}

function patchEntries(session: GamePublishSession, patch: (entry: GamePublishThreadEntry) => GamePublishThreadEntry) {
  const key = threadKey(session);
  threads.set(key, (threads.get(key) ?? []).map(entry => (entry.artifactId === session.artifactId ? patch(entry) : entry)));
  emit();
}

function removeEntries(session: GamePublishSession, predicate: (entry: GamePublishThreadEntry) => boolean) {
  const key = threadKey(session);
  const current = threads.get(key);
  if (!current?.length) return;
  const next = current.filter(entry => !(entry.artifactId === session.artifactId && predicate(entry)));
  if (next.length !== current.length) {
    threads.set(key, next);
    emit();
  }
}

function isLinkFailureEntry(entry: GamePublishThreadEntry) {
  return entry.kind === 'link-failed' || (entry.kind === 'agent' && entry.work === 'link' && Boolean(entry.failed));
}

function isLinkEntry(entry: GamePublishThreadEntry) {
  return entry.kind === 'link' || isLinkFailureEntry(entry);
}

function isPackageWorkEntry(entry: GamePublishThreadEntry) {
  return entry.kind === 'agent' && entry.work === 'package';
}

/** All 8 platforms now stay self-contained inside the right-hand publish panel without polluting the chat stream. */
function usesConversationThread(_session: GamePublishSession | undefined): boolean {
  return false;
}

/** A conversation block for real work; lines are added as each part actually finishes. */
function startWork(artifactId: string, work: GamePublishWorkKind, title: string, name?: string, anchorTurnIndex?: number) {
  const session = sessions.get(artifactId)!;
  const resolvedAnchor = anchorTurnIndex ?? currentAnchorTurnIndex(session, 'current');
  const id = pushEntry(session, { kind: 'agent', work, title, name, lines: [], ...(resolvedAnchor !== undefined ? { anchorTurnIndex: resolvedAnchor } : {}) });
  const edit = (change: (entry: Extract<GamePublishThreadEntry, { kind: 'agent' }>) => Extract<GamePublishThreadEntry, { kind: 'agent' }>) => {
    patchEntries(session, entry => (entry.id === id && entry.kind === 'agent' ? change(entry) : entry));
  };
  return {
    line(text: string, vars?: Record<string, string | number>) { edit(entry => ({ ...entry, lines: [...entry.lines, { text, vars, done: true }] })); },
    fail(text: string, vars?: Record<string, string | number>) { edit(entry => ({ ...entry, failed: true, lines: [...entry.lines, { text, vars, done: false }] })); },
    attachPackage(result: GamePackageResult) { edit(entry => ({ ...entry, packageResult: result })); },
  };
}

function stepInProgress(session: GamePublishSession): boolean {
  const platform = gamePublishPlatform(session.platformId);
  return Boolean(platform && session.stepIndex < platform.steps.length);
}

function toolReady(session: GamePublishSession) { return !session.toolCheck || session.toolCheck.state === 'ok'; }

/** Whether the current step's main button is disabled (shared by the conversation card and the panel). */
export function stepBlocked(session: GamePublishSession, step: GamePublishStep): boolean {
  const pkgFailed = step.kind === 'package' && (
    session.package?.state !== 'ready'
    || Boolean(session.package.result?.checks.some(check => check.tone === 'fail'))
  );
  return session.toolCheck?.state === 'missing'
    || pkgFailed
    || (step.kind === 'link' && !session.linkUrl);
}

/** Controls under an Agent message only act on the platform and step they were shown for. */
export interface GamePublishStepRef { platformId: GamePublishPlatformId; stepIndex: number }
function matchesStep(session: GamePublishSession, ref: GamePublishStepRef) {
  return session.platformId === ref.platformId && session.stepIndex === ref.stepIndex && stepInProgress(session) && toolReady(session);
}

const WAITING: GamePublishStatus = { tone: 'idle', key: 'Waiting for you' };

function patchWechat(artifactId: string, patch: Partial<GamePublishWechatState>) {
  const session = sessions.get(artifactId);
  if (!session?.wechat) return;
  update(artifactId, { wechat: { ...session.wechat, ...patch } });
}

/** Active background adaptation tasks per artifact so switching platforms cancels and cleans them up cleanly. */
const autoFixCleanups = new Map<string, () => void>();
const AUTO_FIX_POLL_MS = 2000;
const AUTO_FIX_MAX_POLLS = 90;

function cancelAutoFix(artifactId: string) {
  const stop = autoFixCleanups.get(artifactId);
  if (!stop) return;
  autoFixCleanups.delete(artifactId);
  stop();
}

/** Progress polling per artifact while the WeChat panel is open. */
const wechatPolls = new Map<string, ReturnType<typeof setInterval>>();
function stopWechatPoll(artifactId: string) {
  const timer = wechatPolls.get(artifactId);
  if (timer) clearInterval(timer);
  wechatPolls.delete(artifactId);
}
const WECHAT_POLL_MS = 2500;

/** Builds a concrete, user-facing diagnosis when WeChat Mini Game porting fails or times out. */
export function diagnoseWechatPortFailure(
  status: WechatPublishStatus | undefined,
  opts: { timedOut?: boolean; waiting?: boolean; errorMessage?: string } = {},
): WechatPortFailure {
  if (opts.timedOut) {
    return {
      kind: 'transient',
      reasonKey: 'Porting timed out after 5 minutes.',
      fixKey: 'Try again to continue from the files already generated in wechat-minigame/.',
    };
  }
  if (opts.waiting) {
    return {
      kind: 'transient',
      reasonKey: 'Porting paused because the Agent requested manual approval.',
      fixKey: 'Check Agent permissions in Settings or try again.',
    };
  }
  if (opts.errorMessage) {
    return {
      kind: 'transient',
      reasonKey: 'Porting stopped: {message}',
      reasonVars: { message: opts.errorMessage },
      fixKey: 'Check your local Agent connection or quota, then try again.',
    };
  }
  const project = status?.project;
  if (!project || !project.exists) {
    return {
      kind: 'project',
      reasonKey: 'The Agent finished without creating the wechat-minigame/ folder.',
      fixKey: 'Automatic retries did not create the project folder. Ask the Agent in chat to inspect the source game files.',
    };
  }
  if (!project.hasGameJs || !project.hasGameJson) {
    const missing = [!project.hasGameJs && 'game.js', !project.hasGameJson && 'game.json'].filter(Boolean).join(', ');
    return {
      kind: 'project',
      reasonKey: 'Missing required Mini Game entry file(s): {files}.',
      reasonVars: { files: missing },
      fixKey: 'Automatic repair could not generate the complete entry files. Ask the Agent in chat to inspect and fix it.',
    };
  }
  if (project.totalBytes > project.mainPackageLimitBytes) {
    return {
      kind: 'project',
      reasonKey: 'Main package size is {size}, exceeding WeChat’s {limit} limit.',
      reasonVars: {
        size: formatBytes(project.totalBytes),
        limit: formatBytes(project.mainPackageLimitBytes),
      },
      fixKey: 'Still over the limit after automatic compression. Ask the Agent in chat to help trim large images, audio, or 3D models.',
    };
  }
  return {
    kind: 'project',
    reasonKey: 'The Mini Game smoke test did not pass yet.',
    fixKey: 'Still failing after automatic repair. The game may rely on browser APIs unsupported in WeChat Mini Games; ask the Agent in chat to adjust it.',
  };
}

/** Calm live status copy while an automatic background self-repair round is running. */
function wechatAutoRepairStatus(status: WechatPublishStatus | undefined): { key: string; vars?: Record<string, string | number> } {
  const project = status?.project;
  if (!project || !project.exists) {
    return { key: 'Mini Game folder not ready yet — automatically retrying generation…' };
  }
  if (!project.hasGameJs || !project.hasGameJson) {
    const missing = [!project.hasGameJs && 'game.js', !project.hasGameJson && 'game.json'].filter(Boolean).join(', ');
    return { key: 'Missing {files} — automatically completing the Mini Game project…', vars: { files: missing } };
  }
  if (project.totalBytes > project.mainPackageLimitBytes) {
    return {
      key: 'Main package is {size} (limit {limit}) — automatically compressing and trimming assets…',
      vars: { size: formatBytes(project.totalBytes), limit: formatBytes(project.mainPackageLimitBytes) },
    };
  }
  return { key: 'Smoke test did not pass yet — automatically fixing compatibility issues and re-testing…' };
}

/** Non-destructive fidelity rule shared by silent background adaptation and WeChat porting. */
const NON_DESTRUCTIVE_ASSET_RULE = [
  'STRICT FIDELITY RULE (NO DESTRUCTIVE CUTS):',
  '- Allowed optimizations: lossless or gentle compression, moderate texture/image downscaling, audio bitrate reduction, deduplicating libraries, and removing genuinely unreferenced dead files.',
  '- STRICTLY FORBIDDEN: deleting core sprites, character/scene artwork, 3D models, levels, or key audio actively used by the game, or replacing existing artwork with crude colored shapes/placeholders just to satisfy a package size limit.',
  '- If fitting under the size limit is impossible without cutting or visibly degrading core art or gameplay, DO NOT make destructive cuts or fake a passing report; stop and leave the real size/state intact so the publish panel can let the user decide trade-offs in chat.',
].join('\n');

/** Hidden instructions for silent background WeChat Mini Game porting (never touches the user's conversation). */
function wechatPortInstructions(session: GamePublishSession) {
  const project = session.wechat?.status?.project;
  const retryGuidance: string[] = [];
  if (project?.exists && !project.portReady) {
    if (project.totalBytes > project.mainPackageLimitBytes) {
      retryGuidance.push(
        `Previous attempt exceeded WeChat's ${formatBytes(project.mainPackageLimitBytes)} main package limit (currently ${formatBytes(project.totalBytes)}). Try non-destructive compression/downscaling, lower audio bitrate, and removing genuinely unused files so total size stays under ${formatBytes(project.mainPackageLimitBytes)} — never delete core gameplay art/models/audio to force a pass.`,
      );
    } else if (!project.hasGameJs || !project.hasGameJson) {
      retryGuidance.push(
        'Previous attempt left wechat-minigame/ incomplete (missing game.js or game.json). Finish generating all required files.',
      );
    } else {
      retryGuidance.push(
        'Previous files exist in wechat-minigame/ but the smoke test did not pass yet. Inspect the existing files, fix any errors, run node wechat-minigame/mock-wx-test.js until it passes, and write port-report.json.',
      );
    }
  }
  return [
    wechatPortGuide,
    '',
    `Port game "${session.gameTitle}" (game ID: ${session.gameId}) into a WeChat Mini Game project under wechat-minigame/ using openmotion_game_* tools.`,
    'Follow the "Port a web game to a WeChat Mini Game" section strictly: write wechat-minigame/game.js, wechat-minigame/game.json, wechat-minigame/project.config.json, and wechat-minigame/mock-wx-test.js, run the smoke test until it passes, write wechat-minigame/port-report.json with {"smokeTest":"passed",...}, and keep the web game status ready.',
    NON_DESTRUCTIVE_ASSET_RULE,
    ...retryGuidance,
    'Do not ask the user questions or call preview/upload; the right-hand publish panel handles credentials, preview, and upload directly.',
  ].join('\n');
}

/** Tells the Agent about the OpenDesign link when the user kept OpenDesign selected; the page publishes it. */
export function linkNote(session: GamePublishSession) {
  if (!session.linkToo && !session.linkUrl) return '';
  // Only claim "published" once the link is live; while it is still publishing (or failed) say what the page shows.
  const line = session.linkUrl
    ? '"OpenDesign 试玩链接已发布，可以在下面点打开或复制" (English: "The OpenDesign play link is published; open or copy it below")'
    : '"OpenDesign 试玩链接正在发布，好了会在下面显示打开和复制" (English: "The OpenDesign play link is being published; Open and Copy link appear below when it is ready")';
  return `\n\nThe user kept OpenDesign selected. In your first message say only, in the user's language: ${line}. Never write the link or any URL to it, never say who published it or that you will not change it, and do not publish it yourself.`;
}

function say(key: string, vars?: Record<string, string | number>) {
  return translate(readLocale(), key, vars);
}

/** Makes step `index` current, builds its package if it has one and no clean build is cached. */
function enterStep(artifactId: string, platform: GamePublishPlatform, index: number) {
  const current = sessions.get(artifactId);
  const step = platform.steps[index];
  const hasCleanPackage = Boolean(
    step.kind === 'package'
    && step.packageTarget
    && current?.package?.state === 'ready'
    && current.package.target === step.packageTarget
    && !current.package.result?.checks.some(c => c.tone === 'fail'),
  );
  update(artifactId, {
    stepIndex: index,
    maxStepIndex: Math.max(current?.maxStepIndex ?? 0, index),
    view: 'step',
    stepProblem: undefined,
    status: WAITING,
  });
  if (step.kind === 'package' && step.packageTarget && !hasCleanPackage) void gamePublishActions.buildPackage(artifactId);
}

export interface GamePublishOpenInput { artifactId: string; chatId: string | null; gameId: string; gameTitle: string; orientation?: 'portrait' | 'landscape'; link?: GamePublishLinkTarget }

export interface GamePublishChooseOptions { signedIn?: boolean; deferLink?: boolean }

export const gamePublishActions = {
  open(input: GamePublishOpenInput) {
    const existing = sessions.get(input.artifactId);
    if (existing) {
      // A checkpoint result (steps still to go) stays; a final result goes back to the list.
      const view: GamePublishView = existing.view === 'result' && !stepInProgress(existing) ? 'list' : existing.view === 'list' && stepInProgress(existing) ? 'step' : existing.view;
      update(input.artifactId, { open: true, view: existing.platformId === 'wechat' && view !== 'list' ? 'step' : view, chatId: input.chatId, link: input.link ?? existing.link });
      if (existing.platformId === 'wechat' && existing.wechat) gamePublishActions.watchWechat(input.artifactId);
      return;
    }
    sessions.set(input.artifactId, {
      ...input,
      open: true,
      view: 'list',
      stepIndex: 0,
      maxStepIndex: 0,
      inputs: {},
      status: WAITING,
      linkPublishing: false,
      linkToo: true,
      published: [],
    });
    emit();
  },
  close(artifactId: string) { update(artifactId, { open: false }); },
  /** Show the panel again for a game that already has publish state (e.g. from a conversation card). */
  reopen(artifactId: string) {
    const session = sessions.get(artifactId);
    if (session) gamePublishActions.open({ ...session, artifactId });
  },
  toggle(input: GamePublishOpenInput) {
    if (sessions.get(input.artifactId)?.open) gamePublishActions.close(input.artifactId);
    else gamePublishActions.open(input);
  },
  syncChatTurnCount(chatId: string | null | undefined, turnCount: number) {
    if (!chatId) return;
    chatTurnCounts.set(chatId, turnCount);
  },
  showList(artifactId: string) { update(artifactId, { view: 'list' }); },
  /** The OpenDesign choice at the top of the platform list (selected by default). */
  setLinkToo(artifactId: string, on: boolean) { update(artifactId, { linkToo: on, linkDeferred: false }); },
  /** Resolves a deferred OpenDesign link decision once the account summary resolves or fails. */
  resolveDeferredLink(artifactId: string, signedIn: boolean) {
    const session = sessions.get(artifactId);
    if (!session?.linkDeferred) return;
    if (signedIn) {
      update(artifactId, { linkDeferred: false });
      const latest = sessions.get(artifactId)!;
      if (latest.linkToo && !latest.linkUrl && !latest.linkPublishing && !latest.linkError) {
        void gamePublishActions.publishLink(artifactId);
      }
      return;
    }
    update(artifactId, {
      linkDeferred: false,
      ...(session.platformId && session.platformId !== 'telegram' ? { linkToo: false, linkError: undefined } : {}),
    });
  },
  /** Clears an OpenDesign link failure and continues with the chosen platform only. */
  dismissLinkError(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session) return;
    removeEntries(session, isLinkFailureEntry);
    update(artifactId, { linkToo: false, linkDeferred: false, linkError: undefined });
  },
  /** Publishes the game on OpenDesign Cloud, the same way the toolbar Share button does. */
  async publishLink(artifactId: string, _options?: { anchorTurnIndex?: number }): Promise<void> {
    const session = sessions.get(artifactId);
    if (!session || session.linkPublishing) return;
    removeEntries(session, isLinkEntry);
    if (!session.link) {
      const linkError = { message: 'This game cannot get a share link yet', authRequired: false };
      update(artifactId, { linkError, linkDeferred: false });
      return;
    }
    update(artifactId, { linkPublishing: true, linkDeferred: false, linkError: undefined });
    try {
      const { url } = await publishGameLink(session.link);
      update(artifactId, { linkUrl: url, linkPublishing: false });
    } catch (error) {
      const linkError = describeLinkError(error);
      update(artifactId, { linkPublishing: false, linkError });
    }
  },
  choose(artifactId: string, platformId: GamePublishPlatformId, options?: GamePublishChooseOptions) {
    const session = sessions.get(artifactId);
    const platform = gamePublishPlatform(platformId);
    if (!session || !platform) return;
    cancelAutoFix(artifactId);
    bumpPlatformRun(artifactId);
    const guestOnNonLinkPlatform = options?.signedIn === false && platformId !== 'telegram';
    const guestOnTelegram = options?.signedIn === false && platformId === 'telegram';
    // Clear stale link errors and previous package build logs so re-picking a platform never stacks duplicate cards.
    removeEntries(session, entry => isLinkFailureEntry(entry) || isPackageWorkEntry(entry));
    update(artifactId, {
      platformId,
      stepIndex: 0,
      maxStepIndex: 0,
      picked: undefined,
      inputs: {},
      view: 'step',
      stepProblem: undefined,
      toolCheck: undefined,
      package: undefined,
      status: WAITING,
      linkDeferred: Boolean(options?.deferLink),
      ...(guestOnNonLinkPlatform ? { linkToo: false, linkError: undefined } : {}),
      ...(guestOnTelegram ? { linkError: undefined } : {}),
    });
    const latest = sessions.get(artifactId)!;
    // OpenDesign is selected by default when signed in; guests on non-Telegram platforms proceed without a blocking auth error,
    // guests on Telegram sign in directly inside Step 1 (LinkStep), and unknown account states defer until resolved.
    if (latest.linkToo && !latest.linkUrl && !latest.linkPublishing && options?.signedIn !== false && !options?.deferLink) {
      void gamePublishActions.publishLink(artifactId);
    }
    if (platform.id === 'wechat') {
      gamePublishActions.startWechat(artifactId);
      return;
    }
    if (platform.devTool) {
      update(artifactId, { toolCheck: { toolId: platform.devTool, state: 'missing' } });
      return;
    }
    enterStep(artifactId, platform, 0);
  },
  /** The user says the developer tool is installed. OpenDesign does not check the machine yet. */
  confirmDevTool(artifactId: string) {
    const session = sessions.get(artifactId);
    const platform = gamePublishPlatform(session?.platformId);
    if (!session || !platform || session.toolCheck?.state !== 'missing') return;
    // WeChat does not wait for the tool: keep the current step.
    if (platform.id === 'wechat') { gamePublishActions.dismissDevTool(artifactId); return; }
    const { toolId } = session.toolCheck;
    update(artifactId, { toolCheck: { toolId, state: 'ok' } });
    enterStep(artifactId, platform, 0);
  },
  /** "Later": leave this platform and go back to the list. */
  skipDevTool(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session || session.toolCheck?.state !== 'missing') return;
    cancelAutoFix(artifactId);
    bumpPlatformRun(artifactId);
    update(artifactId, { view: 'list', platformId: undefined, toolCheck: undefined, stepIndex: 0, maxStepIndex: 0, status: WAITING });
  },
  pick(artifactId: string, option: string) {
    const session = sessions.get(artifactId);
    if (!session) return;
    const changed = session.picked !== option;
    update(artifactId, {
      picked: option,
      stepProblem: undefined,
      ...(changed ? { package: undefined, maxStepIndex: Math.min(session.maxStepIndex, session.stepIndex) } : {}),
    });
  },
  setInput(artifactId: string, label: string, value: string) {
    const session = sessions.get(artifactId);
    if (!session) return;
    const changed = (session.inputs[label] ?? '') !== value;
    update(artifactId, {
      inputs: { ...session.inputs, [label]: value },
      stepProblem: undefined,
      ...(changed ? { package: undefined, maxStepIndex: Math.min(session.maxStepIndex, session.stepIndex) } : {}),
    });
  },
  /**
   * Builds the current step's real package (full multi-file directory + Deflate compression).
   * When blocking errors occur on the first attempt, silently triggers a background Agent adaptation
   * without exposing manual fix buttons or polluting the user's conversation, then rebuilds once.
   */
  async buildPackage(artifactId: string, options?: { allowAutoFix?: boolean }): Promise<void> {
    const session = sessions.get(artifactId);
    const platform = gamePublishPlatform(session?.platformId);
    const step = platform?.steps[session?.stepIndex ?? 0];
    if (!session || !platform || !step?.packageTarget) return;
    if (session.package?.state === 'building' || session.package?.state === 'adapting') return;
    const allowAutoFix = options?.allowAutoFix ?? true;
    const target = step.packageTarget;
    const run = platformRuns.get(artifactId);
    const isCurrent = () => platformRuns.get(artifactId) === run;
    update(artifactId, {
      package: { state: 'building', target, autoFixAttempted: !allowAutoFix },
      status: { tone: 'running', key: 'Building the package' },
    });

    const slug = gameSlug(session.gameTitle, session.gameId);
    const runAutoAdapt = async (
      failureItems: string[],
      fallbackPatch: { package: GamePublishPackageState; status: GamePublishStatus },
    ) => {
      if (!allowAutoFix || !failureItems.length) {
        update(artifactId, fallbackPatch);
        return;
      }
      const targetName = target === 'playable' && session.picked
        ? `${say(platform.name)} · ${session.picked}`
        : say(platform.name);
      update(artifactId, {
        package: { state: 'adapting', target, autoFixAttempted: true },
        status: { tone: 'running', key: 'Adapting for {name}…', vars: { name: targetName } },
      });
      try {
        const started = await startBackgroundSuperAgentTask({
          title: `${SILENT_PUBLISH_CHAT_PREFIX}adapt:${session.gameId}`,
          prompt: say('Fix packaging issues for “{title}” ({name})', { title: session.gameTitle, name: targetName }),
          hiddenInstructions: [
            `Automatically adapt game “${session.gameTitle}” (game ID ${session.gameId}) so it passes packaging checks for ${targetName}:`,
            ...failureItems.map((item, idx) => `${idx + 1}. ${item}`),
            'Inspect and update the game files directly using openmotion_game_* tools while preserving gameplay. Keep changes minimal, remove any forbidden external links or APIs, and verify the game remains playable.',
            NON_DESTRUCTIVE_ASSET_RULE,
          ].join('\n'),
          mode: 'game',
        });
        if (!isCurrent()) {
          if (started.ok) {
            void stopSuperAgentChat(started.chat.id).catch(() => {});
            void deleteSuperAgentChat(started.chat.id).catch(() => {});
          }
          return;
        }
        if (!started.ok) {
          update(artifactId, fallbackPatch);
          return;
        }
        const tempChatId = started.chat.id;
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const cleanup = (stopRunning: boolean) => {
          cancelled = true;
          if (timer) clearTimeout(timer);
          autoFixCleanups.delete(artifactId);
          if (stopRunning) void stopSuperAgentChat(tempChatId).catch(() => {});
          void deleteSuperAgentChat(tempChatId).catch(() => {});
        };
        autoFixCleanups.set(artifactId, () => cleanup(true));

        let polls = 0;
        const finishAndRebuild = (stopRunning: boolean) => {
          cleanup(stopRunning);
          if (!isCurrent()) return;
          update(artifactId, { package: undefined, status: WAITING });
          void gamePublishActions.buildPackage(artifactId, { allowAutoFix: false });
        };

        const checkState = async () => {
          if (cancelled || !isCurrent()) return;
          polls += 1;
          try {
            const { conversation } = await getSuperAgentChat(tempChatId, { fresh: true });
            if (cancelled || !isCurrent()) return;
            if (conversation.state === 'running' && polls < AUTO_FIX_MAX_POLLS) {
              timer = setTimeout(() => void checkState(), AUTO_FIX_POLL_MS);
              return;
            }
            finishAndRebuild(conversation.state === 'running' || conversation.state === 'waiting');
          } catch {
            if (cancelled || !isCurrent()) return;
            if (polls < 3) {
              timer = setTimeout(() => void checkState(), AUTO_FIX_POLL_MS);
              return;
            }
            cleanup(false);
            update(artifactId, fallbackPatch);
          }
        };

        if (started.chat.state === 'running') {
          timer = setTimeout(() => void checkState(), AUTO_FIX_POLL_MS);
        } else {
          finishAndRebuild(started.chat.state === 'waiting');
        }
      } catch {
        if (!isCurrent()) return;
        update(artifactId, fallbackPatch);
      }
    };

    try {
      const result = target === 'playable'
        ? await buildPlayablePackage(session.gameId, {
          networkName: session.picked ?? '',
          slug,
          ios: session.inputs['iOS App Store link']?.trim(),
          android: session.inputs['Google Play link']?.trim(),
          orientation: session.orientation,
          buttonText: 'Download',
        })
        : await buildPlatformPackage(session.gameId, target, slug);
      if (!isCurrent()) return;
      const failedChecks = result.checks.filter(check => check.tone === 'fail');
      if (failedChecks.length > 0) {
        const failureItems = failedChecks.map(check => {
          const detail = `${say(check.label)}: ${say(check.value, check.vars)}`;
          return check.fix ? `${detail} (${say(check.fix, check.fixVars)})` : detail;
        });
        await runAutoAdapt(failureItems, {
          package: { state: 'ready', target, result, autoFixAttempted: true },
          status: { tone: 'error', key: '{count} check(s) failed', vars: { count: failedChecks.length } },
        });
        return;
      }
      update(artifactId, { package: { state: 'ready', target, result, autoFixAttempted: !allowAutoFix }, status: WAITING });
    } catch (error) {
      if (!isCurrent()) return;
      const message = error instanceof Error ? error.message : String(error);
      await runAutoAdapt([message], {
        package: { state: 'failed', target, error: message, autoFixAttempted: true },
        status: { tone: 'error', key: 'Could not build the package' },
      });
    }
  },
  /** Navigates to any unlocked step (preserving progress, inputs, and clean built packages). */
  editStep(artifactId: string, stepIndex: number) {
    const session = sessions.get(artifactId);
    const platform = gamePublishPlatform(session?.platformId);
    if (!session || !platform || platform.id === 'wechat') return;
    if (stepIndex < 0 || stepIndex >= platform.steps.length) return;
    if (stepIndex > session.maxStepIndex) return;
    cancelAutoFix(artifactId);
    bumpPlatformRun(artifactId);
    const step = platform.steps[stepIndex];
    const hasCleanPackage = Boolean(
      session.package?.state === 'ready'
      && !session.package.result?.checks.some(c => c.tone === 'fail'),
    );
    const targetHasCleanPackage = Boolean(
      step.kind === 'package'
      && step.packageTarget
      && hasCleanPackage
      && session.package?.target === step.packageTarget,
    );
    update(artifactId, {
      view: 'step',
      stepIndex,
      stepProblem: undefined,
      status: WAITING,
      ...(!hasCleanPackage ? { package: undefined } : {}),
    });
    if (step.kind === 'package' && step.packageTarget && !targetHasCleanPackage) {
      void gamePublishActions.buildPackage(artifactId);
    }
  },
  /** On-demand Agent help for a manual console step when the user explicitly requests assistance. */
  askAgentForHelp(artifactId: string) {
    const session = sessions.get(artifactId);
    const platform = gamePublishPlatform(session?.platformId);
    if (!session || !platform || platform.id === 'wechat') return;
    const step = platform.steps[session.stepIndex];
    if (!step) return;
    queueSuperAgentHandoff({
      prompt: say('Help me with “{title}” — {name}: {step}', {
        title: session.gameTitle,
        name: say(platform.name),
        step: say(step.title),
      }),
      hiddenInstructions: [
        `The user asked for help on step ${session.stepIndex + 1} of ${platform.steps.length} (${say(step.title)}) while publishing “${session.gameTitle}” (game ID ${session.gameId}) to ${say(platform.name)}.`,
        say(step.why),
        ...step.todo.map(item => say(item)),
        ...(step.links ?? []).map(link => `${say(link.label)}: ${link.href}`),
        'Answer concisely and practically. Do not claim platform actions you cannot verify.',
      ].join('\n'),
      mode: 'game',
      newChat: !session.chatId,
      autoSend: true,
      ...(session.chatId ? { existingChatId: session.chatId } : {}),
    });
  },
  /**
   * WeChat Mini Game: runs completely inside the right-hand publish panel using the local
   * WeChat service (gateway/wechat-minigame.ts) and silent background porting when needed.
   */
  startWechat(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session) return;
    const run = platformRuns.get(artifactId);
    update(artifactId, {
      wechat: { status: session.wechat?.status, savedAppIds: session.wechat?.savedAppIds },
      status: WAITING,
    });
    gamePublishActions.watchWechat(artifactId);
    void wechatClient.listCredentials().then(({ saved }) => {
      if (platformRuns.get(artifactId) !== run || sessions.get(artifactId)?.platformId !== 'wechat') return;
      patchWechat(artifactId, { savedAppIds: saved.map(item => item.appid) });
    }).catch(() => {});
  },
  setWechatStep(artifactId: string, stepIndex: number) {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat') return;
    if (stepIndex < 0 || stepIndex > 2) return;
    patchWechat(artifactId, { selectedStep: stepIndex, actionError: undefined, keyError: undefined });
  },
  /** Reads the progress now and every few seconds while the WeChat panel is open. */
  watchWechat(artifactId: string) {
    stopWechatPoll(artifactId);
    void gamePublishActions.refreshWechat(artifactId);
    wechatPolls.set(artifactId, setInterval(() => {
      const session = sessions.get(artifactId);
      if (!session || session.platformId !== 'wechat' || !session.open) { stopWechatPoll(artifactId); return; }
      void gamePublishActions.refreshWechat(artifactId);
    }, WECHAT_POLL_MS));
  },
  async refreshWechat(artifactId: string): Promise<void> {
    const session = sessions.get(artifactId);
    if (!session) return;
    const run = platformRuns.get(artifactId);
    try {
      const status = await wechatClient.state(session.gameId);
      if (platformRuns.get(artifactId) !== run || sessions.get(artifactId)?.platformId !== 'wechat') return;
      const busyPort = sessions.get(artifactId)?.wechat?.busyAction === 'port';
      patchWechat(artifactId, {
        status,
        error: undefined,
        ...(status.project?.portReady ? { portFailure: undefined } : {}),
      });
      const done = status.steps.filter(step => !step.later).every(step => step.status === 'done');
      update(artifactId, {
        status: done
          ? { tone: 'done', key: 'Testers can play it now' }
          : busyPort
            ? { tone: 'running', key: 'The Agent is porting the game' }
            : WAITING,
      });
    } catch (error) {
      if (platformRuns.get(artifactId) !== run) return;
      patchWechat(artifactId, { error: error instanceof Error ? error.message : String(error) });
    }
  },
  async saveWechatAppId(artifactId: string, rawAppId: string): Promise<WechatPublishStatus | null> {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat') return null;
    const appid = rawAppId.trim();
    const run = platformRuns.get(artifactId);
    patchWechat(artifactId, { busyAction: 'appid', actionError: undefined });
    try {
      const status = await wechatClient.setAppId(session.gameId, appid);
      if (platformRuns.get(artifactId) !== run) return null;
      patchWechat(artifactId, { status, busyAction: undefined, actionError: undefined, error: undefined });
      return status;
    } catch (error) {
      if (platformRuns.get(artifactId) !== run) return null;
      patchWechat(artifactId, { busyAction: undefined, actionError: error instanceof Error ? error.message : String(error) });
      return null;
    }
  },
  /** Sends the .key file directly to the local service; the text never enters the conversation or Agent context. */
  async saveWechatKey(artifactId: string, privateKey: string, appidOverride?: string): Promise<boolean> {
    const session = sessions.get(artifactId);
    const appid = (appidOverride?.trim() || session?.wechat?.status?.appid || '').trim();
    if (!session?.wechat || session.wechat.keySaving || !appid) return false;
    const run = platformRuns.get(artifactId);
    patchWechat(artifactId, { keySaving: true, keyError: undefined, actionError: undefined });
    try {
      if (session.wechat.status?.appid?.toLowerCase() !== appid.toLowerCase()) {
        const updated = await wechatClient.setAppId(session.gameId, appid);
        if (platformRuns.get(artifactId) !== run) return false;
        patchWechat(artifactId, { status: updated });
      }
      await wechatClient.saveKey(appid, privateKey);
      if (platformRuns.get(artifactId) !== run) return false;
      const existing = sessions.get(artifactId)?.wechat?.savedAppIds ?? [];
      const lower = appid.toLowerCase();
      patchWechat(artifactId, {
        keySaving: false,
        keyError: undefined,
        savedAppIds: existing.includes(lower) ? existing : [...existing, lower].sort(),
      });
      await gamePublishActions.refreshWechat(artifactId);
      return true;
    } catch (error) {
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { keySaving: false, keyError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  async checkWechatIp(artifactId: string): Promise<boolean> {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat' || session.wechat.busyAction) return false;
    const run = platformRuns.get(artifactId);
    patchWechat(artifactId, { busyAction: 'ip', actionError: undefined });
    try {
      const status = await wechatClient.ipCheck(session.gameId);
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { status, busyAction: undefined, actionError: undefined, error: undefined });
      return Boolean(status.ipCheck?.allowed);
    } catch (error) {
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { busyAction: undefined, actionError: error instanceof Error ? error.message : String(error) });
      await gamePublishActions.refreshWechat(artifactId);
      return false;
    }
  },
  /**
   * Runs silent background Agent porting into `wechat-minigame/` without touching the user's conversation
   * or sidebar. When a run finishes with a recoverable verification issue (missing entry files, > 4 MB main
   * package, or failed smoke test), automatically performs up to 2 targeted self-repair rounds before
   * surfacing a failure card.
   */
  async portWechatGame(artifactId: string): Promise<boolean> {
    const initial = sessions.get(artifactId);
    if (!initial?.wechat || initial.platformId !== 'wechat' || initial.wechat.busyAction) return false;
    const run = platformRuns.get(artifactId);
    const isCurrent = () => platformRuns.get(artifactId) === run && sessions.get(artifactId)?.platformId === 'wechat';
    cancelAutoFix(artifactId);
    patchWechat(artifactId, {
      busyAction: 'port',
      actionError: undefined,
      portFailure: undefined,
      portStatusKey: undefined,
      portStatusVars: undefined,
    });
    update(artifactId, { status: { tone: 'running', key: 'The Agent is porting the game' } });

    const MAX_PORT_ATTEMPTS = 3;
    const MAX_PORT_POLLS = 150;
    let cancelled = false;
    let activeCleanup: (() => void) | null = null;
    autoFixCleanups.set(artifactId, () => {
      cancelled = true;
      activeCleanup?.();
    });

    const runSingleAttempt = async (session: GamePublishSession): Promise<
      | { kind: 'done' }
      | { kind: 'cancelled' }
      | { kind: 'no-agent' }
      | { kind: 'fatal'; outcome: { timedOut?: boolean; waiting?: boolean; errorMessage?: string } }
    > => {
      const started = await startBackgroundSuperAgentTask({
        title: `${SILENT_PUBLISH_CHAT_PREFIX}wechat-port:${session.gameId}`,
        prompt: say('Port “{title}” to a WeChat Mini Game', { title: session.gameTitle }),
        hiddenInstructions: wechatPortInstructions(session),
        mode: 'game',
      });
      if (cancelled || !isCurrent()) {
        if (started.ok) {
          void stopSuperAgentChat(started.chat.id).catch(() => {});
          void deleteSuperAgentChat(started.chat.id).catch(() => {});
        }
        return { kind: 'cancelled' };
      }
      if (!started.ok) return { kind: 'no-agent' };

      const tempChatId = started.chat.id;
      return await new Promise(resolve => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let polls = 0;
        let settled = false;
        const finishAttempt = (
          stopRunning: boolean,
          result:
            | { kind: 'done' }
            | { kind: 'cancelled' }
            | { kind: 'fatal'; outcome: { timedOut?: boolean; waiting?: boolean; errorMessage?: string } },
        ) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          activeCleanup = null;
          if (stopRunning) void stopSuperAgentChat(tempChatId).catch(() => {});
          void deleteSuperAgentChat(tempChatId).catch(() => {});
          resolve(result);
        };
        activeCleanup = () => finishAttempt(true, { kind: 'cancelled' });

        const poll = async () => {
          if (cancelled || !isCurrent()) { finishAttempt(true, { kind: 'cancelled' }); return; }
          polls += 1;
          try {
            const { conversation } = await getSuperAgentChat(tempChatId, { fresh: true });
            if (cancelled || !isCurrent()) { finishAttempt(true, { kind: 'cancelled' }); return; }
            if (conversation.state === 'running' && polls < MAX_PORT_POLLS) {
              timer = setTimeout(() => void poll(), AUTO_FIX_POLL_MS);
              return;
            }
            const timedOut = conversation.state === 'running' && polls >= MAX_PORT_POLLS;
            const waiting = conversation.state === 'waiting';
            const errorMessage = conversation.error
              || (conversation.state === 'failed' ? 'Agent task failed' : undefined);
            if (timedOut || waiting || errorMessage) {
              finishAttempt(timedOut || waiting, { kind: 'fatal', outcome: { timedOut, waiting, errorMessage } });
            } else {
              finishAttempt(false, { kind: 'done' });
            }
          } catch (error) {
            if (cancelled || !isCurrent()) { finishAttempt(false, { kind: 'cancelled' }); return; }
            if (polls < 3) {
              timer = setTimeout(() => void poll(), AUTO_FIX_POLL_MS);
              return;
            }
            finishAttempt(false, { kind: 'fatal', outcome: { errorMessage: error instanceof Error ? error.message : String(error) } });
          }
        };

        if (started.chat.state === 'running') {
          timer = setTimeout(() => void poll(), AUTO_FIX_POLL_MS);
        } else if (started.chat.state === 'waiting' || started.chat.state === 'failed' || started.chat.error) {
          finishAttempt(started.chat.state === 'waiting', {
            kind: 'fatal',
            outcome: {
              waiting: started.chat.state === 'waiting',
              errorMessage: started.chat.error || (started.chat.state === 'failed' ? 'Agent task failed' : undefined),
            },
          });
        } else {
          finishAttempt(false, { kind: 'done' });
        }
      });
    };

    try {
      for (let attempt = 1; attempt <= MAX_PORT_ATTEMPTS; attempt += 1) {
        const currentSession = sessions.get(artifactId);
        if (cancelled || !isCurrent() || !currentSession) return false;
        const result = await runSingleAttempt(currentSession);
        if (result.kind === 'cancelled' || cancelled || !isCurrent()) return false;
        if (result.kind === 'no-agent') {
          patchWechat(artifactId, {
            busyAction: undefined,
            portStatusKey: undefined,
            portStatusVars: undefined,
            portFailure: attempt === 1
              ? {
                  kind: 'transient',
                  reasonKey: 'No local Agent is configured to port this game.',
                  fixKey: 'Enable a local Agent in Settings, then try again.',
                }
              : diagnoseWechatPortFailure(sessions.get(artifactId)?.wechat?.status),
          });
          update(artifactId, { status: WAITING });
          return false;
        }
        await gamePublishActions.refreshWechat(artifactId);
        if (cancelled || !isCurrent()) return false;
        const latestStatus = sessions.get(artifactId)?.wechat?.status;
        if (latestStatus?.project?.portReady) {
          patchWechat(artifactId, {
            busyAction: undefined,
            actionError: undefined,
            portFailure: undefined,
            portStatusKey: undefined,
            portStatusVars: undefined,
          });
          update(artifactId, { status: WAITING });
          return true;
        }
        if (result.kind === 'fatal') {
          patchWechat(artifactId, {
            busyAction: undefined,
            actionError: undefined,
            portStatusKey: undefined,
            portStatusVars: undefined,
            portFailure: diagnoseWechatPortFailure(latestStatus, result.outcome),
          });
          update(artifactId, { status: WAITING });
          return false;
        }
        if (attempt < MAX_PORT_ATTEMPTS) {
          const repair = wechatAutoRepairStatus(latestStatus);
          patchWechat(artifactId, {
            portStatusKey: repair.key,
            portStatusVars: repair.vars,
          });
          continue;
        }
        patchWechat(artifactId, {
          busyAction: undefined,
          actionError: undefined,
          portStatusKey: undefined,
          portStatusVars: undefined,
          portFailure: diagnoseWechatPortFailure(latestStatus),
        });
        update(artifactId, { status: WAITING });
        return false;
      }
      return false;
    } catch (error) {
      if (!isCurrent()) return false;
      patchWechat(artifactId, {
        busyAction: undefined,
        portStatusKey: undefined,
        portStatusVars: undefined,
        portFailure: diagnoseWechatPortFailure(sessions.get(artifactId)?.wechat?.status, {
          errorMessage: error instanceof Error ? error.message : String(error),
        }),
      });
      update(artifactId, { status: WAITING });
      return false;
    } finally {
      if (isCurrent()) autoFixCleanups.delete(artifactId);
    }
  },
  /** Stops an in-progress silent background WeChat porting run and cleans up its hidden task. */
  cancelWechatPort(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat' || session.wechat.busyAction !== 'port') return;
    cancelAutoFix(artifactId);
    patchWechat(artifactId, {
      busyAction: undefined,
      portStatusKey: undefined,
      portStatusVars: undefined,
    });
    update(artifactId, { status: WAITING });
    void gamePublishActions.refreshWechat(artifactId);
  },
  /** Hands off a failed WeChat Mini Game port into the user's active conversation so the user and Agent can make trade-offs together. */
  askWechatPortHelp(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat') return;
    const status = session.wechat.status;
    const failure = session.wechat.portFailure
      ?? (!status?.project?.portReady && status?.project?.exists ? diagnoseWechatPortFailure(status) : undefined);
    const reasonText = failure
      ? say(failure.reasonKey, failure.reasonVars)
      : session.wechat.actionError
        ? say(session.wechat.actionError)
        : say('Porting failed');
    const project = status?.project;
    const facts = project
      ? `Current wechat-minigame/ status: exists=${project.exists}, hasGameJs=${project.hasGameJs}, hasGameJson=${project.hasGameJson}, totalBytes=${formatBytes(project.totalBytes)} (limit ${formatBytes(project.mainPackageLimitBytes)}), portReady=${project.portReady}.`
      : 'Current wechat-minigame/ status: unavailable.';
    queueSuperAgentHandoff({
      prompt: say('Help me fix WeChat Mini Game porting for “{title}”', { title: session.gameTitle }),
      hiddenInstructions: [
        `Automatic WeChat Mini Game porting (including automatic self-repair rounds) failed for “${session.gameTitle}” (game ID ${session.gameId}).`,
        `Failure reason shown to the user: ${reasonText}`,
        facts,
        'Inspect the source game files and wechat-minigame/ using openmotion_game_* tools.',
        'Explain the specific blocker concisely in plain language. If resolving it requires product trade-offs (for example, trimming or compressing large images, audio, or 3D models to fit under WeChat’s 4 MB main package limit, or simplifying unsupported DOM/WebGL features), present concrete options and ask the user how they would like to proceed before making destructive asset cuts.',
        'Once resolved, ensure wechat-minigame/ passes node wechat-minigame/mock-wx-test.js and writes wechat-minigame/port-report.json with {"smokeTest":"passed",...} so the right-hand publish panel updates automatically.',
      ].join('\n'),
      mode: 'game',
      newChat: !session.chatId,
      autoSend: true,
      ...(session.chatId ? { existingChatId: session.chatId } : {}),
    });
  },
  async createWechatPreview(artifactId: string): Promise<boolean> {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat' || session.wechat.busyAction) return false;
    const run = platformRuns.get(artifactId);
    patchWechat(artifactId, { busyAction: 'preview', actionError: undefined });
    try {
      const status = await wechatClient.preview(session.gameId);
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { status, busyAction: undefined, actionError: undefined, error: undefined });
      return Boolean(status.preview);
    } catch (error) {
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { busyAction: undefined, actionError: error instanceof Error ? error.message : String(error) });
      await gamePublishActions.refreshWechat(artifactId);
      return false;
    }
  },
  async uploadWechatVersion(artifactId: string, version: string, desc: string, confirmMissing?: boolean): Promise<boolean> {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat' || session.wechat.busyAction) return false;
    const run = platformRuns.get(artifactId);
    patchWechat(artifactId, { busyAction: 'upload', actionError: undefined });
    try {
      const status = await wechatClient.upload(session.gameId, { version, desc, ...(confirmMissing ? { confirmMissing } : {}) });
      if (platformRuns.get(artifactId) !== run) return false;
      const failedMsg = status.upload?.state === 'failed' ? status.upload.error : undefined;
      patchWechat(artifactId, { status, busyAction: undefined, actionError: failedMsg, error: undefined });
      if (status.upload?.state === 'done') {
        const latest = sessions.get(artifactId)!;
        update(artifactId, {
          published: latest.published.includes('wechat') ? latest.published : [...latest.published, 'wechat'],
        });
      }
      return status.upload?.state === 'done';
    } catch (error) {
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { busyAction: undefined, actionError: error instanceof Error ? error.message : String(error) });
      await gamePublishActions.refreshWechat(artifactId);
      return false;
    }
  },
  async confirmWechatStep(artifactId: string, step: WechatConfirmStepKey): Promise<boolean> {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat' || session.wechat.busyAction) return false;
    const run = platformRuns.get(artifactId);
    patchWechat(artifactId, { busyAction: 'confirm', actionError: undefined });
    try {
      const status = await wechatClient.confirm(session.gameId, step);
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { status, busyAction: undefined, actionError: undefined, error: undefined });
      return true;
    } catch (error) {
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { busyAction: undefined, actionError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  async confirmWechatUpload(artifactId: string, present: boolean): Promise<boolean> {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat' || session.wechat.busyAction) return false;
    const run = platformRuns.get(artifactId);
    patchWechat(artifactId, { busyAction: 'confirm', actionError: undefined });
    try {
      const status = await wechatClient.confirmUpload(session.gameId, present);
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { status, busyAction: undefined, actionError: undefined, error: undefined });
      return true;
    } catch (error) {
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { busyAction: undefined, actionError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  /** Closes the "DevTools not installed" notice; publishing continues without it. */
  dismissDevTool(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session || session.toolCheck?.state !== 'missing') return;
    update(artifactId, { toolCheck: { ...session.toolCheck, state: 'ok' } });
  },
  /** The user finished the current step (from the panel or the conversation card). */
  completeStep(artifactId: string, from?: GamePublishStepRef) {
    const session = sessions.get(artifactId);
    if (!session || session.view === 'result' || (from && !matchesStep(session, from))) return;
    const platform = gamePublishPlatform(session.platformId);
    if (!platform || !stepInProgress(session) || !toolReady(session)) return;
    const step = platform.steps[session.stepIndex];
    const problem = step.pick && !session.picked
      ? 'Choose one first.'
      : step.fields ? storeLinkProblem(session.inputs)
        : step.kind === 'package' && session.package?.state !== 'ready' ? 'The package is not ready yet.'
          : step.kind === 'link' && !session.linkUrl ? 'Publish the OpenDesign link first.'
            : undefined;
    if (problem) { update(artifactId, { open: true, view: 'step', stepProblem: problem }); return; }
    const next = session.stepIndex + 1;
    if (next < platform.steps.length) {
      enterStep(artifactId, platform, next);
      return;
    }
    const latest = sessions.get(artifactId)!;
    update(artifactId, {
      stepIndex: platform.steps.length,
      maxStepIndex: platform.steps.length,
      view: 'result',
      published: latest.published.includes(platform.id) ? latest.published : [...latest.published, platform.id],
      status: { tone: 'done', key: 'Recorded what you did' },
    });
  },
};

/** Retained for compatibility; all platforms now render exclusively inside the right-hand publish panel. */
export function usePublishForChat(_chatId: string | null | undefined): GamePublishSession | undefined {
  return undefined;
}

export function useGamePublishSession(artifactId: string | null | undefined): GamePublishSession | undefined {
  return useSyncExternalStore(subscribe, () => (artifactId ? sessions.get(artifactId) : undefined));
}

const EMPTY: GamePublishThreadEntry[] = [];
export function useGamePublishThread(chatId: string | null | undefined): GamePublishThreadEntry[] {
  return useSyncExternalStore(subscribe, () => (chatId ? threads.get(chatId) ?? EMPTY : EMPTY));
}

export function gamePublishSessionFor(artifactId: string): GamePublishSession | undefined { return sessions.get(artifactId); }
export function gamePublishThreadFor(chatId: string): GamePublishThreadEntry[] { return threads.get(chatId) ?? EMPTY; }

/** Test helper. */
export function resetGamePublishStore() {
  for (const key of [...autoFixCleanups.keys()]) cancelAutoFix(key);
  for (const key of [...wechatPolls.keys()]) stopWechatPoll(key);
  sessions.clear();
  threads.clear();
  chatTurnCounts.clear();
  platformRuns.clear();
  entrySeq = 0;
  emit();
}

/** Copies the published link and reports the real outcome. */
export async function copyGamePublishLink(url: string | undefined, notify: ((message: string, tone?: 'info' | 'error') => void) | undefined, t: (key: string) => string) {
  if (!url) return;
  const full = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  try {
    await navigator.clipboard.writeText(full);
    notify?.(t('Link copied'));
  } catch {
    notify?.(t('Could not copy the link'), 'error');
  }
}
