/**
 * Stateless Turn 1 Creative Alignment Choice Card rendered at the bottom of an
 * assistant message in `creative-align` track. Uses borderless tonal surfaces
 * and shared ODUI Button primitives with zero native <button> elements.
 */
import { Button } from 'open-design-ui/button';
import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_CHOICE_CARD_ACTION_LABEL,
  DEFAULT_CONCEPT_ART_LABEL,
  resolveChoiceCardDefaultSelections,
  summarizeChoiceCardSelections,
  type SuperAgentChoiceCard,
  type SuperAgentChoiceCardResponse,
  type SuperAgentChoiceCardSubmission,
} from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { Check, CheckCircleIcon, Palette, Sparkle } from '../icons/RemixIcons';
import './choiceCard.css';

export type SuperAgentChoiceCardSubmit = {
  text: string;
  response: SuperAgentChoiceCardResponse;
};

export interface ChoiceCardProps {
  card: SuperAgentChoiceCard;
  isLatestTurn: boolean;
  disabled?: boolean;
  onSubmit?: (submission: SuperAgentChoiceCardSubmit) => Promise<boolean> | boolean;
}

export function ChoiceCard({
  card,
  isLatestTurn,
  disabled = false,
  onSubmit,
}: ChoiceCardProps) {
  const { t } = useI18n();
  const [selections, setSelections] = useState<Record<string, string[]>>(() =>
    resolveChoiceCardDefaultSelections(card),
  );
  // Strictly opt-in: concept art generation always starts unchecked.
  const [generateConceptArt, setGenerateConceptArt] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [localSubmitted, setLocalSubmitted] = useState<SuperAgentChoiceCardSubmission | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    setSelections(resolveChoiceCardDefaultSelections(card));
    setGenerateConceptArt(false);
    setSubmitting(false);
    setLocalSubmitted(null);
    submittingRef.current = false;
  }, [card.id]);

  const resolvedSubmission = card.submitted ?? localSubmitted;
  const conceptArtVisible = card.conceptArtOption?.enabled === true;

  if (resolvedSubmission) {
    const summaryParts = summarizeChoiceCardSelections(card, resolvedSubmission.selections)
      .map(item => `${item.groupLabel}: ${item.optionLabels.join(', ')}`);
    if (resolvedSubmission.generateConceptArt) {
      summaryParts.push(t('Concept art anchor'));
    }
    return (
      <div
        className="om-sa-choice-resolved"
        data-choice-card-resolved="true"
        data-choice-card-id={card.id}
        role="status"
      >
        <span className="om-sa-choice-resolved-icon" aria-hidden="true">
          <CheckCircleIcon size={15} />
        </span>
        <div className="om-sa-choice-resolved-body">
          <span className="om-sa-choice-resolved-status">
            {resolvedSubmission.usedDefaults ? t('Started with defaults') : t('Direction confirmed')}
          </span>
          {summaryParts.length > 0 && (
            <span className="om-sa-choice-resolved-summary">{summaryParts.join(' · ')}</span>
          )}
        </div>
      </div>
    );
  }

  if (!isLatestTurn) {
    return (
      <div
        className="om-sa-choice-resolved"
        data-choice-card-resolved="true"
        data-superseded="true"
        data-choice-card-id={card.id}
      >
        <span className="om-sa-choice-resolved-icon" aria-hidden="true">
          <Sparkle size={14} />
        </span>
        <div className="om-sa-choice-resolved-body">
          <span className="om-sa-choice-resolved-status">{card.title}</span>
          <span className="om-sa-choice-resolved-summary">{t('Skipped — continued in chat')}</span>
        </div>
      </div>
    );
  }

  const isLocked = disabled || submitting || !onSubmit;

  const handleToggleOption = (groupId: string, optionId: string, mode: 'single' | 'multi') => {
    if (isLocked) return;
    setSelections(prev => {
      const current = prev[groupId] ?? [];
      if (mode === 'single') {
        if (current.length === 1 && current[0] === optionId) return prev;
        return { ...prev, [groupId]: [optionId] };
      }
      const exists = current.includes(optionId);
      return {
        ...prev,
        [groupId]: exists ? current.filter(id => id !== optionId) : [...current, optionId],
      };
    });
  };

  const handleSubmit = async (useDefaults: boolean) => {
    if (isLocked || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);

    const chosenSelections = useDefaults ? resolveChoiceCardDefaultSelections(card) : selections;
    const chosenConceptArt = useDefaults ? false : (conceptArtVisible && generateConceptArt);
    const summaryItems = summarizeChoiceCardSelections(card, chosenSelections);
    const header = useDefaults ? t('Start with defaults:') : t('Proceed with these choices:');
    const lines = [
      header,
      ...summaryItems.map(item => `- ${item.groupLabel}: ${item.optionLabels.join(', ')}`),
      ...(chosenConceptArt
        ? [`- ${t('Generate 1 concept art style anchor first, then reuse it as the visual reference.')}`]
        : []),
    ];
    const messageText = lines.join('\n');
    const response: SuperAgentChoiceCardResponse = {
      cardId: card.id,
      selections: chosenSelections,
      generateConceptArt: chosenConceptArt,
      usedDefaults: useDefaults,
    };

    try {
      const ok = await onSubmit({ text: messageText, response });
      if (ok !== false) {
        setLocalSubmitted({
          selections: chosenSelections,
          generateConceptArt: chosenConceptArt,
          usedDefaults: useDefaults,
          submittedAt: Date.now(),
        });
      } else {
        submittingRef.current = false;
      }
    } catch {
      submittingRef.current = false;
    } finally {
      setSubmitting(false);
    }
  };

  const defaultButtonLabel = card.defaultActionLabel === DEFAULT_CHOICE_CARD_ACTION_LABEL
    ? t('Start with defaults')
    : card.defaultActionLabel;
  const confirmButtonLabel = card.confirmActionLabel || t('Confirm & start');
  const conceptLabel = card.conceptArtOption?.label === DEFAULT_CONCEPT_ART_LABEL
    ? t('Generate 1 concept art anchor first')
    : (card.conceptArtOption?.label || t('Generate 1 concept art anchor first'));

  return (
    <section
      className="om-sa-choice-card"
      data-choice-card-active="true"
      data-choice-card-id={card.id}
      aria-label={card.title || t('Creative direction choices')}
    >
      <div className="om-sa-choice-head">
        <div className="om-sa-choice-title">
          <Sparkle size={14} className="om-sa-choice-title-icon" aria-hidden="true" />
          <span>{card.title}</span>
        </div>
        {card.subtitle && <p className="om-sa-choice-subtitle">{card.subtitle}</p>}
      </div>

      <div className="om-sa-choice-groups">
        {card.groups.map(group => {
          const picked = selections[group.id] ?? group.defaultOptionIds;
          const isSingle = group.selectionMode === 'single';
          return (
            <div
              key={group.id}
              className="om-sa-choice-group"
              role={isSingle ? 'radiogroup' : 'group'}
              aria-label={group.label}
            >
              <div className="om-sa-choice-group-head">
                <span className="om-sa-choice-group-label">{group.label}</span>
                {!isSingle && <span className="om-sa-choice-group-hint">{t('Multi-select')}</span>}
              </div>
              <div className="om-sa-choice-options">
                {group.options.map(option => {
                  const isSelected = picked.includes(option.id);
                  return (
                    <Button
                      key={option.id}
                      variant="plain"
                      type="button"
                      role={isSingle ? 'radio' : 'checkbox'}
                      aria-checked={isSelected}
                      disabled={isLocked}
                      className="om-sa-choice-option"
                      data-selected={isSelected ? 'true' : undefined}
                      data-choice-option-id={option.id}
                      onClick={() => handleToggleOption(group.id, option.id, group.selectionMode)}
                    >
                      <span
                        className="om-sa-choice-option-check"
                        data-mode={group.selectionMode}
                        aria-hidden="true"
                      >
                        {isSelected ? <Check size={10} /> : null}
                      </span>
                      <span className="om-sa-choice-option-copy">
                        <span className="om-sa-choice-option-label">{option.label}</span>
                        {option.description && (
                          <span className="om-sa-choice-option-desc">{option.description}</span>
                        )}
                      </span>
                    </Button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {conceptArtVisible && (
        <Button
          variant="plain"
          type="button"
          role="switch"
          aria-checked={generateConceptArt}
          disabled={isLocked}
          className="om-sa-choice-concept-toggle"
          data-checked={generateConceptArt ? 'true' : undefined}
          data-choice-concept-art="true"
          onClick={() => {
            if (!isLocked) setGenerateConceptArt(prev => !prev);
          }}
        >
          <span className="om-sa-choice-concept-left">
            <Palette size={14} className="om-sa-choice-concept-icon" aria-hidden="true" />
            <span className="om-sa-choice-concept-copy">
              <span className="om-sa-choice-concept-label">{conceptLabel}</span>
              <span className="om-sa-choice-concept-desc">
                {card.conceptArtOption?.description || t('Creates one style-anchor image before generating other visuals.')}
              </span>
            </span>
          </span>
          <span className="om-sa-choice-switch-pill" aria-hidden="true">
            {generateConceptArt ? t('On') : t('Off')}
          </span>
        </Button>
      )}

      <div className="om-sa-choice-foot">
        <Button
          variant="plain"
          type="button"
          className="om-sa-choice-btn-tonal"
          disabled={isLocked}
          data-choice-action="defaults"
          onClick={() => void handleSubmit(true)}
        >
          {defaultButtonLabel}
        </Button>
        <Button
          variant="plain"
          type="button"
          className="om-sa-choice-btn-primary"
          disabled={isLocked}
          data-choice-action="confirm"
          onClick={() => void handleSubmit(false)}
        >
          {confirmButtonLabel}
        </Button>
      </div>
    </section>
  );
}
