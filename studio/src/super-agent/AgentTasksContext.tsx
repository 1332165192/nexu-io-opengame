import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { summarizeSuperAgentChat, type SuperAgentChat, type SuperAgentChatSummary } from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { useAgentRuntimes } from '../motion/useAgentRuntimes';
import { useLocalAgents } from '../motion/useLocalAgents';
import {
  deleteSuperAgentChat,
  getSuperAgentChat,
  listSuperAgentChats,
  peekCachedSuperAgentChatList,
  prefetchSuperAgentChat,
  updateSuperAgentChat,
} from './superAgentClient';
import { useReadTaskResults } from './useReadTaskResults';

export type AgentStatusSummary = {
  label: string;
  detail?: string;
  ready: boolean;
  count: number;
  loading?: boolean;
  localDirectAvailable?: boolean;
};

export function upsertChatSummary(list: SuperAgentChatSummary[], chat: SuperAgentChat): SuperAgentChatSummary[] {
  const next = list.filter(item => item.id !== chat.id);
  next.push(summarizeSuperAgentChat(chat));
  next.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt);
  return next;
}

export function isTaskInProgress({ state }: SuperAgentChatSummary): boolean {
  return state === 'running' || state === 'waiting';
}

export type AgentTasksContextValue = {
  conversations: SuperAgentChatSummary[];
  loading: boolean;
  refresh: () => void;
  upsertConversation: (chat: SuperAgentChat) => void;
  removeConversation: (id: string) => void;
  updateConversations: Dispatch<SetStateAction<SuperAgentChatSummary[]>>;
  togglePin: (id: string, pinned: boolean) => Promise<SuperAgentChat>;
  rename: (id: string, title: string) => Promise<SuperAgentChat>;
  remove: (id: string) => Promise<void>;
  prefetch: (id: string) => void;
  taskResultRead: (item: SuperAgentChatSummary) => boolean;
  setViewedChat: (chat: SuperAgentChat | null) => void;
  agentStatus: AgentStatusSummary;
  setAgentStatusOverride: (status: AgentStatusSummary | null) => void;
};

const AgentTasksContext = createContext<AgentTasksContextValue | null>(null);

export function useOptionalAgentTasks(): AgentTasksContextValue | null {
  return useContext(AgentTasksContext);
}

