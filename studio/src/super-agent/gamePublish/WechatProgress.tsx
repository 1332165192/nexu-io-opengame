import { Button } from 'open-design-ui/button';
import qrcode from 'qrcode-generator';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { formatBytes } from './gamePackage';
import { copyGamePublishLink, gamePublishActions, type GamePublishSession } from './gamePublishStore';
import { OpenDesignLinkStrip } from './PlatformStepControls';
import { APPID_PATTERN, type WechatConfirmStepKey, type WechatPublishStatus, type WechatStepKey } from './wechatClient';
import './gamePublish.css';

type Notify = (message: string, tone?: 'info' | 'error') => void;

const WECHAT_CONSOLE_HREF = 'https://mp.weixin.qq.com/';
const WECHAT_REGISTER_HREF = 'https://mp.weixin.qq.com/wxopen/waregister?action=step1';
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

const WECHAT_PANEL_STEPS = [
  { id: 'setup', short: 'Config', title: 'Configure WeChat Mini Game' },
  { id: 'port', short: 'Port', title: 'Port to Mini Game' },
  { id: 'preview', short: 'Preview', title: 'Scan the preview code' },
  { id: 'upload', short: 'Upload', title: 'Upload a version' },
] as const;

const GOING_LIVE_ITEMS: ReadonlyArray<{ key: WechatConfirmStepKey; label: string; hint: string }> = [
  { key: 'category', label: 'Service category', hint: 'Settings → Basic settings → Service category → Games' },
  { key: 'review', label: 'Version review', hint: 'Version management → Submit trial version for review' },
  { key: 'filing', label: 'Filing (owner only)', hint: 'Home page → Mini Program filing (owner ID & face check)' },
  { key: 'release', label: 'Release on WeChat', hint: 'Version management → Release after review & filing pass' },
];

/**
 * Self-contained WeChat Mini Game publish workflow inside the right-hand publish panel.
 * Consolidates WeChat's steps into a clean 4-step numbered stepper (Setup → Port → Preview → Upload)
 * backed by gateway/wechat-minigame.ts and silent background porting, without touching the chat stream.
 */
