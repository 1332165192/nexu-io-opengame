// @vitest-environment happy-dom
// OPEND-6425: header project rename captures the starting persisted title on focus,
// sends expectedTitle on blur, and exits editing on conflict so the refreshed cloud
// title is shown instead of silently overwriting on a later blur.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { WorkspaceChromeContext, type WorkspaceChrome } from './WorkspaceChromeContext';
import { WorkspaceProject } from './WorkspaceProject';
import type { SavedProject } from './useWorkspace';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => { root!.unmount(); });
  root = null;
  container?.remove();
  container = null;
});

function changeInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('WorkspaceProject header rename conflict protection (OPEND-6425)', () => {
  it('captures persistedTitle on focus and exits editing on conflict so refreshed cloud title is displayed', async () => {
    const rename = vi.fn();
    let setTitleOnWorkspace!: (title: string) => void;

    function Harness() {
      const [project, setProject] = useState<SavedProject>({
        id: 'proj-1',
        title: 'Displayed V1',
        persistedTitle: 'Server V1',
      });
      setTitleOnWorkspace = (title: string) => setProject({ id: 'proj-1', title });
      const chrome = {
        workspace: {
          projects: [project],
          status: { projectId: 'proj-1', projectTitle: project.title, revision: 'r1', exportJob: null },
          busy: false,
          rename,
        },
        switchingDisabled: false,
      } as unknown as WorkspaceChrome;
      return (
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <WorkspaceProject />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>
      );
    }

    rename.mockImplementationOnce(async (_id: string, _title: string, options?: { onConflict?: () => void }) => {
      setTitleOnWorkspace('Cloud V2');
      options?.onConflict?.();
      return false;
    });

    act(() => { root!.render(<Harness />); });
    const input = container!.querySelector<HTMLInputElement>('input.motion-project-name-input')!;
    expect(input.value).toBe('Displayed V1');

    act(() => { input.focus(); });
    act(() => { changeInput(input, 'Local Draft A'); });
    expect(input.value).toBe('Local Draft A');

    await act(async () => { input.blur(); });

    expect(rename).toHaveBeenCalledWith('proj-1', 'Local Draft A', expect.objectContaining({
      expectedTitle: 'Server V1',
      onConflict: expect.any(Function),
    }));
    // Exited editing on conflict and shows the refreshed cloud title.
    expect(input.value).toBe('Cloud V2');
  });

  it('keeps user draft in editing mode when rename fails for a non-conflict reason', async () => {
    const rename = vi.fn(async () => false);
    const chrome = {
      workspace: {
        projects: [{ id: 'proj-1', title: 'Server V1' }],
        status: { projectId: 'proj-1', projectTitle: 'Server V1', revision: 'r1', exportJob: null },
        busy: false,
        rename,
      },
      switchingDisabled: false,
    } as unknown as WorkspaceChrome;

    act(() => {
      root!.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <WorkspaceProject />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });

    const input = container!.querySelector<HTMLInputElement>('input.motion-project-name-input')!;
    act(() => { input.focus(); });
    act(() => { changeInput(input, 'Offline Draft'); });
    await act(async () => { input.blur(); });

    expect(rename).toHaveBeenCalledTimes(1);
    expect(input.value).toBe('Offline Draft');
  });
});

describe('WorkspaceProject active-turn soft lock (OPEND-6424)', () => {
  it('locks header title editing while activeAgentTurn is active and unlocks cleanly when it clears', async () => {
    const rename = vi.fn(async () => true);
    let setTurn!: (turn: { chatId: string; state: 'running' | 'waiting' } | null) => void;
    let setTitleOnWorkspace!: (title: string) => void;

    function Harness() {
      const [project, setProject] = useState<SavedProject>({ id: 'proj-1', title: 'V7 Motion' });
      const [activeAgentTurn, setActiveAgentTurn] = useState<{ chatId: string; state: 'running' | 'waiting' } | null>(null);
      setTurn = setActiveAgentTurn;
      setTitleOnWorkspace = (title: string) => setProject({ id: 'proj-1', title });
      const chrome = {
        workspace: {
          projects: [project],
          status: { projectId: 'proj-1', projectTitle: project.title, revision: 'r7', exportJob: null, activeAgentTurn },
          busy: false,
          rename,
        },
        switchingDisabled: false,
      } as unknown as WorkspaceChrome;
      return (
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <WorkspaceProject />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>
      );
    }

    act(() => { root!.render(<Harness />); });
    const input = container!.querySelector<HTMLInputElement>('input.motion-project-name-input')!;
    expect(input.disabled).toBe(false);

    // Start editing, then another window launches a Super Agent turn on the same project.
    act(() => { input.focus(); });
    act(() => { changeInput(input, 'Unsaved Local Title'); });
    expect(input.value).toBe('Unsaved Local Title');

    act(() => { setTurn({ chatId: 'chat-1', state: 'running' }); });
    expect(input.disabled).toBe(true);
    expect(container!.querySelector('.motion-project-control')?.getAttribute('data-agent-locked')).toBe('true');
    // Inline edit exited cleanly and reverted to the server title instead of committing on blur.
    expect(input.value).toBe('V7 Motion');
    await act(async () => { input.blur(); });
    expect(rename).not.toHaveBeenCalled();

    // Turn finishes (idle/failed/cancelled) and project refreshes to V8 -> input unlocks and saves cleanly.
    act(() => {
      setTitleOnWorkspace('V8 Motion');
      setTurn(null);
    });
    expect(input.disabled).toBe(false);
    expect(container!.querySelector('.motion-project-control')?.getAttribute('data-agent-locked')).toBeNull();
    expect(input.value).toBe('V8 Motion');

    act(() => { input.focus(); });
    act(() => { changeInput(input, 'V8 Renamed'); });
    await act(async () => { input.blur(); });
    expect(rename).toHaveBeenCalledWith('proj-1', 'V8 Renamed', expect.objectContaining({
      expectedTitle: 'V8 Motion',
      onConflict: expect.any(Function),
    }));
  });
});
