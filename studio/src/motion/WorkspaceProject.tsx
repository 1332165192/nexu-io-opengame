import { Tooltip } from "../components/ui/Tooltip";
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n/I18n';
import { useWorkspaceChrome } from './WorkspaceFrame';
import { reportEdit } from './editorTracking';

export function WorkspaceProject() {
  const { t } = useI18n();
  const { workspace, switchingDisabled } = useWorkspaceChrome();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const project = workspace.projects.find(item => item.id === workspace.status?.projectId);
  const agentLocked = Boolean(
    workspace.status?.activeAgentTurn && (!project || workspace.status.projectId === project.id),
  );
  const inputRef = useRef<HTMLInputElement | null>(null);
  const editingRef = useRef(false);
  const savingRef = useRef(false);
  const expectedTitleRef = useRef<string | undefined>(undefined);
  const displayedTitle = editing ? title : project?.title || '';
  const finishEditing = () => { editingRef.current = false; expectedTitleRef.current = undefined; setEditing(false); };
  useEffect(() => {
    if (agentLocked) {
      if (editingRef.current) finishEditing();
      if (document.activeElement === inputRef.current) inputRef.current?.blur();
    }
  }, [agentLocked]);
  const saveTitle = async () => {
    if (!editingRef.current || savingRef.current) return;
    if (agentLocked) { finishEditing(); return; }
    const nextTitle = title.trim() || t('Untitled');
    if (!project || nextTitle === project.title) { finishEditing(); return; }
    savingRef.current = true;
    try {
      // The committed rename, not each keystroke; the title itself is never reported.
      const renamed = Boolean(await workspace.rename(project.id, nextTitle, {
        expectedTitle: expectedTitleRef.current ?? project.persistedTitle ?? project.title,
        onConflict: finishEditing,
      }));
      reportEdit('project_rename', 'header', renamed, project.id);
      if (renamed) finishEditing();
    }
    finally { savingRef.current = false; }
  };
  const tooltipLabel = agentLocked
    ? t('Super Agent is updating this project. Wait for the run to finish before renaming.')
    : project?.title || t('Untitled');
  return <span className="motion-project-control om-app-project-title" data-agent-locked={agentLocked ? 'true' : undefined}>
    <span className="motion-project-name-measure" aria-hidden="true">{displayedTitle || t(project ? 'Untitled' : 'Connecting…')}</span>
    <Tooltip label={tooltipLabel} wrap><input
      ref={inputRef}
      className="om-inline-input motion-project-name-input"
      maxLength={100}
      aria-label={t('Project name')}
      value={displayedTitle}
      placeholder={t(project ? 'Untitled' : 'Connecting…')}
      disabled={workspace.busy || switchingDisabled || agentLocked || !project}
      onFocus={() => {
        if (editingRef.current || agentLocked) return;
        expectedTitleRef.current = project ? (project.persistedTitle ?? project.title) : undefined;
        setTitle(project?.title || '');
        editingRef.current = true;
        setEditing(true);
      }}
      onChange={event => {
        if (agentLocked) return;
        if (!editingRef.current) {
          expectedTitleRef.current = project ? (project.persistedTitle ?? project.title) : undefined;
          editingRef.current = true;
          setEditing(true);
        }
        setTitle(event.target.value);
      }}
      onBlur={() => void saveTitle()}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          event.currentTarget.blur();
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          finishEditing();
          event.currentTarget.blur();
        }
      }}
    /></Tooltip>
  </span>;
}

