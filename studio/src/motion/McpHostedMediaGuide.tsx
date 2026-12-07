import { Button } from 'open-design-ui/button';
import { useState, type ReactNode } from 'react';
import { externalMediaTools } from '../../../shared/external-media-mcp';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';

const starters = [
  { tool: 'openmotion_media_use', title: 'Find image models', prompt: 'List the image models available in my workspace.' },
  { tool: 'openmotion_assets_use', title: 'Create a game cover', prompt: 'Generate a cover image for a cozy farming game and save it to my workspace Assets.' },
];

export function McpHostedMediaSteps({ agent, children, tools, enabled, onCopy }: {
  agent: string;
  children: ReactNode;
  tools: Set<string>;
  enabled: boolean;
  onCopy: (text: string, tool: string) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const [fallback, setFallback] = useState<string | null>(null);

  return (
    <ol className="om-mcp-media-steps">
      <li>
        <h2><span className="om-mcp-step-number" aria-hidden="true">1</span>{t('Connect your Agent')}</h2>
        {children}
      </li>
      <li>
        <h2><span className="om-mcp-step-number" aria-hidden="true">2</span>{t('Start creating in {agent}', { agent })}</h2>
        <div className="om-mcp-media-starters">
          {starters.map(({ tool, title, prompt }) => (
            <Button type="button" variant="plain" className="om-mcp-stage-step om-mcp-media-starter" key={tool}
              disabled={!enabled || !tools.has(tool)} title={t('Copy example prompt')}
              onClick={async () => {
                const text = t(prompt);
                setFallback(await onCopy(text, tool) ? null : text);
              }}>
              <span className="om-mcp-stage-step-head">{t(title)}<RemixIcon name="file-copy-line" size={16} aria-hidden="true" /></span>
              <span className="om-mcp-stage-step-desc">{t(prompt)}</span>
            </Button>
          ))}
        </div>
        {fallback && <textarea className="om-field w-full" aria-label={t('Creation instruction')} rows={3} readOnly value={fallback} onFocus={event => event.currentTarget.select()} />}
      </li>
    </ol>
  );
}

export function McpHostedMediaFaq({ tools, onOpen }: { tools: Set<string>; onOpen: (index: number) => void }) {
  const { t } = useI18n();
  const publishedTools = externalMediaTools.filter(tool => tools.has(tool.name));
  return (
    <section id="mcp-faq" className="om-mcp-content om-mcp-section om-mcp-media-faq" aria-labelledby="mcp-faq-heading">
      <div className="om-mcp-faq-layout">
        <h2 id="mcp-faq-heading">{t('Frequently asked questions')}</h2>
        <div className="om-mcp-faq-acc-list">
          <details className="om-mcp-faq-acc" open>
            <summary onClick={event => { if (!event.currentTarget.closest('details')?.open) onOpen(1); }}>{t('What can my Agent do here?')}<RemixIcon name="arrow-down-s-line" size={18} aria-hidden="true" /></summary>
            <p className="om-mcp-faq-ans">{t('Your Agent can find image, video, and audio models, generate media, and check or retrieve saved results in Assets.')}</p>
          </details>
          <details className="om-mcp-faq-acc" onToggle={event => { if (event.currentTarget.open) onOpen(2); }}>
            <summary>{t('What if my Agent cannot connect?')}<RemixIcon name="arrow-down-s-line" size={18} aria-hidden="true" /></summary>
            <p className="om-mcp-faq-ans">{t('Check the MCP address, sign in to the correct workspace with OAuth or a personal access token, then reconnect your client.')}</p>
          </details>
          {publishedTools.length > 0 && (
            <details className="om-mcp-faq-acc" onToggle={event => { if (event.currentTarget.open) onOpen(3); }}>
              <summary>{t('Tools exposed by this installation')}<RemixIcon name="arrow-down-s-line" size={18} aria-hidden="true" /></summary>
              <dl className="om-mcp-media-tools">
                {publishedTools.map(tool => (
                  <div key={tool.name}><dt><code>{tool.name}</code></dt><dd>{tool.actions.join(' · ')}</dd></div>
                ))}
              </dl>
            </details>
          )}
        </div>
      </div>
    </section>
  );
}
