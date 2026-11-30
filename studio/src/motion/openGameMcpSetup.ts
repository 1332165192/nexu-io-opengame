import type { IntegrationHost, IntegrationInfo } from '../../../shared/integration';
import { OPENGAME_GITHUB_REPOSITORY } from './githubRepository';

export const openGameSetupGuideUrl = `${OPENGAME_GITHUB_REPOSITORY}/blob/main/docs/opengame-setup.md`;

export function openGameSetupPrompt(
  info: IntegrationInfo | null,
  host: IntegrationHost,
  agent: string,
  locale: 'zh-CN' | 'en',
  { forCreation = false }: { forCreation?: boolean } = {},
) {
  const deployment = info?.deployment?.type === 'docker' ? info.previewUrl : null;
  const configHost = host === 'chatgpt' ? 'mcp' : host;
  const configUrl = deployment ? `${deployment}/connect/config?host=${configHost}` : null;
  if (locale === 'zh-CN') {
    return [
      `请在 ${agent} 中接入 OpenGame。`,
      `按 OpenGame 官方指南操作：${openGameSetupGuideUrl}`,
      '先在当前 Agent 的作用域安装或确认官方 opengame Skill，再配置 MCP。已有安装优先复用，保留项目、凭据和其他 MCP 服务。',
      configUrl
        ? `当前工作区在 Docker 中运行。使用 ${configUrl} 的配置连接现有容器，保留容器及工作区。`
        : '按指南启动 Studio，使用启动结果返回的实际地址。配置本机 stdio MCP 时，让 Studio 和 MCP 使用同一个数据目录。',
      '重新加载当前 Agent 的连接，确认能发现 openmotion_game_* 工具并核对工作区。',
      forCreation ? '连接验证成功后，继续处理下面的创作需求。' : '连接验证成功后，打开游戏工作室并等待我的创作需求。',
    ].join('\n');
  }
  return [
    `Connect OpenGame in ${agent}.`,
    `Follow the official OpenGame setup guide: ${openGameSetupGuideUrl}`,
    'Install or verify the official opengame Skill in this Agent’s scope before configuring MCP. Reuse any existing installation and preserve projects, credentials, and other MCP servers.',
    configUrl
      ? `The current workspace runs in Docker. Use the configuration from ${configUrl} to connect to the existing container and preserve its workspace.`
      : 'Start Studio following the guide and use the URL returned at startup. Configure local stdio MCP with the same data directory as Studio.',
    'Reload the current Agent connection, confirm that it discovers openmotion_game_* tools, and verify the workspace.',
    forCreation ? 'After verifying the connection, continue with the creative request below.' : 'After verifying the connection, open Game Studio and wait for my creative brief.',
  ].join('\n');
}