export function AgentTasksProvider({
  activeChatId,
  children,
}: {
  activeChatId: string | null;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const initialCached = peekCachedSuperAgentChatList();
  const [conversations, setConversations] = useState<SuperAgentChatSummary[]>(() => initialCached ?? []);
  const [loading, setLoading] = useState(() => !initialCached);
  const hasLoadedRef = useRef(Boolean(initialCached));
  const [viewedChat, setViewedChatState] = useState<SuperAgentChat | null>(null);
  const [agentStatusOverride, setAgentStatusOverrideState] = useState<AgentStatusSummary | null>(null);

  const setViewedChat = useCallback((next: SuperAgentChat | null) => {
    setViewedChatState(previous => (previous === next ? previous : next));
  }, []);

  const setAgentStatusOverride = useCallback((next: AgentStatusSummary | null) => {
    setAgentStatusOverrideState(previous => {
      if (previous === next) return previous;
      if (
        previous
        && next
        && previous.label === next.label
        && previous.detail === next.detail
        && previous.ready === next.ready
        && previous.count === next.count
        && previous.loading === next.loading
        && previous.localDirectAvailable === next.localDirectAvailable
      ) {
        return previous;
      }
      return next;
    });
  }, []);

  const { data: agentDir } = useLocalAgents();
  const { data: runtimesDir } = useAgentRuntimes();

  const refresh = useCallback(() => {
    if (!hasLoadedRef.current) setLoading(true);
    void listSuperAgentChats()
      .then(result => {
        hasLoadedRef.current = true;
        setConversations(Array.isArray(result?.conversations) ? result.conversations : []);
      })
      .catch(() => { /* Non-blocking sidebar refresh */ })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const backgroundTasks = conversations.filter(item => item.id !== activeChatId && isTaskInProgress(item));
  const hasBackgroundTask = backgroundTasks.length > 0;
  const getBackgroundTaskIds = useEffectEvent(() => backgroundTasks.map(item => item.id));

  useEffect(() => {
    if (!hasBackgroundTask) return;
    let cancelled = false;
    let timer = window.setTimeout(refreshBackgroundTasks, 2000);

    async function refreshBackgroundTasks() {
      const outcomes = await Promise.allSettled(
        getBackgroundTaskIds().map(id => getSuperAgentChat(id, { fresh: true })),
      );
      if (cancelled) return;
      const latestById = new Map<string, SuperAgentChat>();
      for (const outcome of outcomes) {
        if (outcome.status === 'fulfilled' && outcome.value?.conversation) {
          const chat = outcome.value.conversation;
          latestById.set(chat.id, chat);
        }
      }
      setConversations(previous => {
        const next = previous.map(item => {
          const latest = latestById.get(item.id);
          return isTaskInProgress(item) && latest && latest.updatedAt >= item.updatedAt && latest.state !== item.state
            ? summarizeSuperAgentChat(latest)
            : item;
        });
        return next.some((item, index) => item !== previous[index]) ? next : previous;
      });
      timer = window.setTimeout(refreshBackgroundTasks, 2000);
    }

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeChatId, hasBackgroundTask]);

  const upsertConversation = useCallback((chat: SuperAgentChat) => {
    hasLoadedRef.current = true;
    setConversations(previous => upsertChatSummary(previous, chat));
  }, []);

  const removeConversation = useCallback((id: string) => {
    setConversations(previous => previous.filter(item => item.id !== id));
  }, []);

  const togglePin = useCallback(async (id: string, pinned: boolean) => {
    const updated = await updateSuperAgentChat(id, { pinned });
    setConversations(previous => upsertChatSummary(previous, updated.conversation));
    return updated.conversation;
  }, []);

  const rename = useCallback(async (id: string, title: string) => {
    const updated = await updateSuperAgentChat(id, { title });
    setConversations(previous => upsertChatSummary(previous, updated.conversation));
    return updated.conversation;
  }, []);

  const remove = useCallback(async (id: string) => {
    await deleteSuperAgentChat(id);
    setConversations(previous => previous.filter(item => item.id !== id));
  }, []);

  const prefetch = useCallback((id: string) => {
    prefetchSuperAgentChat(id);
  }, []);

  const taskResultRead = useReadTaskResults(viewedChat);

  const computedAgentStatus = useMemo<AgentStatusSummary>(() => {
    const loaded = agentDir !== null || runtimesDir !== null;
    if (!loaded) {
      return {
        label: t('Local Agents'),
        detail: t('Checking Agent runtimes…'),
        ready: false,
        count: 0,
        loading: true,
      };
    }
    const localAgents = Array.isArray(agentDir?.agents) ? agentDir.agents : [];
    const runtimes = Array.isArray(runtimesDir?.runtimes) ? runtimesDir.runtimes : [];
    const onlineRuntimes = runtimes.filter(rt => rt.status === 'online' && rt.runnableAgentIds.length > 0);
    const defaultRuntime =
      (runtimesDir?.defaultRuntimeId ? onlineRuntimes.find(rt => rt.id === runtimesDir.defaultRuntimeId) : undefined)
      ?? onlineRuntimes[0];

    const readyAgents = defaultRuntime
      ? defaultRuntime.agents.filter(item => item.installed && item.auth !== 'signed-out')
      : localAgents.filter(item => item.installed && item.auth !== 'signed-out');

    if (readyAgents.length > 0) {
      const label = readyAgents.length <= 2
        ? readyAgents.map(a => a.label).join(' · ')
        : `${readyAgents[0].label} · +${readyAgents.length - 1}`;
      const detail = onlineRuntimes.length > 1
        ? t('{count} runtimes connected', { count: onlineRuntimes.length })
        : defaultRuntime?.kind === 'local-bridge'
          ? t('Bridge · {name}', { name: defaultRuntime.name })
          : defaultRuntime?.kind === 'remote-service'
            ? t('Hosted · {name}', { name: defaultRuntime.name })
            : t('Local Agent connected');
      return {
        label,
        detail,
        ready: true,
        count: readyAgents.length,
        loading: false,
        localDirectAvailable: runtimesDir?.localDirectAvailable ?? true,
      };
    }

    return {
      label: t('No Agent connected'),
      detail: runtimesDir && !runtimesDir.localDirectAvailable
        ? t('Connect local machine or service')
        : t('Configure Local Agent'),
      ready: false,
      count: 0,
      loading: false,
      localDirectAvailable: runtimesDir?.localDirectAvailable ?? true,
    };
  }, [agentDir, runtimesDir, t]);

  const agentStatus = agentStatusOverride ?? computedAgentStatus;

  const value = useMemo<AgentTasksContextValue>(() => ({
    conversations,
    loading,
    refresh,
    upsertConversation,
    removeConversation,
    updateConversations: setConversations,
    togglePin,
    rename,
    remove,
    prefetch,
    taskResultRead,
    setViewedChat,
    agentStatus,
    setAgentStatusOverride,
  }), [
    conversations,
    loading,
    refresh,
    upsertConversation,
    removeConversation,
    togglePin,
    rename,
    remove,
    prefetch,
    taskResultRead,
    setViewedChat,
    agentStatus,
    setAgentStatusOverride,
  ]);

  return (
    <AgentTasksContext.Provider value={value}>
      {children}
    </AgentTasksContext.Provider>
  );
}
