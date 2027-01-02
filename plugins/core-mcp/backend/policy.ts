import type { CoreConfig } from '@prismgate/core-contracts';

export type McpToolPolicy = {
  enabled: boolean;
  exposeImage: boolean;
  exposeVideo: boolean;
  exposeAudio: boolean;
  categories: {
    image: boolean;
    video: boolean;
    audio: boolean;
  };
  disabledTools: string[];
};

const MCP_CATEGORY_TOOL_MAP = {
  image: ['generate_image'],
  video: ['generate_video'],
  audio: ['generate_music', 'text_to_speech', 'transcribe_audio'],
} as const;

export function resolveMcpPolicy(enabled: boolean, config: CoreConfig): McpToolPolicy {
  const exposeImage = config.exposeImage !== false;
  const exposeVideo = config.exposeVideo !== false;
  const exposeAudio = config.exposeAudio !== false;
  const disabledTools: string[] = [];
  if (!exposeImage) disabledTools.push(...MCP_CATEGORY_TOOL_MAP.image);
  if (!exposeVideo) disabledTools.push(...MCP_CATEGORY_TOOL_MAP.video);
  if (!exposeAudio) disabledTools.push(...MCP_CATEGORY_TOOL_MAP.audio);
  return {
    enabled,
    exposeImage,
    exposeVideo,
    exposeAudio,
    categories: {
      image: exposeImage,
      video: exposeVideo,
      audio: exposeAudio,
    },
    disabledTools,
  };
}

export function filterMcpTools<T extends { name: string }>(
  allTools: readonly T[],
  policy: McpToolPolicy,
): T[] {
  const disabledSet = new Set(policy.disabledTools);
  return allTools.filter((t) => !disabledSet.has(t.name));
}