export function WechatProgress({ session, onNotify }: {
  session: GamePublishSession;
  onNotify?: Notify;
}) {
  const { t } = useI18n();
  const wechat = session.wechat;
  const status = wechat?.status;

  if (!status) {
    return (
      <div className="om-gp-flow">
        <OpenDesignLinkStrip session={session} onNotify={onNotify} />
        <div className="om-gp-step-card">
          {wechat?.error ? (
            <div className="om-gp-pkg-body">
              <div className="om-gp-error-card" role="alert">
                <div className="om-gp-error-card-head">
                  <RemixIcon name="alert-fill" size={15} />
                  <strong>{t('Could not read WeChat status')}</strong>
                </div>
                <p className="om-gp-error-card-detail">
                  {t('Could not read the progress from OpenDesign on this computer. Make sure OpenDesign is running. ({message})', { message: wechat.error })}
                </p>
              </div>
              <Button
                variant="plain"
                type="button"
                className="om-gp-secondary om-gp-btn-full"
                onClick={() => void gamePublishActions.refreshWechat(session.artifactId)}
              >
                <RemixIcon name="refresh-line" size={14} />
                <span>{t('Try again')}</span>
              </Button>
            </div>
          ) : (
            <div className="om-gp-pkg-building" role="status">
              <RemixIcon name="loader-4-line" size={16} className="om-gp-spin" />
              <span>{t('Reading the progress')}</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  const byKey = new Map(status.steps.map(step => [step.key, step]));
  const stepDone = (key: WechatStepKey) => byKey.get(key)?.status === 'done';

  const setupDone = Boolean(status.appid && status.hasKey && !status.keyRejected && (status.ipCheck?.allowed || stepDone('ip')));
  const portDone = Boolean(status.project?.portReady || stepDone('port'));
  const previewDone = Boolean(status.preview || stepDone('preview'));
  const uploadDone = Boolean(status.upload?.state === 'done' || status.uploadedVersion || stepDone('upload'));

  const completedFlags = [setupDone, portDone, previewDone, uploadDone];
  const maxUnlocked = !setupDone ? 0 : !portDone ? 1 : 3;
  const autoStep = !setupDone ? 0 : !portDone ? 1 : (!previewDone && !uploadDone) ? 2 : 3;
  const activeStep = wechat?.selectedStep !== undefined && wechat.selectedStep <= maxUnlocked
    ? wechat.selectedStep
    : autoStep;

  const progressCaption = t('Step {current} of {total} · {name}', {
    current: activeStep + 1,
    total: WECHAT_PANEL_STEPS.length,
    name: t(WECHAT_PANEL_STEPS[activeStep].title),
  });

  return (
    <div className="om-gp-flow">
      <ol className="om-gp-stepper" role="status" aria-label={progressCaption}>
        {WECHAT_PANEL_STEPS.map((step, index) => {
          const isCurrent = index === activeStep;
          const isDone = completedFlags[index];
          const isUnlocked = index <= maxUnlocked;
          const state = isCurrent ? 'current' : isDone ? 'done' : isUnlocked ? 'unlocked' : 'todo';
          const leftDone = index > 0 && completedFlags[index - 1];
          const rightDone = index < WECHAT_PANEL_STEPS.length - 1 && isDone;
          const canNavigate = !isCurrent && isUnlocked && wechat?.busyAction !== 'port';
          return (
            <li
              key={step.id}
              className="om-gp-stepper-item"
              data-state={state}
              aria-current={isCurrent ? 'step' : undefined}
            >
              {index > 0 && (
                <span
                  className="om-gp-stepper-line"
                  data-side="left"
                  data-done={leftDone || undefined}
                  aria-hidden="true"
                />
              )}
              {index < WECHAT_PANEL_STEPS.length - 1 && (
                <span
                  className="om-gp-stepper-line"
                  data-side="right"
                  data-done={rightDone || undefined}
                  aria-hidden="true"
                />
              )}
              {canNavigate ? (
                <Button
                  variant="plain"
                  type="button"
                  className="om-gp-stepper-btn"
                  title={t(step.title)}
                  onClick={() => gamePublishActions.setWechatStep(session.artifactId, index)}
                >
                  <span className="om-gp-stepper-node" aria-hidden="true">
                    {isDone ? <RemixIcon name="check-line" size={13} /> : index + 1}
                  </span>
                  <span className="om-gp-stepper-label">{t(step.short)}</span>
                </Button>
              ) : (
                <div className="om-gp-stepper-static">
                  <span className="om-gp-stepper-node" aria-hidden="true">
                    {isDone && !isCurrent ? <RemixIcon name="check-line" size={13} /> : index + 1}
                  </span>
                  <span className="om-gp-stepper-label">{t(step.short)}</span>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <OpenDesignLinkStrip session={session} onNotify={onNotify} />

      <div className="om-gp-step-card">
        {activeStep === 0 && (
          <WechatSetupCard session={session} status={status} onNotify={onNotify} />
        )}
        {activeStep === 1 && (
          <WechatPortCard session={session} status={status} portDone={portDone} />
        )}
        {activeStep === 2 && (
          <WechatPreviewCard session={session} status={status} />
        )}
        {activeStep === 3 && (
          <WechatUploadCard session={session} status={status} byKey={byKey} />
        )}
      </div>
    </div>
  );
}

/** Step 1: Unified WeChat setup form (AppID + local .key file + IP allowlist check). */
function WechatSetupCard({ session, status, onNotify }: {
  session: GamePublishSession;
  status: WechatPublishStatus;
  onNotify?: Notify;
}) {
  const { t } = useI18n();
  const fileRef = useRef<HTMLInputElement>(null);
  const wechat = session.wechat;
  const [appidInput, setAppidInput] = useState(status.appid ?? '');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (status.appid && !appidInput) setAppidInput(status.appid);
  }, [status.appid]);

  const trimmed = appidInput.trim();
  const validAppId = APPID_PATTERN.test(trimmed);
  const matchesSavedAppId = Boolean(status.appid && trimmed.toLowerCase() === status.appid.toLowerCase());
  const keyReady = Boolean(matchesSavedAppId && status.hasKey && !status.keyRejected);
  const ipPassed = Boolean(matchesSavedAppId && status.ipCheck?.allowed);
  const ipBlocked = Boolean(matchesSavedAppId && status.ipCheck && !status.ipCheck.allowed);
  const savedChoices = (wechat?.savedAppIds ?? []).filter(id => id.toLowerCase() !== trimmed.toLowerCase());
  const busy = Boolean(wechat?.busyAction || wechat?.keySaving);

  const handleCopyIp = async () => {
    const ip = status.ipCheck?.ip;
    if (!ip) return;
    try {
      await navigator.clipboard.writeText(ip);
      onNotify?.(t('IP copied'));
    } catch {
      onNotify?.(t('Could not copy'), 'error');
    }
  };

  const handleCheckIpAndContinue = async () => {
    setLocalError(null);
    if (!validAppId) {
      setLocalError(t('The AppID starts with wx and has 18 characters.'));
      return;
    }
    if (!matchesSavedAppId) {
      const saved = await gamePublishActions.saveWechatAppId(session.artifactId, trimmed);
      if (!saved) return;
      if (!saved.hasKey || saved.keyRejected) return;
    }
    const allowed = await gamePublishActions.checkWechatIp(session.artifactId);
    if (allowed) gamePublishActions.setWechatStep(session.artifactId, 1);
  };

  return (
    <>
      <div className="om-gp-step-head">
        <strong>{t('Configure WeChat Mini Game')}</strong>
      </div>

      {!status.appid && (
        <a className="om-gp-doc-link" href={WECHAT_REGISTER_HREF} target="_blank" rel="noopener noreferrer">
          <span>{t('No account yet? Register a Mini Game')}</span>
          <RemixIcon name="external-link-line" size={12} />
        </a>
      )}

      <div className="om-gp-field">
        <span className="om-gp-field-label">
          <span>{t('AppID')}</span>
          <a className="om-gp-doc-link om-gp-field-link" href={WECHAT_CONSOLE_HREF} target="_blank" rel="noopener noreferrer">
            <span>{t('Open WeChat console')}</span>
            <RemixIcon name="external-link-line" size={11} />
          </a>
        </span>
        <input
          className="om-gp-input"
          value={appidInput}
          maxLength={24}
          placeholder={t('Starts with wx, 18 characters')}
          onChange={event => {
            setAppidInput(event.target.value);
            setLocalError(null);
          }}
        />
        {savedChoices.length > 0 && (
          <div className="om-gp-wx-saved">
            {savedChoices.slice(0, 3).map(savedId => (
              <Button
                key={savedId}
                variant="plain"
                type="button"
                className="om-gp-chip"
                onClick={() => {
                  setAppidInput(savedId);
                  setLocalError(null);
                  void gamePublishActions.saveWechatAppId(session.artifactId, savedId);
                }}
              >
                {savedId}
              </Button>
            ))}
          </div>
        )}
      </div>

      <div className="om-gp-field">
        <span className="om-gp-field-label">{t('Upload key')}</span>
        <input
          ref={fileRef}
          type="file"
          accept=".key,.pem,text/plain"
          hidden
          onChange={async event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            if (!validAppId) {
              setLocalError(t('The AppID starts with wx and has 18 characters.'));
              return;
            }
            setLocalError(null);
            await gamePublishActions.saveWechatKey(session.artifactId, await file.text(), trimmed);
          }}
        />
        <div className="om-gp-surface-row" data-state={keyReady ? 'done' : undefined}>
          {keyReady
            ? <RemixIcon name="checkbox-circle-fill" size={14} className="om-gp-file-ok" />
            : <RemixIcon name="lock-line" size={14} className="om-gp-file-icon" />}
          <span className="om-gp-surface-row-label">
            {wechat?.keySaving
              ? t('Saving…')
              : keyReady
                ? t('Key saved on this computer')
                : t('No key file selected')}
          </span>
          <Button
            variant="plain"
            type="button"
            className="om-gp-secondary om-gp-btn-sm"
            disabled={!validAppId || busy}
            onClick={() => fileRef.current?.click()}
          >
            <span>{keyReady ? t('Replace') : t('Choose the .key file')}</span>
          </Button>
        </div>
        <p className="om-gp-step-note">{t('Saved only on this computer, never in the conversation.')}</p>
      </div>

      {status.keyRejected && (
        <div className="om-gp-error-card" role="alert">
          <div className="om-gp-error-card-head">
            <RemixIcon name="alert-fill" size={15} />
            <strong>{t('Upload key rejected')}</strong>
          </div>
          <p className="om-gp-error-card-fix">
            {t('WeChat did not accept the saved key. Choose the .key file for this AppID again.')}
          </p>
        </div>
      )}

      {ipPassed && (
        <div className="om-gp-surface-row" data-state="done">
          <RemixIcon name="checkbox-circle-fill" size={14} className="om-gp-file-ok" />
          <span className="om-gp-surface-row-label">{t('IP allowlist passed')}</span>
        </div>
      )}

      {ipBlocked && (
        <div className="om-gp-error-card" role="alert">
          <div className="om-gp-error-card-head">
            <RemixIcon name="alert-fill" size={15} />
            <strong>{t('Add this IP to WeChat allowlist')}</strong>
          </div>
          {status.ipCheck?.ip && (
            <div className="om-gp-wx-ip-row">
              <code>{status.ipCheck.ip}</code>
              <Button variant="plain" type="button" className="om-gp-secondary om-gp-btn-sm" onClick={() => void handleCopyIp()}>
                {t('Copy IP')}
              </Button>
            </div>
          )}
          <p className="om-gp-error-card-fix">
            {t('Add this IP in WeChat console under Development settings → IP allowlist, save, then check again.')}
          </p>
        </div>
      )}

      {(localError || wechat?.keyError || wechat?.actionError) && (
        <div className="om-gp-error-card" role="alert">
          <p className="om-gp-error-card-detail">{localError || wechat?.keyError || wechat?.actionError}</p>
        </div>
      )}

      <div className="om-gp-step-actions">
        {ipPassed ? (
          <Button
            variant="plain"
            type="button"
            className="om-gp-primary om-gp-btn-full"
            onClick={() => gamePublishActions.setWechatStep(session.artifactId, 1)}
          >
            {t('Continue to next step')}
          </Button>
        ) : keyReady ? (
          <>
            <Button
              variant="plain"
              type="button"
              className="om-gp-primary om-gp-btn-full"
              disabled={busy}
              onClick={() => void handleCheckIpAndContinue()}
            >
              {wechat?.busyAction === 'ip' && <RemixIcon name="loader-4-line" size={14} className="om-gp-spin" />}
              <span>
                {wechat?.busyAction === 'ip'
                  ? t('Checking IP allowlist…')
                  : ipBlocked
                    ? t('I added it, check again')
                    : t('Check IP allowlist & continue')}
              </span>
            </Button>
            {ipBlocked && (
              <a className="om-gp-secondary om-gp-btn-full" href={WECHAT_CONSOLE_HREF} target="_blank" rel="noopener noreferrer">
                <span>{t('Open WeChat console')}</span>
                <RemixIcon name="external-link-line" size={13} />
              </a>
            )}
          </>
        ) : (
          <>
            <a className="om-gp-primary om-gp-btn-full" href={WECHAT_CONSOLE_HREF} target="_blank" rel="noopener noreferrer">
              <span>{t('Open WeChat console')}</span>
              <RemixIcon name="external-link-line" size={14} />
            </a>
            {validAppId && !matchesSavedAppId && (
              <Button
                variant="plain"
                type="button"
                className="om-gp-secondary om-gp-btn-full"
                disabled={busy}
                onClick={() => void gamePublishActions.saveWechatAppId(session.artifactId, trimmed)}
              >
                {wechat?.busyAction === 'appid' ? t('Saving…') : t('Save AppID')}
              </Button>
            )}
          </>
        )}
      </div>
    </>
  );
}

/** Step 2: Silent background Agent porting into `wechat-minigame/`. */
function WechatPortCard({ session, status, portDone }: {
  session: GamePublishSession;
  status: WechatPublishStatus;
  portDone: boolean;
}) {
  const { t } = useI18n();
  const wechat = session.wechat;
  const porting = wechat?.busyAction === 'port';

  return (
    <>
      <div className="om-gp-step-head">
        <strong>{t('Port to Mini Game')}</strong>
      </div>

      {porting ? (
        <div className="om-gp-pkg-adapting" role="status">
          <div className="om-gp-pkg-adapting-head">
            <RemixIcon name="loader-4-line" size={16} className="om-gp-spin" />
            <strong>{t('The Agent is porting the game')}</strong>
          </div>
          <p className="om-gp-step-desc">
            {t('Converting game files to a WeChat Mini Game project and running its smoke test in the background. This may take a moment.')}
          </p>
        </div>
      ) : portDone ? (
        <div className="om-gp-pkg-body">
          <div className="om-gp-file-card">
            <RemixIcon name="box-3-line" size={16} className="om-gp-file-icon" />
            <span className="om-gp-file-name">wechat-minigame/</span>
            {status.project && (
              <span className="om-gp-file-size">{formatBytes(status.project.totalBytes)}</span>
            )}
            <RemixIcon name="checkbox-circle-fill" size={14} className="om-gp-file-ok" />
          </div>
          <div className="om-gp-step-actions">
            <Button
              variant="plain"
              type="button"
              className="om-gp-primary om-gp-btn-full"
              onClick={() => gamePublishActions.setWechatStep(session.artifactId, 2)}
            >
              {t('Continue to next step')}
            </Button>
            <Button
              variant="plain"
              type="button"
              className="om-gp-help-btn"
              onClick={() => void gamePublishActions.portWechatGame(session.artifactId)}
            >
              <RemixIcon name="refresh-line" size={13} />
              <span>{t('Port again')}</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="om-gp-pkg-body">
          <p className="om-gp-step-desc">
            {t('A WeChat Mini Game cannot run a web page directly. The Agent rewrites the game into a version Mini Games can run; the gameplay and look stay the same.')}
          </p>
          {wechat?.actionError && (
            <div className="om-gp-error-card" role="alert">
              <p className="om-gp-error-card-detail">{t(wechat.actionError)}</p>
            </div>
          )}
          <Button
            variant="plain"
            type="button"
            className="om-gp-primary om-gp-btn-full"
            onClick={() => void gamePublishActions.portWechatGame(session.artifactId)}
          >
            {t('Port to Mini Game')}
          </Button>
        </div>
      )}
    </>
  );
}

/** Step 3: Real WeChat preview QR code generated via local miniprogram-ci. */
function WechatPreviewCard({ session, status }: {
  session: GamePublishSession;
  status: WechatPublishStatus;
}) {
  const { t } = useI18n();
  const wechat = session.wechat;
  const creating = wechat?.busyAction === 'preview';

  return (
    <>
      <div className="om-gp-step-head">
        <strong>{t('Scan the preview code')}</strong>
      </div>

      {creating ? (
        <div className="om-gp-pkg-building" role="status">
          <RemixIcon name="loader-4-line" size={16} className="om-gp-spin" />
          <span>{t('WeChat is creating the preview code')}</span>
        </div>
      ) : status.preview ? (
        <div className="om-gp-pkg-body">
          <figure className="om-gp-wx-qr-card">
            <img
              src={`${status.preview.qrcodeUrl}?t=${encodeURIComponent(status.preview.createdAt)}`}
              alt={t('WeChat preview code')}
              width={176}
              height={176}
            />
            <figcaption className="om-gp-step-note">
              {t('Only administrators, developers and testers can open it. It expires.')}
            </figcaption>
          </figure>
          <div className="om-gp-step-actions">
            <Button
              variant="plain"
              type="button"
              className="om-gp-primary om-gp-btn-full"
              onClick={() => gamePublishActions.setWechatStep(session.artifactId, 3)}
            >
              {t('Continue to next step')}
            </Button>
            <Button
              variant="plain"
              type="button"
              className="om-gp-help-btn"
              onClick={() => void gamePublishActions.createWechatPreview(session.artifactId)}
            >
              <RemixIcon name="refresh-line" size={13} />
              <span>{t('Create the preview code')}</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="om-gp-pkg-body">
          <p className="om-gp-step-desc">
            {t('Scan the code with WeChat and play the game')}
          </p>
          {wechat?.actionError && (
            <div className="om-gp-error-card" role="alert">
              <p className="om-gp-error-card-detail">{t('WeChat said: {message}', { message: wechat.actionError })}</p>
            </div>
          )}
          <div className="om-gp-step-actions">
            <Button
              variant="plain"
              type="button"
              className="om-gp-primary om-gp-btn-full"
              onClick={() => void gamePublishActions.createWechatPreview(session.artifactId)}
            >
              {t('Create the preview code')}
            </Button>
            <Button
              variant="plain"
              type="button"
              className="om-gp-help-btn"
              onClick={() => gamePublishActions.setWechatStep(session.artifactId, 3)}
            >
              {t('Skip preview, go to upload')}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

/** Step 4: Upload development version + trial setup + collapsible optional going-live checklist. */
function WechatUploadCard({ session, status, byKey }: {
  session: GamePublishSession;
  status: WechatPublishStatus;
  byKey: Map<WechatStepKey, WechatPublishStatus['steps'][number]>;
}) {
  const { t } = useI18n();
  const wechat = session.wechat;
  const uploaded = status.upload?.state === 'done';
  const uploadUnknown = status.upload?.state === 'unknown';
  const [uploadAgain, setUploadAgain] = useState(false);
  const [version, setVersion] = useState(status.nextVersion ?? '1.0.0');
  const [desc, setDesc] = useState(`${session.gameTitle} update`);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (status.nextVersion) setVersion(status.nextVersion);
  }, [status.nextVersion]);

  const uploading = wechat?.busyAction === 'upload';
  const confirming = wechat?.busyAction === 'confirm';
  const testersDone = byKey.get('testers')?.status === 'done';
  const goLiveDone = GOING_LIVE_ITEMS.filter(item => byKey.get(item.key)?.status === 'done').length;
  const showForm = !uploaded || uploadAgain;

  const handleUpload = async () => {
    const cleanVersion = version.trim();
    if (!VERSION_PATTERN.test(cleanVersion)) {
      setLocalError(t('Use a version like 1.0.0.'));
      return;
    }
    setLocalError(null);
    const ok = await gamePublishActions.uploadWechatVersion(session.artifactId, cleanVersion, desc.trim() || 'OpenDesign upload');
    if (ok) setUploadAgain(false);
  };

  if (uploadUnknown && status.upload) {
    return (
      <>
        <div className="om-gp-step-head">
          <strong>{t('Check in WeChat')}</strong>
        </div>
        <div className="om-gp-error-card" role="alert">
          <p className="om-gp-error-card-detail">
            {t('WeChat did not answer in time for version {version}. Check Version management → Development versions in the WeChat console.', { version: status.upload.version })}
          </p>
        </div>
        <div className="om-gp-step-actions">
          <a className="om-gp-primary om-gp-btn-full" href={WECHAT_CONSOLE_HREF} target="_blank" rel="noopener noreferrer">
            <span>{t('Open WeChat console')}</span>
            <RemixIcon name="external-link-line" size={14} />
          </a>
          <Button
            variant="plain"
            type="button"
            className="om-gp-secondary om-gp-btn-full"
            disabled={confirming}
            onClick={() => void gamePublishActions.confirmWechatUpload(session.artifactId, true)}
          >
            {t('Version {version} is there', { version: status.upload.version })}
          </Button>
          <Button
            variant="plain"
            type="button"
            className="om-gp-help-btn"
            disabled={confirming}
            onClick={() => void gamePublishActions.confirmWechatUpload(session.artifactId, false)}
          >
            {t('Not there, upload again')}
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="om-gp-step-head">
        <strong>{showForm ? t('Upload a version') : t('Trial version and testers')}</strong>
      </div>

      {showForm ? (
        <div className="om-gp-pkg-body">
          <label className="om-gp-field">
            <span className="om-gp-field-label">{t('Version')}</span>
            <input
              className="om-gp-input"
              value={version}
              placeholder="1.0.0"
              onChange={event => {
                setVersion(event.target.value);
                setLocalError(null);
              }}
            />
          </label>
          <label className="om-gp-field">
            <span className="om-gp-field-label">{t('Description')}</span>
            <input
              className="om-gp-input"
              value={desc}
              maxLength={200}
              onChange={event => setDesc(event.target.value)}
            />
          </label>
          {(localError || wechat?.actionError) && (
            <div className="om-gp-error-card" role="alert">
              <p className="om-gp-error-card-detail">{localError || t('WeChat said: {message}', { message: wechat?.actionError ?? '' })}</p>
            </div>
          )}
          <div className="om-gp-step-actions">
            <Button
              variant="plain"
              type="button"
              className="om-gp-primary om-gp-btn-full"
              disabled={uploading}
              onClick={() => void handleUpload()}
            >
              {uploading && <RemixIcon name="loader-4-line" size={14} className="om-gp-spin" />}
              <span>{uploading ? t('Uploading to WeChat') : t('Upload version {version}', { version: version.trim() || '1.0.0' })}</span>
            </Button>
            {uploaded && (
              <Button variant="plain" type="button" className="om-gp-help-btn" onClick={() => setUploadAgain(false)}>
                {t('Back to uploaded version')}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="om-gp-pkg-body">
          <div className="om-gp-surface-row" data-state="done">
            <RemixIcon name="checkbox-circle-fill" size={14} className="om-gp-file-ok" />
            <span className="om-gp-surface-row-label">
              {t('WeChat accepted version {version}', { version: status.uploadedVersion ?? status.upload?.version ?? '1.0.0' })}
            </span>
          </div>

          <ol className="om-gp-step-todo">
            <li>{t('Open the WeChat console and go to Management, then Version management')}</li>
            <li>{t('Set this upload as the trial version and add testers under Member management')}</li>
          </ol>

          <div className="om-gp-step-actions">
            <a className="om-gp-primary om-gp-btn-full" href={WECHAT_CONSOLE_HREF} target="_blank" rel="noopener noreferrer">
              <span>{t('Open WeChat console')}</span>
              <RemixIcon name="external-link-line" size={14} />
            </a>
            {!testersDone ? (
              <Button
                variant="plain"
                type="button"
                className="om-gp-secondary om-gp-btn-full"
                disabled={confirming}
                onClick={() => void gamePublishActions.confirmWechatStep(session.artifactId, 'testers')}
              >
                {t('I set it as the trial version')}
              </Button>
            ) : (
              <div className="om-gp-surface-row" data-state="done">
                <RemixIcon name="checkbox-circle-fill" size={14} className="om-gp-file-ok" />
                <span className="om-gp-surface-row-label">{t('Main steps done. Testers can play it now')}</span>
              </div>
            )}
            <Button variant="plain" type="button" className="om-gp-help-btn" onClick={() => setUploadAgain(true)}>
              {t('Upload a new version')}
            </Button>
          </div>

          <details className="om-gp-wx-golive">
            <summary>
              <span>{t('Going live (optional)')}</span>
              <span className="om-gp-wx-golive-count">{goLiveDone}/{GOING_LIVE_ITEMS.length}</span>
            </summary>
            <ul className="om-gp-wx-golive-list">
              {GOING_LIVE_ITEMS.map(item => {
                const itemDone = byKey.get(item.key)?.status === 'done';
                return (
                  <li key={item.key} className="om-gp-wx-golive-item" data-done={itemDone || undefined}>
                    <div className="om-gp-wx-golive-copy">
                      <strong>{t(item.label)}</strong>
                      <span>{t(item.hint)}</span>
                    </div>
                    {itemDone ? (
                      <RemixIcon name="checkbox-circle-fill" size={15} className="om-gp-file-ok" />
                    ) : (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-gp-secondary om-gp-btn-sm"
                        disabled={confirming}
                        onClick={() => void gamePublishActions.confirmWechatStep(session.artifactId, item.key)}
                      >
                        {t('Done')}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </details>
        </div>
      )}
    </>
  );
}

/**
 * A published OpenDesign link as two actions, Open (new tab) and Copy link (the full URL). The URL itself is never
 * shown as text.
 */
export function CompactLink({ url, onNotify }: { url: string; onNotify?: (message: string, tone?: 'info' | 'error') => void }) {
  const { t } = useI18n();
  const full = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  return (
    <span className="om-gp-compact-link">
      <span className="om-gp-compact-link-row">
        <a className="om-gp-text-btn" href={full} target="_blank" rel="noopener noreferrer">{t('Open')}</a>
        <Button variant="plain" type="button" className="om-gp-text-btn" onClick={() => void copyGamePublishLink(full, onNotify, t)}>{t('Copy link')}</Button>
      </span>
    </span>
  );
}

/** QR code for the OpenDesign game link. */
export function LinkQr({ url, size = 132 }: { url: string; size?: number }) {
  const { t } = useI18n();
  const src = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(url);
    code.make();
    return code.createDataURL(4, 8);
  }, [url]);
  return (
    <figure className="om-gp-qr-real" style={{ width: size }}>
      <img src={src} alt={t('QR code for the game link')} width={size} height={size} />
      <figcaption className="om-gp-muted">{t('Scan with WeChat to open the game in WeChat')}</figcaption>
    </figure>
  );
}

/** Retained as a no-op export for callers; WeChat controls now live inside the right-hand publish panel. */
export function WechatInlineControls(_props: { session: GamePublishSession }) {
  return null;
}
