// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { readBuildWait, updateBuildWait, writeBuildWait } from './buildWaitStore';

const base = { chatId: 'chat-1', artifactId: 'game:g1', title: 'Fruit Catch', startedAt: 1000, phase: 'building' as const, updatedAt: 0 };

afterEach(() => {
  window.localStorage.clear();
});

describe('buildWaitStore', () => {
  it('persists the build across reads so a reload still knows about it', () => {
    writeBuildWait(base);
    expect(JSON.parse(window.localStorage.getItem('opengame.build-wait.v1')!).chatId).toBe('chat-1');
    expect(readBuildWait()).toMatchObject({ chatId: 'chat-1', phase: 'building', title: 'Fruit Catch' });
  });

  it('moves the build to ready and clears it', () => {
    writeBuildWait(base);
    updateBuildWait({ phase: 'ready', focusRequested: true });
    expect(readBuildWait()).toMatchObject({ phase: 'ready', focusRequested: true });
    writeBuildWait(null);
    expect(readBuildWait()).toBeNull();
  });

  it('ignores malformed or stale records', () => {
    window.localStorage.setItem('opengame.build-wait.v1', '{"chatId":1}');
    expect(readBuildWait()).toBeNull();
    window.localStorage.setItem('opengame.build-wait.v1', JSON.stringify({ ...base, updatedAt: Date.now() - 2 * 24 * 3600 * 1000 }));
    expect(readBuildWait()).toBeNull();
  });
});
