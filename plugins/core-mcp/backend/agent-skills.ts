import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const PRISM_SKILL_NAME = 'prismgate';
export const PRISM_SKILL_VERSION = '1.1.0';
const DEFAULT_KEY_FILE_PLACEHOLDER = '<前往「API 接入」签发子密钥并保存至本地文件后填入路径>';
const TOML_BEGIN_MARKER = '# prismgate:begin (managed by PrismGate MCP & Skills)';
const TOML_END_MARKER = '# prismgate:end';
const MANAGED_COPY_MARKER_FILE = '.prismgate-managed.json';
const DSH_MCP_PLUGIN = '@deepseek-ai/dsh-mcp-client';
const OMB_INDEX_REL = path.join('skill-state', 'imported-skills.json');

export type AgentTargetId =
  | 'claude-code'
  | 'claude-desktop'
  | 'codex'
  | 'antigravity'
  | 'gemini-cli'
  | 'opencode'
  | 'pi'
  | 'cursor'
  | 'copilot'
  | 'deepseek-harness'
  | 'droid'
  | 'qoder'
  | 'qoder-cn'
  | 'grok-cli'
  | 'zcode'
  | 'workbuddy'
  | 'workbuddy-ai'
  | 'codebuddy'
  | 'openmausbot'
  | 'trae-cn'
  | 'qwen'
  | 'kimi'
  | 'cline'
  | 'windsurf'
  | 'zed';

export type AgentSkillTargetId = AgentTargetId;

export type SkillDeliveryMode = 'symlink' | 'copy';

export type McpConfigFormat =
  | 'mcpServers'
  | 'mcpServers-stdio'
  | 'copilot'
  | 'cline'
  | 'opencode'
  | 'codex-toml'
  | 'zcode'
  | 'zed'
  | 'dsh-yaml';

export type AgentTargetDef = {
  id: AgentTargetId;
  label: string;
  description: string;
  detectPaths: (homeDir: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform) => string[];
  skillDir: ((homeDir: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform) => string | null) | null;
  skillDelivery?: 'symlink' | 'copy-only';
  skillCopyReason?: string;
  skillKind?: 'standard' | 'claude-desktop' | 'openmausbot';
  mcpConfig:
    | {
        format: McpConfigFormat;
        configPath: (homeDir: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform) => string;
        allConfigPaths?: (homeDir: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform) => string[];
        note: string;
      }
    | null;
};

function resolveAppDataDir(homeDir: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
  if (platform === 'win32') {
    const raw = env.APPDATA?.trim();
    return raw && path.isAbsolute(raw) ? path.resolve(raw) : path.join(homeDir, 'AppData', 'Roaming');
  }
  if (platform === 'darwin') {
    return path.join(homeDir, 'Library', 'Application Support');
  }
  const xdg = env.XDG_CONFIG_HOME?.trim();
  return xdg && path.isAbsolute(xdg) ? path.resolve(xdg) : path.join(homeDir, '.config');
}

function resolveLocalAppDataDir(homeDir: string, env: NodeJS.ProcessEnv): string {
  const raw = env.LOCALAPPDATA?.trim();
  return raw && path.isAbsolute(raw) ? path.resolve(raw) : path.join(homeDir, 'AppData', 'Local');
}

function resolveEnvDir(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: string,
  opts: { expandTilde?: boolean; homeDir?: string } = {},
): string {
  const val = env[key];
  if (typeof val !== 'string' || !val.trim()) return fallback;
  let candidate = val.trim();
  if (opts.expandTilde && opts.homeDir) {
    if (candidate === '~') {
      candidate = opts.homeDir;
    } else if (candidate.startsWith('~/') || candidate.startsWith('~\\')) {
      candidate = path.join(opts.homeDir, candidate.slice(2));
    }
  }
  if (!path.isAbsolute(candidate)) return fallback;
  return path.resolve(candidate);
}

function resolveZCodeHome(homeDir: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
  if (platform === 'win32') {
    const envHome = env.HOME?.trim();
    const userProfile = env.USERPROFILE?.trim();
    if (
      envHome &&
      path.isAbsolute(envHome) &&
      (!userProfile || path.resolve(homeDir).toLowerCase() === path.resolve(userProfile).toLowerCase())
    ) {
      return path.resolve(envHome);
    }
  }
  return homeDir;
}

function resolveOpenCodeConfigDir(homeDir: string, env: NodeJS.ProcessEnv): string {
  const explicit = env.OPENCODE_CONFIG?.trim();
  if (explicit && path.isAbsolute(explicit)) {
    return path.dirname(path.resolve(explicit));
  }
  const xdg = resolveEnvDir(env, 'XDG_CONFIG_HOME', path.join(homeDir, '.config'));
  return path.join(xdg, 'opencode');
}

function resolveOpenCodeMcpPath(homeDir: string, env: NodeJS.ProcessEnv): string {
  const explicit = env.OPENCODE_CONFIG?.trim();
  if (explicit && path.isAbsolute(explicit)) {
    return path.resolve(explicit);
  }
  const dir = resolveOpenCodeConfigDir(homeDir, env);
  for (const name of ['opencode.jsonc', 'opencode.json']) {
    const p = path.join(dir, name);
    if (fs.existsSync(p)) return p;
  }
  return path.join(dir, 'opencode.json');
}

function resolvePiDir(homeDir: string, env: NodeJS.ProcessEnv): string {
  return resolveEnvDir(env, 'PI_CODING_AGENT_DIR', path.join(homeDir, '.pi', 'agent'), {
    expandTilde: true,
    homeDir,
  });
}

function resolvePiMcpPath(homeDir: string, env: NodeJS.ProcessEnv): string {
  const dir = resolvePiDir(homeDir, env);
  const adapterFile = path.join(dir, 'mcp-adapter.json');
  if (fs.existsSync(adapterFile)) return adapterFile;
  if (fs.existsSync(path.join(dir, 'extensions', 'pi-mcp-adapter'))) return adapterFile;
  const settingsPath = path.join(dir, 'settings.json');
  if (fs.existsSync(settingsPath)) {
    try {
      const raw = fs.readFileSync(settingsPath, 'utf8');
      if (raw.includes('pi-mcp-adapter') && !raw.includes('builtin:mcp')) {
        return adapterFile;
      }
    } catch {}
  }
  return path.join(dir, 'mcp.json');
}

function readLocalStateMtime(dir: string): number {
  for (const rel of ['Local State', 'claude_desktop_config.json']) {
    try {
      const st = fs.statSync(path.join(dir, rel));
      if (st.isFile()) return st.mtimeMs;
    } catch {}
  }
  return 0;
}

function isClaudeMsixPackageName(name: string): boolean {
  return name.startsWith('Claude_') || name.startsWith('AnthropicPBC.Claude_');
}

function resolveClaudeDesktopConfigDir(
  homeDir: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): string {
  if (platform === 'win32') {
    const appData = resolveAppDataDir(homeDir, env, platform);
    const localAppData = resolveLocalAppDataDir(homeDir, env);
    const classicDir = path.join(appData, 'Claude');
    const classic3p = path.join(localAppData, 'Claude-3p');
    const msixDirs: string[] = [];
    const msix3pDirs: string[] = [];

    const packagesDir = path.join(localAppData, 'Packages');
    if (fs.existsSync(packagesDir)) {
      try {
        const entries = fs.readdirSync(packagesDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory() || !isClaudeMsixPackageName(entry.name)) continue;
          const roamingClaude = path.join(packagesDir, entry.name, 'LocalCache', 'Roaming', 'Claude');
          if (fs.existsSync(roamingClaude)) msixDirs.push(roamingClaude);
          const local3p = path.join(packagesDir, entry.name, 'LocalCache', 'Local', 'Claude-3p');
          if (fs.existsSync(local3p)) msix3pDirs.push(local3p);
        }
      } catch {}
    }

    const candidates: string[] = [];
    if (fs.existsSync(classicDir)) candidates.push(classicDir);
    candidates.push(...msixDirs);
    if (candidates.length === 1) return candidates[0];
    if (candidates.length > 1) {
      candidates.sort((a, b) => readLocalStateMtime(b) - readLocalStateMtime(a));
      return candidates[0];
    }
    if (fs.existsSync(classic3p)) return classic3p;
    if (msix3pDirs.length > 0) return msix3pDirs[0];
    return classicDir;
  }
  const base = resolveAppDataDir(homeDir, env, platform);
  const classic = path.join(base, 'Claude');
  if (fs.existsSync(classic)) return classic;
  const threeP = path.join(base, 'Claude-3p');
  if (fs.existsSync(threeP)) return threeP;
  return classic;
}

function resolveClaudeDesktopDataDirs(
  homeDir: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): string[] {
  const dirs: string[] = [];
  const seen = new Set<string>();
  const push = (d: string) => {
    const norm = path.resolve(d);
    const key = platform === 'win32' ? norm.toLowerCase() : norm;
    if (seen.has(key)) return;
    seen.add(key);
    dirs.push(norm);
  };
  const appData = resolveAppDataDir(homeDir, env, platform);
  push(resolveClaudeDesktopConfigDir(homeDir, env, platform));
  push(path.join(appData, 'Claude'));
  if (platform === 'win32') {
    const localAppData = resolveLocalAppDataDir(homeDir, env);
    // Windows 3p 模式在 Local\Claude-3p（非 Roaming）
    push(path.join(localAppData, 'Claude-3p'));
    const packagesDir = path.join(localAppData, 'Packages');
    if (fs.existsSync(packagesDir)) {
      try {
        const entries = fs.readdirSync(packagesDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory() || !isClaudeMsixPackageName(entry.name)) continue;
          push(path.join(packagesDir, entry.name, 'LocalCache', 'Roaming', 'Claude'));
          push(path.join(packagesDir, entry.name, 'LocalCache', 'Local', 'Claude-3p'));
        }
      } catch {}
    }
  } else {
    push(path.join(appData, 'Claude-3p'));
  }
  return dirs;
}

function resolveClaudeDesktopMcpPaths(
  homeDir: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): string[] {
  const primaryDir = path.resolve(resolveClaudeDesktopConfigDir(homeDir, env, platform));
  const primaryPath = path.join(primaryDir, 'claude_desktop_config.json');
  const out = [primaryPath];
  const seen = new Set<string>([platform === 'win32' ? primaryPath.toLowerCase() : primaryPath]);
  for (const dataDir of resolveClaudeDesktopDataDirs(homeDir, env, platform)) {
    if (!fs.existsSync(dataDir)) continue;
    const p = path.join(dataDir, 'claude_desktop_config.json');
    const key = platform === 'win32' ? p.toLowerCase() : p;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

function isDirFollowLink(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function isFileFollowLink(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function resolveClaudeDesktopSkillRoots(
  homeDir: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): string[] {
  const roots: string[] = [];
  const seen = new Set<string>();
  for (const dataDir of resolveClaudeDesktopDataDirs(homeDir, env, platform)) {
    const base = path.join(dataDir, 'local-agent-mode-sessions', 'skills-plugin');
    if (!isDirFollowLink(base)) continue;
    let orgs: string[];
    try {
      orgs = fs.readdirSync(base);
    } catch {
      continue;
    }
    orgs.sort((a, b) => a.localeCompare(b));
    for (const org of orgs) {
      const orgDir = path.join(base, org);
      if (!isDirFollowLink(orgDir)) continue;
      let accounts: string[];
      try {
        accounts = fs.readdirSync(orgDir);
      } catch {
        continue;
      }
      accounts.sort((a, b) => a.localeCompare(b));
      for (const acct of accounts) {
        const acctDir = path.join(orgDir, acct);
        if (!isDirFollowLink(acctDir)) continue;
        const hasManifest = isFileFollowLink(path.join(acctDir, 'manifest.json'));
        const hasPluginJson = isFileFollowLink(path.join(acctDir, '.claude-plugin', 'plugin.json'));
        if (!hasManifest && !hasPluginJson) continue;
        const norm = path.resolve(acctDir);
        const key = platform === 'win32' ? norm.toLowerCase() : norm;
        if (seen.has(key)) continue;
        seen.add(key);
        roots.push(norm);
      }
    }
  }
  return roots;
}

function resolveClaudeCodeMcpPath(homeDir: string, env: NodeJS.ProcessEnv): string {
  const dir = env.CLAUDE_CONFIG_DIR?.trim();
  if (dir && path.isAbsolute(dir)) {
    return path.join(path.resolve(dir), '.claude.json');
  }
  return path.join(homeDir, '.claude.json');
}

function resolveDshPatchFiles(homeDir: string, env: NodeJS.ProcessEnv): string[] {
  const dir = resolveEnvDir(env, 'DSH_HOME', path.join(homeDir, '.dsh'));
  const profilesDir = path.join(dir, 'profiles');
  if (fs.existsSync(profilesDir)) {
    try {
      const entries = fs.readdirSync(profilesDir, { withFileTypes: true });
      const web: string[] = [];
      const rest: string[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const patchFile = path.join(profilesDir, entry.name, 'cordis.patch.yml');
        if (!fs.existsSync(patchFile)) continue;
        if (entry.name === 'web') web.push(patchFile);
        else rest.push(patchFile);
      }
      rest.sort((a, b) => a.localeCompare(b));
      const all = [...web, ...rest];
      if (all.length > 0) return all;
    } catch {}
  }
  return [path.join(dir, 'config.yaml')];
}

function resolveZedConfigDir(
  homeDir: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): string {
  if (platform === 'win32') {
    return path.join(resolveAppDataDir(homeDir, env, platform), 'Zed');
  }
  const xdg = resolveEnvDir(env, 'XDG_CONFIG_HOME', path.join(homeDir, '.config'));
  return path.join(xdg, 'zed');
}

function resolveQoderCnDir(homeDir: string, env: NodeJS.ProcessEnv): string {
  const envDir = env.QODERCN_CONFIG_DIR?.trim();
  if (envDir && path.isAbsolute(envDir)) {
    return path.resolve(envDir);
  }
  const dashed = path.join(homeDir, '.qoder-cn');
  if (fs.existsSync(dashed)) return dashed;
  const plain = path.join(homeDir, '.qodercn');
  if (fs.existsSync(plain)) return plain;
  return dashed;
}

function isKimiV2(homeDir: string, env: NodeJS.ProcessEnv): boolean {
  const v2Env = env.KIMI_CODE_HOME?.trim();
  if (v2Env && path.isAbsolute(v2Env)) return true;
  return fs.existsSync(path.join(homeDir, '.kimi-code'));
}

function resolveKimiDir(homeDir: string, env: NodeJS.ProcessEnv): string {
  const v2Env = env.KIMI_CODE_HOME?.trim();
  if (v2Env && path.isAbsolute(v2Env)) {
    return path.resolve(v2Env);
  }
  const v2 = path.join(homeDir, '.kimi-code');
  if (fs.existsSync(v2)) return v2;
  const shareEnv = env.KIMI_SHARE_DIR?.trim();
  if (shareEnv && path.isAbsolute(shareEnv)) {
    return path.resolve(shareEnv);
  }
  return path.join(homeDir, '.kimi');
}

function resolveKimiSkillDir(homeDir: string, env: NodeJS.ProcessEnv): string {
  if (isKimiV2(homeDir, env)) {
    return path.join(resolveKimiDir(homeDir, env), 'skills');
  }
  // Kimi 1.x 若创建 ~/.kimi/skills 会遮蔽 ~/.claude/skills 与 ~/.codex/skills；走共享目录
  const agentsCfg = path.join(homeDir, '.config', 'agents', 'skills');
  if (isDirFollowLink(agentsCfg)) return agentsCfg;
  return path.join(homeDir, '.agents', 'skills');
}

function isAntigravityDetected(homeDir: string): boolean {
  return [
    path.join(homeDir, '.gemini', 'antigravity'),
    path.join(homeDir, '.gemini', 'antigravity-cli'),
    path.join(homeDir, '.gemini', 'config'),
  ].some((p) => fs.existsSync(p));
}

function isSharedAgentsSkillsDir(skillsDir: string, homeDir: string, platform: NodeJS.Platform): boolean {
  const shared = path.resolve(homeDir, '.agents', 'skills');
  const candidate = path.resolve(skillsDir);
  return platform === 'win32'
    ? candidate.toLowerCase() === shared.toLowerCase()
    : candidate === shared;
}

export const AGENT_TARGETS: readonly AgentTargetDef[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    description: 'Anthropic CLI Agent，支持全局 skills 符号链接与 .claude.json MCP 配置。',
    detectPaths: (home, env) => [
      resolveEnvDir(env, 'CLAUDE_CONFIG_DIR', path.join(home, '.claude')),
      resolveClaudeCodeMcpPath(home, env),
      path.join(home, '.claude.json'),
    ],
    skillDir: (home, env) => path.join(resolveEnvDir(env, 'CLAUDE_CONFIG_DIR', path.join(home, '.claude')), 'skills'),
    skillDelivery: 'symlink',
    mcpConfig: {
      format: 'mcpServers-stdio',
      configPath: (home, env) => resolveClaudeCodeMcpPath(home, env),
      note: '合并写入 .claude.json 的 mcpServers.prismgate（type: stdio）',
    },
  },
  {
    id: 'claude-desktop',
    label: 'Claude Desktop',
    description: 'Claude 桌面客户端，Cowork 仅支持副本技能并同步 claude_desktop_config.json。',
    detectPaths: (home, env, platform) => [
      resolveClaudeDesktopConfigDir(home, env, platform),
      ...(platform === 'win32'
        ? [path.join(resolveLocalAppDataDir(home, env), 'AnthropicClaude', 'claude.exe')]
        : []),
    ],
    skillDir: (home, env, platform) => {
      const roots = resolveClaudeDesktopSkillRoots(home, env, platform);
      return roots.length > 0 ? path.join(roots[0], 'skills') : null;
    },
    skillDelivery: 'copy-only',
    skillCopyReason: '只能用副本：Cowork 会跳过链接进来的技能',
    skillKind: 'claude-desktop',
    mcpConfig: {
      format: 'mcpServers',
      configPath: (home, env, platform) =>
        path.join(resolveClaudeDesktopConfigDir(home, env, platform), 'claude_desktop_config.json'),
      allConfigPaths: (home, env, platform) => resolveClaudeDesktopMcpPaths(home, env, platform),
      note: '合并写入 claude_desktop_config.json 的 mcpServers.prismgate（含 3p 目录双写）',
    },
  },
  {
    id: 'codex',
    label: 'Codex',
    description: 'OpenAI Codex CLI / 桌面端，支持 skills 符号链接与 config.toml MCP 托管块。',
    detectPaths: (home, env) => [resolveEnvDir(env, 'CODEX_HOME', path.join(home, '.codex'))],
    skillDir: (home, env) => path.join(resolveEnvDir(env, 'CODEX_HOME', path.join(home, '.codex')), 'skills'),
    skillDelivery: 'symlink',
    mcpConfig: {
      format: 'codex-toml',
      configPath: (home, env) => path.join(resolveEnvDir(env, 'CODEX_HOME', path.join(home, '.codex')), 'config.toml'),
      note: '以托管注释块写入 ~/.codex/config.toml 的 [mcp_servers.prismgate]',
    },
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    description: 'Antigravity 应用与 CLI，技能仅支持副本写入 ~/.gemini/config/skills，MCP 写入 mcp_config.json。',
    detectPaths: (home) => [
      path.join(home, '.gemini', 'antigravity'),
      path.join(home, '.gemini', 'antigravity-cli'),
      path.join(home, '.gemini', 'config'),
    ],
    skillDir: (home) => path.join(home, '.gemini', 'config', 'skills'),
    skillDelivery: 'copy-only',
    skillCopyReason: '只能用副本：它不读链接进来的技能',
    mcpConfig: {
      format: 'mcpServers',
      configPath: (home) => path.join(home, '.gemini', 'config', 'mcp_config.json'),
      note: '合并写入 ~/.gemini/config/mcp_config.json 的 mcpServers.prismgate',
    },
  },
  {
    id: 'gemini-cli',
    label: 'Gemini CLI',
    description: 'CLI Agent，支持 ~/.gemini/skills 符号链接与 ~/.gemini/settings.json。',
    detectPaths: (home) => [path.join(home, '.gemini', 'settings.json')],
    skillDir: (home) => path.join(home, '.gemini', 'skills'),
    mcpConfig: {
      format: 'mcpServers',
      configPath: (home) => path.join(home, '.gemini', 'settings.json'),
      note: '合并写入 ~/.gemini/settings.json 的 mcpServers.prismgate',
    },
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    description: 'OpenCode Agent，支持 skills 符号链接与 opencode.json(c) 本地 MCP 节点。',
    detectPaths: (home, env) => [
      resolveOpenCodeConfigDir(home, env),
      resolveOpenCodeMcpPath(home, env),
    ],
    skillDir: (home, env) => path.join(resolveOpenCodeConfigDir(home, env), 'skills'),
    mcpConfig: {
      format: 'opencode',
      configPath: (home, env) => resolveOpenCodeMcpPath(home, env),
      note: '合并写入 opencode.json(c) 的 mcp.prismgate（兼容 2.x mcp.servers）',
    },
  },
  {
    id: 'pi',
    label: 'Pi',
    description: 'Pi Coding Agent，支持 ~/.pi/agent/skills 符号链接与 mcp.json / mcp-adapter.json。',
    detectPaths: (home, env) => [resolvePiDir(home, env), path.join(home, '.pi')],
    skillDir: (home, env) => path.join(resolvePiDir(home, env), 'skills'),
    mcpConfig: {
      format: 'mcpServers',
      configPath: (home, env) => resolvePiMcpPath(home, env),
      note: '合并写入 Pi mcp.json / mcp-adapter.json 的 mcpServers.prismgate',
    },
  },
  {
    id: 'cursor',
    label: 'Cursor',
    description: 'Cursor IDE Agent，支持 ~/.cursor/skills 符号链接与 ~/.cursor/mcp.json。',
    detectPaths: (home) => [path.join(home, '.cursor')],
    skillDir: (home) => path.join(home, '.cursor', 'skills'),
    mcpConfig: {
      format: 'mcpServers',
      configPath: (home) => path.join(home, '.cursor', 'mcp.json'),
      note: '合并写入 ~/.cursor/mcp.json 的 mcpServers.prismgate',
    },
  },
  {
    id: 'copilot',
    label: 'GitHub Copilot',
    description: 'GitHub Copilot CLI / IDE，支持 ~/.copilot/skills 与 mcp-config.json。',
    detectPaths: (home, env) => [resolveEnvDir(env, 'COPILOT_HOME', path.join(home, '.copilot'))],
    skillDir: (home, env) => path.join(resolveEnvDir(env, 'COPILOT_HOME', path.join(home, '.copilot')), 'skills'),
    mcpConfig: {
      format: 'copilot',
      configPath: (home, env) =>
        path.join(resolveEnvDir(env, 'COPILOT_HOME', path.join(home, '.copilot')), 'mcp-config.json'),
      note: '合并写入 ~/.copilot/mcp-config.json 的 mcpServers.prismgate（type: local, tools: ["*"]）',
    },
  },
  {
    id: 'deepseek-harness',
    label: 'DeepSeek Harness',
    description: 'DeepSeek Harness（dsh），支持 ~/.dsh/skills 符号链接与 cordis.patch.yml / config.yaml 插件补丁同步。',
    detectPaths: (home, env) => [resolveEnvDir(env, 'DSH_HOME', path.join(home, '.dsh'))],
    skillDir: (home, env) => path.join(resolveEnvDir(env, 'DSH_HOME', path.join(home, '.dsh')), 'skills'),
    mcpConfig: {
      format: 'dsh-yaml',
      configPath: (home, env) => resolveDshPatchFiles(home, env)[0],
      allConfigPaths: (home, env) => resolveDshPatchFiles(home, env),
      note: '以托管注释块写入 cordis.patch.yml / config.yaml 的 @deepseek-ai/dsh-mcp-client 插入条目',
    },
  },
  {
    id: 'droid',
    label: 'Droid',
    description: 'Factory Droid CLI，支持 ~/.factory/skills 符号链接与 ~/.factory/mcp.json。',
    detectPaths: (home, env) => [
      env.FACTORY_HOME_OVERRIDE && env.FACTORY_HOME_OVERRIDE.trim()
        ? path.join(path.resolve(env.FACTORY_HOME_OVERRIDE.trim()), '.factory')
        : path.join(home, '.factory'),
    ],
    skillDir: (home, env) =>
      path.join(
        env.FACTORY_HOME_OVERRIDE && env.FACTORY_HOME_OVERRIDE.trim()
          ? path.join(path.resolve(env.FACTORY_HOME_OVERRIDE.trim()), '.factory')
          : path.join(home, '.factory'),
        'skills',
      ),
    mcpConfig: {
      format: 'mcpServers-stdio',
      configPath: (home, env) =>
        path.join(
          env.FACTORY_HOME_OVERRIDE && env.FACTORY_HOME_OVERRIDE.trim()
            ? path.join(path.resolve(env.FACTORY_HOME_OVERRIDE.trim()), '.factory')
            : path.join(home, '.factory'),
          'mcp.json',
        ),
      note: '合并写入 ~/.factory/mcp.json 的 mcpServers.prismgate（type: stdio）',
    },
  },
  {
    id: 'qoder',
    label: 'Qoder',
    description: 'Qoder 国际版，支持 ~/.qoder/skills 符号链接与 settings.json MCP 同步。',
    detectPaths: (home, env) => [resolveEnvDir(env, 'QODER_CONFIG_DIR', path.join(home, '.qoder'))],
    skillDir: (home, env) => path.join(resolveEnvDir(env, 'QODER_CONFIG_DIR', path.join(home, '.qoder')), 'skills'),
    mcpConfig: {
      format: 'mcpServers',
      configPath: (home, env) =>
        path.join(resolveEnvDir(env, 'QODER_CONFIG_DIR', path.join(home, '.qoder')), 'settings.json'),
      note: '合并写入 ~/.qoder/settings.json 的 mcpServers.prismgate',
    },
  },
  {
    id: 'qoder-cn',
    label: 'Qoder CN',
    description: 'Qoder 国内版，支持 ~/.qoder-cn/skills 符号链接与 settings.json MCP 同步。',
    detectPaths: (home, env) => [
      resolveQoderCnDir(home, env),
      path.join(home, '.qodercn'),
      path.join(home, '.qoder-cn'),
    ],
    skillDir: (home, env) => path.join(resolveQoderCnDir(home, env), 'skills'),
    mcpConfig: {
      format: 'mcpServers',
      configPath: (home, env) => path.join(resolveQoderCnDir(home, env), 'settings.json'),
      note: '合并写入 Qoder CN settings.json 的 mcpServers.prismgate',
    },
  },
  {
    id: 'grok-cli',
    label: 'Grok Build CLI',
    description: 'Grok Build CLI，支持 ~/.grok/skills 符号链接与 config.toml MCP 托管块。',
    detectPaths: (home, env) => [resolveEnvDir(env, 'GROK_HOME', path.join(home, '.grok'))],
    skillDir: (home, env) => path.join(resolveEnvDir(env, 'GROK_HOME', path.join(home, '.grok')), 'skills'),
    mcpConfig: {
      format: 'codex-toml',
      configPath: (home, env) =>
        path.join(resolveEnvDir(env, 'GROK_HOME', path.join(home, '.grok')), 'config.toml'),
      note: '以托管注释块写入 ~/.grok/config.toml 的 [mcp_servers.prismgate]',
    },
  },
  {
    id: 'zcode',
    label: 'ZCode',
    description: 'ZCode 桌面客户端，支持 ~/.zcode/skills 符号链接与 cli/config.json MCP 配置。',
    detectPaths: (home, env, platform) => [path.join(resolveZCodeHome(home, env, platform), '.zcode')],
    skillDir: (home, env, platform) => path.join(resolveZCodeHome(home, env, platform), '.zcode', 'skills'),
    mcpConfig: {
      format: 'zcode',
      configPath: (home, env, platform) =>
        path.join(resolveZCodeHome(home, env, platform), '.zcode', 'cli', 'config.json'),
      note: '合并写入 ~/.zcode/cli/config.json 的 mcp.servers.prismgate',
    },
  },
  {
    id: 'workbuddy',
    label: 'WorkBuddy',
    description: 'WorkBuddy 客户端，支持 ~/.workbuddy/skills 符号链接与 mcp.json。',
    detectPaths: (home, env) => [resolveEnvDir(env, 'WORKBUDDY_CONFIG_DIR', path.join(home, '.workbuddy'))],
    skillDir: (home, env) =>
      path.join(resolveEnvDir(env, 'WORKBUDDY_CONFIG_DIR', path.join(home, '.workbuddy')), 'skills'),
    mcpConfig: {
      format: 'mcpServers-stdio',
      configPath: (home, env) =>
        path.join(resolveEnvDir(env, 'WORKBUDDY_CONFIG_DIR', path.join(home, '.workbuddy')), 'mcp.json'),
      note: 'WorkBuddy 只连接你信任过的服务器：写入后需在 WorkBuddy 的 MCP 设置里打开一次',
    },
  },
  {
    id: 'workbuddy-ai',
    label: 'WorkBuddy AI',
    description: 'WorkBuddy 国际版，支持 ~/.workbuddy-ai/skills 符号链接与 mcp.json。',
    detectPaths: (home, env) => [resolveEnvDir(env, 'WORKBUDDY_CONFIG_DIR', path.join(home, '.workbuddy-ai'))],
    skillDir: (home, env) =>
      path.join(resolveEnvDir(env, 'WORKBUDDY_CONFIG_DIR', path.join(home, '.workbuddy-ai')), 'skills'),
    mcpConfig: {
      format: 'mcpServers-stdio',
      configPath: (home, env) =>
        path.join(resolveEnvDir(env, 'WORKBUDDY_CONFIG_DIR', path.join(home, '.workbuddy-ai')), 'mcp.json'),
      note: 'WorkBuddy AI 只连接你信任过的服务器：写入后需在 WorkBuddy AI 的 MCP 设置里打开一次',
    },
  },
  {
    id: 'codebuddy',
    label: 'CodeBuddy',
    description: 'CodeBuddy CLI / IDE，支持 ~/.codebuddy/skills 符号链接与 .mcp.json / mcp.json / .codebuddy.json。',
    detectPaths: (home, env) => [resolveEnvDir(env, 'CODEBUDDY_CONFIG_DIR', path.join(home, '.codebuddy'))],
    skillDir: (home, env) =>
      path.join(resolveEnvDir(env, 'CODEBUDDY_CONFIG_DIR', path.join(home, '.codebuddy')), 'skills'),
    mcpConfig: {
      format: 'mcpServers-stdio',
      configPath: (home, env) => {
        const dir = resolveEnvDir(env, 'CODEBUDDY_CONFIG_DIR', path.join(home, '.codebuddy'));
        const base =
          env.CODEBUDDY_CONFIG_DIR && env.CODEBUDDY_CONFIG_DIR.trim()
            ? path.resolve(env.CODEBUDDY_CONFIG_DIR.trim())
            : home;
        const candidates = [
          path.join(dir, '.mcp.json'),
          path.join(dir, 'mcp.json'),
          path.join(base, '.codebuddy.json'),
        ];
        for (const candidate of candidates) {
          if (fs.existsSync(candidate)) return candidate;
        }
        return candidates[0];
      },
      note: '合并写入 ~/.codebuddy/.mcp.json 的 mcpServers.prismgate（type: stdio）',
    },
  },
  {
    id: 'openmausbot',
    label: 'OpenMausBot',
    description: 'OpenMausBot 平台，技能仅支持副本导入 imported-skills 并同步索引，无可写入 MCP 配置。',
    detectPaths: (home, env) => [resolveEnvDir(env, 'OMB_DATA_DIR', path.join(home, '.openmausbot'))],
    skillDir: (home, env) =>
      path.join(resolveEnvDir(env, 'OMB_DATA_DIR', path.join(home, '.openmausbot')), 'imported-skills'),
    skillDelivery: 'copy-only',
    skillCopyReason: '只能用副本：OpenMausBot 按目录哈希校验导入技能，不接受符号链接',
    skillKind: 'openmausbot',
    mcpConfig: null,
  },
  {
    id: 'trae-cn',
    label: 'TRAE CN',
    description: 'TRAE 国内版 IDE，技能仅支持副本写入 ~/.trae-cn/skills，MCP 写入 User/mcp.json。',
    detectPaths: (home, env, platform) => [
      path.join(home, '.trae-cn'),
      path.join(resolveAppDataDir(home, env, platform), 'Trae CN'),
    ],
    skillDir: (home) => path.join(home, '.trae-cn', 'skills'),
    skillDelivery: 'copy-only',
    skillCopyReason: '只能用副本：TRAE CN 仅扫描真实技能目录',
    mcpConfig: {
      format: 'mcpServers',
      configPath: (home, env, platform) =>
        path.join(resolveAppDataDir(home, env, platform), 'Trae CN', 'User', 'mcp.json'),
      note: '合并写入 Trae CN/User/mcp.json 的 mcpServers.prismgate',
    },
  },
  {
    id: 'qwen',
    label: 'Qwen Code',
    description: 'Qwen Code CLI，支持 ~/.qwen/skills 符号链接与 settings.json MCP 配置。',
    detectPaths: (home, env) => [resolveEnvDir(env, 'QWEN_HOME', path.join(home, '.qwen'))],
    skillDir: (home, env) => path.join(resolveEnvDir(env, 'QWEN_HOME', path.join(home, '.qwen')), 'skills'),
    mcpConfig: {
      format: 'mcpServers',
      configPath: (home, env) => path.join(resolveEnvDir(env, 'QWEN_HOME', path.join(home, '.qwen')), 'settings.json'),
      note: '合并写入 ~/.qwen/settings.json 的 mcpServers.prismgate',
    },
  },
  {
    id: 'kimi',
    label: 'Kimi Code',
    description: 'Kimi Code CLI / 桌面端，2.x 支持 ~/.kimi-code/skills，1.x 走共享技能目录并同步 mcp.json。',
    detectPaths: (home, env) => [
      resolveKimiDir(home, env),
      path.join(home, '.kimi-code'),
      path.join(home, '.kimi'),
    ],
    skillDir: (home, env) => resolveKimiSkillDir(home, env),
    mcpConfig: {
      format: 'mcpServers',
      configPath: (home, env) => path.join(resolveKimiDir(home, env), 'mcp.json'),
      note: '合并写入 Kimi Code mcp.json 的 mcpServers.prismgate',
    },
  },
  {
    id: 'cline',
    label: 'Cline',
    description: 'Cline CLI，支持 ~/.cline/skills 符号链接与 data/settings/cline_mcp_settings.json。',
    detectPaths: (home, env) => [resolveEnvDir(env, 'CLINE_DIR', path.join(home, '.cline'))],
    skillDir: (home, env) => path.join(resolveEnvDir(env, 'CLINE_DIR', path.join(home, '.cline')), 'skills'),
    mcpConfig: {
      format: 'cline',
      configPath: (home, env) => {
        if (env.CLINE_MCP_SETTINGS_PATH && env.CLINE_MCP_SETTINGS_PATH.trim()) {
          return path.resolve(env.CLINE_MCP_SETTINGS_PATH.trim());
        }
        const dataDir =
          env.CLINE_DATA_DIR && env.CLINE_DATA_DIR.trim()
            ? path.resolve(env.CLINE_DATA_DIR.trim())
            : path.join(resolveEnvDir(env, 'CLINE_DIR', path.join(home, '.cline')), 'data');
        return path.join(dataDir, 'settings', 'cline_mcp_settings.json');
      },
      note: '合并写入 cline_mcp_settings.json 的 mcpServers.prismgate（transport.type: stdio）',
    },
  },
  {
    id: 'windsurf',
    label: 'Windsurf',
    description: 'Windsurf IDE，支持 ~/.codeium/windsurf/skills 与 mcp_config.json。',
    detectPaths: (home) => [path.join(home, '.codeium', 'windsurf')],
    skillDir: (home) => path.join(home, '.codeium', 'windsurf', 'skills'),
    mcpConfig: {
      format: 'mcpServers',
      configPath: (home) => path.join(home, '.codeium', 'windsurf', 'mcp_config.json'),
      note: '合并写入 ~/.codeium/windsurf/mcp_config.json 的 mcpServers.prismgate',
    },
  },
  {
    id: 'zed',
    label: 'Zed',
    description: 'Zed 编辑器，支持 ~/.agents/skills 共享技能目录符号链接与 settings.json context_servers MCP。',
    detectPaths: (home, env, platform) => [
      resolveZedConfigDir(home, env, platform),
      path.join(home, '.config', 'zed'),
      path.join(resolveAppDataDir(home, env, platform), 'Zed'),
    ],
    skillDir: (home) => path.join(home, '.agents', 'skills'),
    mcpConfig: {
      format: 'zed',
      configPath: (home, env, platform) => path.join(resolveZedConfigDir(home, env, platform), 'settings.json'),
      note: '合并写入 Zed settings.json 的 context_servers.prismgate',
    },
  },
];

// 兼容旧名称导出
export const AGENT_SKILL_TARGETS = AGENT_TARGETS;

export type SkillPolicyConfig = {
  exposeImage?: boolean;
  exposeVideo?: boolean;
  exposeAudio?: boolean;
  disabledTools?: string[];
  enabledTools?: string[];
};

export type RenderSkillOptions = {
  baseUrl?: string;
  enabled?: boolean;
  config?: SkillPolicyConfig | null;
};

export type CustomSkillTarget = {
  id: string;
  label: string;
  skillsDir: string;
};

export type LibraryOptions = RenderSkillOptions & {
  libraryRoot?: string;
  entryPath?: string;
  nodePath?: string;
  apiKeyFile?: string;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  customTargets?: CustomSkillTarget[];
};

export type SkillLinkStatus = 'linked' | 'copied' | 'outdated' | 'drifted' | 'unlinked' | 'unsupported';
export type McpSyncStatus = 'synced' | 'outdated' | 'unconfigured' | 'conflict' | 'unsupported';

export type AgentIntegrationStatus = {
  id: string;
  label: string;
  description: string;
  detected: boolean;
  isCustom?: boolean;
  skill: {
    supported: boolean;
    status: SkillLinkStatus;
    deliveryMode: SkillDeliveryMode;
    copyOnly: boolean;
    copyReason: string | null;
    skillsDir: string | null;
    installDir: string | null;
    linkTarget: string | null;
    installedVersion: string | null;
  };
  mcp: {
    supported: boolean;
    status: McpSyncStatus;
    configPath: string | null;
    format: McpConfigFormat | null;
    note: string | null;
  };
};

export type AgentLibraryPaths = {
  libraryRoot: string;
  skillsRoot: string;
  skillDir: string;
  skillFilePath: string;
  scriptFilePath: string;
  mcpRoot: string;
  mcpManifestPath: string;
};

export function resolveDefaultLibraryRoot(serviceHome?: string): string {
  if (typeof serviceHome === 'string' && serviceHome.trim()) {
    return path.join(path.resolve(serviceHome), 'agent-library');
  }
  return path.join(os.tmpdir(), 'prismgate-agent-library');
}

export function resolveLibraryPaths(libraryRoot: string): AgentLibraryPaths {
  const root = path.resolve(libraryRoot);
  const skillsRoot = path.join(root, 'skills');
  const skillDir = path.join(skillsRoot, PRISM_SKILL_NAME);
  const mcpRoot = path.join(root, 'mcp');
  return {
    libraryRoot: root,
    skillsRoot,
    skillDir,
    skillFilePath: path.join(skillDir, 'SKILL.md'),
    scriptFilePath: path.join(skillDir, 'scripts', 'prismgate.mjs'),
    mcpRoot,
    mcpManifestPath: path.join(mcpRoot, 'prismgate.json'),
  };
}

export function normalizeLocalBaseUrl(raw?: string): string {
  const candidate = typeof raw === 'string' && raw.trim() ? raw.trim() : 'http://127.0.0.1:18998';
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('本机网关地址无效');
  }
  if (
    parsed.protocol !== 'http:' ||
    parsed.hostname !== '127.0.0.1' ||
    parsed.username ||
    parsed.password ||
    !parsed.port
  ) {
    throw new Error('当前 Skill 仅允许绑定本机 127.0.0.1 HTTP 网关地址');
  }
  return `http://127.0.0.1:${parsed.port}`;
}

function isCapabilityAllowed(
  kind: 'image' | 'video' | 'audio',
  enabled: boolean,
  config?: SkillPolicyConfig | null,
): boolean {
  if (!enabled) return false;
  if (!config || typeof config !== 'object') return true;
  if (kind === 'image' && config.exposeImage === false) return false;
  if (kind === 'video' && config.exposeVideo === false) return false;
  if (kind === 'audio' && config.exposeAudio === false) return false;
  return true;
}

export function renderSkillMarkdown(options: RenderSkillOptions = {}): string {
  const baseUrl = normalizeLocalBaseUrl(options.baseUrl);
  const enabled = options.enabled !== false;
  const allowImage = isCapabilityAllowed('image', enabled, options.config);
  const allowVideo = isCapabilityAllowed('video', enabled, options.config);
  const allowAudio = isCapabilityAllowed('audio', enabled, options.config);

  const capabilityLines = [
    '- **模型与路由查询**：`models`、`capabilities`、`route`、`analytics`、`task`、`cancel`',
    `- **图片生成（文生图 / 图生图）**：${allowImage ? '已启用（默认 `auto/image-best`）' : '当前已被本机策略禁用'}`,
    `- **视频生成（文生 / 图生 / 延长）**：${allowVideo ? '已启用（默认 `auto/video-best`）' : '当前已被本机策略禁用'}`,
    `- **音乐 / 配音 TTS / 语音转写 ASR**：${allowAudio ? '已启用（默认 `auto/music-best`、`auto/tts-best`、`auto/transcribe-best`）' : '当前已被本机策略禁用'}`,
  ].join('\n');

  const examples: string[] = [
    '```bash',
    '# 1. 查看当前可用模型与推荐别名',
    'node scripts/prismgate.mjs models',
    'node scripts/prismgate.mjs route --model auto/image-best --strategy balanced',
  ];

  if (allowImage) {
    examples.push(
      '',
      '# 2. 文生图 / 图生图（自动轮询并将结果落盘，返回 local_files）',
      'node scripts/prismgate.mjs image --prompt "赛博朋克雨夜霓虹街景" --aspect-ratio 16:9 --save ./output/scene.png',
    );
  }
  if (allowVideo) {
    examples.push(
      '',
      '# 3. 文生视频 / 图生视频',
      'node scripts/prismgate.mjs video --prompt "镜头缓慢推进，雨滴落在霓虹积水上" --aspect-ratio 16:9 --save ./output/clip.mp4',
    );
  }
  if (allowAudio) {
    examples.push(
      '',
      '# 4. 配音合成（TTS）、音乐生成与本地音频转写（ASR）',
      'node scripts/prismgate.mjs tts --prompt "欢迎使用本机多模态聚合网关" --save ./output/voice.mp3',
      'node scripts/prismgate.mjs music --prompt "轻快温暖的电子 Lo-Fi 背景音乐" --save ./output/bgm.mp3',
      'node scripts/prismgate.mjs transcribe --file ./input/audio.mp3',
    );
  }
  examples.push(
    '',
    '# 5. 查询或取消异步任务',
    'node scripts/prismgate.mjs task --id <task_id> --kind image',
    'node scripts/prismgate.mjs cancel --id <task_id>',
    '```',
  );

  return `---
name: ${PRISM_SKILL_NAME}
description: 调用本机 PrismGate 多模态聚合网关执行图片生成、视频生成、音乐生成、语音合成（TTS）、音频转写（ASR）及模型/路由查询。当用户需要通过本机 PrismGate 生成多媒体素材或查询可用模型时使用。
metadata:
  version: "${PRISM_SKILL_VERSION}"
  gateway: "${baseUrl}"
  managed_by: "prismgate-library"
---

# PrismGate 本机多模态技能

通过随技能附带的零依赖脚本 \`scripts/prismgate.mjs\` 直接调用本机 PrismGate HTTP 网关（默认 \`${baseUrl}\`），无需常驻 MCP 子进程，也不占用长驻上下文。本技能由 PrismGate 托管库统一维护，并按各 Agent 兼容方式（符号链接或副本）自动分发。

## 当前可用能力

${capabilityLines}

## 鉴权说明（已自动就绪，禁止明文写入技能文件）

本技能已自动关联本机专用子密钥文件（仅当前用户可读，不含明文密钥），通常**无需手动配置环境变量**即可直接运行。如需覆盖或切换到其他子密钥，支持以下环境变量（优先级从高到低）：

- \`PRISMGATE_API_KEY\`：直接传入子密钥（仅限当前进程环境变量，不要写入仓库或日志）
- \`PRISMGATE_API_KEY_FILE\`：指向自定义本地密钥文件路径
- \`PRISMGATE_API_BASE\`：覆盖本机网关地址（仅允许 \`http://127.0.0.1:<port>\`，默认 \`${baseUrl}\`）

## 常用命令

请在本技能目录下运行（或使用本技能 \`scripts/prismgate.mjs\` 的绝对路径）：

${examples.join('\n')}

## 执行规范

1. **优先使用 \`auto/*\` 路由别名**：先用 \`models\` 或 \`route\` 检查当前可用模型，除非用户指定具体模型，否则保持默认 \`auto/*\`。
2. **明确保存路径**：生成图片、视频或音频时，尽量传入 \`--save <目标路径>\`；未指定时脚本会自动落盘到系统临时目录并在 JSON 的 \`local_files\` 字段返回绝对路径。
3. **仅限本机回环**：脚本强制只连接 \`127.0.0.1\`，并受 PrismGate 本机权限策略实时约束。
4. **故障排查**：若返回 \`未配置本机子密钥\` 或 \`HTTP 401\`，可在 PrismGate「MCP & Skills」点击「重新生成密钥」，或前往「API 接入」签发子密钥并配置环境变量；若返回连接失败，确认 PrismGate 客户端正在运行。
`;
}

export function renderSkillScript(options: { baseUrl?: string; apiKeyFile?: string } = {}): string {
  const defaultBaseUrl = normalizeLocalBaseUrl(options.baseUrl);
  const defaultKeyFile =
    typeof options.apiKeyFile === 'string' && options.apiKeyFile.trim() ? options.apiKeyFile.trim() : '';
  return `#!/usr/bin/env node
// PrismGate Agent Skill CLI v${PRISM_SKILL_VERSION}
// 零外部依赖，仅支持连接本机 127.0.0.1 PrismGate 网关。
import { readFile, writeFile, stat, mkdtemp, mkdir } from 'node:fs/promises';
import { dirname, extname, join, parse, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';

const DEFAULT_BASE = ${JSON.stringify(defaultBaseUrl)};
const DEFAULT_KEY_FILE = ${JSON.stringify(defaultKeyFile)};
const ROUTES = {
  image: '/v1/images/tasks',
  video: '/v1/videos',
  audio: '/v1/audio/tasks',
  transcribe: '/v1/audio/transcriptions',
};
const LEGACY_READONLY_TOOLS = new Set([
  'list_models',
  'get_capabilities',
  'route_preview',
  'get_analytics',
  'get_task',
]);
const SUBCOMMAND_TO_TOOL = {
  models: 'list_models',
  capabilities: 'get_capabilities',
  route: 'route_preview',
  analytics: 'get_analytics',
  image: 'generate_image',
  video: 'generate_video',
  music: 'generate_music',
  tts: 'text_to_speech',
  transcribe: 'transcribe_audio',
  task: 'get_task',
  cancel: 'cancel_task',
};

function parseArgs(argv) {
  const [command = 'help', ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    const key = (eq >= 0 ? token.slice(2, eq) : token.slice(2)).trim();
    if (!key) continue;
    let value = true;
    if (eq >= 0) {
      value = token.slice(eq + 1);
    } else if (i + 1 < rest.length && !rest[i + 1].startsWith('--')) {
      value = rest[++i];
    }
    if (key === 'image') {
      (opts.images ??= []).push(String(value));
    } else {
      opts[key] = value;
    }
  }
  return { command, opts };
}

function resolveRoot() {
  const raw =
    process.env.PRISMGATE_API_BASE ||
    process.env.PRISMGATE_BASE_URL ||
    process.env.GM_BASE_URL ||
    DEFAULT_BASE;
  const root = new URL(raw);
  if (root.protocol !== 'http:' || root.hostname !== '127.0.0.1' || root.username || root.password) {
    throw new Error('仅支持本机 127.0.0.1 PrismGate 网关');
  }
  return root;
}

async function resolveKey() {
  const keyFile = process.env.PRISMGATE_API_KEY_FILE || process.env.GM_API_KEY_FILE || DEFAULT_KEY_FILE;
  const direct = process.env.PRISMGATE_API_KEY || process.env.GM_API_KEY;
  if (direct && direct.trim()) return direct.trim();
  if (keyFile && keyFile.trim()) {
    return (await readFile(keyFile.trim(), 'utf8')).trim();
  }
  throw new Error('未配置本机子密钥，请打开 PrismGate「MCP & Skills」自动生成或设置 PRISMGATE_API_KEY_FILE');
}

async function request(root, key, pathname, data, raw = false) {
  const url = new URL(pathname, root);
  if (url.origin !== root.origin) throw new Error('禁止跨站请求');
  const res = await fetch(url, {
    method: data !== undefined ? 'POST' : 'GET',
    redirect: 'error',
    headers: {
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
    },
    body: data !== undefined ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return raw ? Buffer.from(await res.arrayBuffer()) : res.json();
}

async function assertPolicy(root, key, toolName) {
  const url = new URL('/api/v1-gateway/mcp-policy', root);
  if (url.origin !== root.origin) throw new Error('禁止跨站请求');
  const res = await fetch(url, {
    method: 'GET',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + key },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 404 || res.status === 405) {
    if (!LEGACY_READONLY_TOOLS.has(toolName)) {
      throw new Error('旧版网关未提供策略接口，已按只读安全模式禁止该操作');
    }
    return;
  }
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const policy = await res.json();
  if (!policy || typeof policy !== 'object' || typeof policy.enabled !== 'boolean') {
    throw new Error('本机策略响应无效');
  }
  if (!policy.enabled) throw new Error('本机 MCP & Skills 服务已停用');
  if (Array.isArray(policy.disabledTools) && policy.disabledTools.includes(toolName)) {
    throw new Error('该工具已被本机策略禁用');
  }
  if (toolName === 'generate_image' && policy.exposeImage === false) {
    throw new Error('生图工具已被本机策略禁用');
  }
  if (toolName === 'generate_video' && policy.exposeVideo === false) {
    throw new Error('生视频工具已被本机策略禁用');
  }
  if (['generate_music', 'text_to_speech', 'transcribe_audio'].includes(toolName) && policy.exposeAudio === false) {
    throw new Error('语音与音乐工具已被本机策略禁用');
  }
}

async function saveMedia(root, key, result, outputPath) {
  let index = 0;
  for (const field of ['images', 'audios', 'videos', 'data']) {
    if (!Array.isArray(result[field])) continue;
    for (const item of result[field]) {
      const value = typeof item === 'string' ? item : item?.url;
      if (!value) continue;
      let parsedUrl;
      try {
        parsedUrl = new URL(value);
      } catch {
        continue;
      }
      if (parsedUrl.origin !== root.origin || !/^\\/v1\\/assets\\/[a-z0-9-]+$/.test(parsedUrl.pathname)) {
        continue;
      }
      let target = outputPath ? resolve(String(outputPath)) : '';
      if (!target) {
        target = join(await mkdtemp(join(tmpdir(), 'prismgate-')), 'asset.bin');
      } else {
        await mkdir(dirname(target), { recursive: true });
      }
      const { dir, name, ext } = parse(target);
      const file = join(dir, index ? name + '-' + index + ext : name + ext);
      const buf = await request(root, key, parsedUrl.pathname, undefined, true);
      await writeFile(file, buf, { flag: 'wx', mode: 0o600 });
      (result.local_files ??= []).push(file);
      index++;
    }
  }
  return result;
}

async function pollTask(root, key, kind, initial, timeoutMs) {
  let result = initial;
  const until = Date.now() + timeoutMs;
  while (
    result?.id &&
    ['queued', 'running', 'processing', 'submitting'].includes(result.status) &&
    Date.now() < until
  ) {
    await wait(1500);
    result = await request(root, key, ROUTES[kind] + '/' + encodeURIComponent(result.id));
  }
  return result;
}

function printHelp() {
  console.log(\`PrismGate Agent Skill CLI v${PRISM_SKILL_VERSION}

用法: node scripts/prismgate.mjs <command> [options]

命令:
  models       [--category all|text|image|video|music|audio|transcribe] [--all]
  capabilities
  route        --model <alias> [--strategy balanced|free|fast|quality|stable|cost]
  analytics    [--days 30]
  image        --prompt <text> [--model auto/image-best] [--aspect-ratio 16:9] [--n 1] [--negative-prompt <text>] [--image <url>] [--save <path>]
  video        --prompt <text> [--model auto/video-best] [--aspect-ratio 16:9] [--duration <sec>] [--image <url>] [--video-media-id <id>] [--save <path>]
  music        --prompt <text> [--model auto/music-best] [--save <path>]
  tts          --prompt <text> [--model auto/tts-best] [--voice <voice>] [--save <path>]
  transcribe   (--file <path> | --audio-base64 <b64>) [--model auto/transcribe-best] [--prompt <text>]
  task         --id <task_id> [--kind image|video|audio|transcribe]
  cancel       --id <task_id>
\`);
}

async function main() {
  const { command, opts } = parseArgs(process.argv.slice(2));
  if (command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    return;
  }
  const toolName = SUBCOMMAND_TO_TOOL[command];
  if (!toolName) {
    throw new Error('未知命令: ' + command + '（运行 help 查看用法）');
  }
  const root = resolveRoot();
  const key = await resolveKey();
  await assertPolicy(root, key, toolName);

  let data;
  if (command === 'models') {
    const res = await request(root, key, '/v1/models');
    const list = Array.isArray(res?.data) ? res.data : [];
    const category = typeof opts.category === 'string' ? opts.category : 'all';
    const includeAll = Boolean(opts.all);
    data = list.filter(
      (m) =>
        (category === 'all' || m.category === category) &&
        (includeAll || m.recommended !== false),
    );
  } else if (command === 'capabilities') {
    data = await request(root, key, '/api/v1-gateway/capabilities');
  } else if (command === 'route') {
    if (!opts.model) throw new Error('缺少 --model 参数');
    const qs = new URLSearchParams({ model: String(opts.model) });
    if (opts.strategy) qs.set('strategy', String(opts.strategy));
    data = await request(root, key, '/api/v1-gateway/route-preview?' + qs.toString());
  } else if (command === 'analytics') {
    const days = Number(opts.days ?? 30);
    data = await request(root, key, '/api/v1-gateway/analytics?days=' + (Number.isFinite(days) ? days : 30));
  } else if (command === 'task') {
    const id = String(opts.id || '');
    const kind = String(opts.kind || 'image');
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('无效任务编号');
    if (!Object.hasOwn(ROUTES, kind)) throw new Error('未知任务类型');
    data = await request(root, key, ROUTES[kind] + '/' + id);
  } else if (command === 'cancel') {
    const id = String(opts.id || '');
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('无效任务编号');
    data = await request(root, key, '/v1/tasks/' + id + '/cancel', {});
  } else if (command === 'transcribe') {
    let file = typeof opts['audio-base64'] === 'string' ? opts['audio-base64'].replace(/^data:[^,]+,/, '') : '';
    const types = {
      '.wav': 'audio/wav',
      '.mp3': 'audio/mpeg',
      '.m4a': 'audio/mp4',
      '.ogg': 'audio/ogg',
      '.webm': 'audio/webm',
    };
    const filePath = typeof opts.file === 'string' ? opts.file : '';
    const type = types[extname(filePath).toLowerCase()];
    if (filePath) {
      const info = await stat(filePath);
      if (!type || !info.isFile() || info.size > 23000000) throw new Error('音频文件无效或超过 23MB');
      file = (await readFile(filePath)).toString('base64');
    }
    if (!file) throw new Error('缺少 --file 或 --audio-base64');
    const initial = await request(root, key, ROUTES.transcribe, {
      model: String(opts.model || 'auto/transcribe-best'),
      file,
      content_type: type,
      ...(opts.prompt ? { prompt: String(opts.prompt) } : {}),
    });
    data = await pollTask(root, key, 'transcribe', initial, 240000);
  } else if (command === 'tts') {
    if (!opts.prompt) throw new Error('缺少 --prompt 参数');
    const payload = {
      model: String(opts.model || 'auto/tts-best'),
      input: String(opts.prompt),
      prompt: String(opts.prompt),
      ...(opts.voice ? { voice: String(opts.voice) } : {}),
    };
    const audio = await request(root, key, '/v1/audio/speech', payload, true);
    const ext = audio.subarray(0, 4).toString('ascii') === 'RIFF' ? '.wav' : '.mp3';
    const target = opts.save
      ? resolve(String(opts.save))
      : join(await mkdtemp(join(tmpdir(), 'prismgate-')), 'speech' + ext);
    if (opts.save) await mkdir(dirname(target), { recursive: true });
    await writeFile(target, audio, { flag: 'wx', mode: 0o600 });
    data = { status: 'succeeded', local_files: [target], bytes: audio.length };
  } else {
    if (!opts.prompt) throw new Error('缺少 --prompt 参数');
    const kind = command === 'image' ? 'image' : command === 'video' ? 'video' : 'audio';
    const defaultModel =
      command === 'image' ? 'auto/image-best' : command === 'video' ? 'auto/video-best' : 'auto/music-best';
    const payload = {
      model: String(opts.model || defaultModel),
      prompt: String(opts.prompt),
      ...(opts['aspect-ratio'] ? { aspect_ratio: String(opts['aspect-ratio']) } : {}),
      ...(opts['negative-prompt'] ? { negative_prompt: String(opts['negative-prompt']) } : {}),
      ...(opts.duration ? { duration: String(opts.duration) } : {}),
      ...(opts['video-media-id'] ? { video_media_id: String(opts['video-media-id']) } : {}),
      ...(opts.n ? { n: Number(opts.n) } : {}),
      ...(Array.isArray(opts.images) && opts.images.length ? { images: opts.images } : {}),
    };
    const initial = await request(root, key, ROUTES[kind], payload);
    const polled = await pollTask(root, key, kind, initial, kind === 'video' ? 480000 : 240000);
    data = await saveMedia(root, key, polled, opts.save);
  }

  process.stdout.write(JSON.stringify(data, null, 2) + '\\n');
}

main().catch((err) => {
  process.stderr.write(JSON.stringify({ error: err?.message || String(err) }) + '\\n');
  process.exit(1);
});
`;
}

export function buildMcpServerDefinition(options: {
  baseUrl?: string;
  nodePath?: string;
  entryPath?: string;
  apiKeyFile?: string;
}): {
  command: string;
  args: string[];
  env: {
    PRISMGATE_API_BASE: string;
    PRISMGATE_API_KEY_FILE: string;
  };
} {
  const baseUrl = normalizeLocalBaseUrl(options.baseUrl);
  const command = typeof options.nodePath === 'string' && options.nodePath.trim() ? options.nodePath.trim() : 'node';
  const entryPath =
    typeof options.entryPath === 'string' && options.entryPath.trim()
      ? options.entryPath.trim()
      : '<prismgate-mcp-entry.mjs>';
  const keyFile =
    typeof options.apiKeyFile === 'string' && options.apiKeyFile.trim()
      ? options.apiKeyFile.trim()
      : DEFAULT_KEY_FILE_PLACEHOLDER;
  return {
    command,
    args: [entryPath],
    env: {
      PRISMGATE_API_BASE: baseUrl,
      PRISMGATE_API_KEY_FILE: keyFile,
    },
  };
}

export function renderMcpLibraryManifest(options: {
  baseUrl?: string;
  nodePath?: string;
  entryPath?: string;
  apiKeyFile?: string;
}): string {
  const server = buildMcpServerDefinition(options);
  return (
    JSON.stringify(
      {
        managedBy: 'prismgate-library',
        version: PRISM_SKILL_VERSION,
        mcpServers: {
          prismgate: server,
        },
      },
      null,
      2,
    ) + '\n'
  );
}

function writeFileIfChanged(filePath: string, content: string): boolean {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (fs.existsSync(filePath)) {
    try {
      const existing = fs.readFileSync(filePath, 'utf8');
      if (existing === content) return false;
    } catch {}
  }
  fs.writeFileSync(filePath, content, 'utf8');
  return true;
}

export function ensureAgentLibrary(options: LibraryOptions = {}): {
  paths: AgentLibraryPaths;
  skillMarkdown: string;
  scriptSource: string;
  mcpManifest: string;
  updated: boolean;
} {
  const baseUrl = normalizeLocalBaseUrl(options.baseUrl);
  const paths = resolveLibraryPaths(options.libraryRoot || resolveDefaultLibraryRoot());
  const skillMarkdown = renderSkillMarkdown({ ...options, baseUrl });
  const scriptSource = renderSkillScript({ baseUrl, apiKeyFile: options.apiKeyFile });
  const mcpManifest = renderMcpLibraryManifest({
    baseUrl,
    nodePath: options.nodePath,
    entryPath: options.entryPath,
    apiKeyFile: options.apiKeyFile,
  });

  const c1 = writeFileIfChanged(paths.skillFilePath, skillMarkdown);
  const c2 = writeFileIfChanged(paths.scriptFilePath, scriptSource);
  const c3 = writeFileIfChanged(paths.mcpManifestPath, mcpManifest);

  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(paths.scriptFilePath, 0o755);
    } catch {}
  }

  return {
    paths,
    skillMarkdown,
    scriptSource,
    mcpManifest,
    updated: c1 || c2 || c3,
  };
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function extractInstalledVersion(markdown: string): string | null {
  const match = markdown.match(/^\s*version:\s*"?([0-9A-Za-z._-]+)"?\s*$/m);
  return match ? match[1] : null;
}

function normalizePathForCompare(p: string): string {
  let resolved = path.resolve(p);
  try {
    resolved = fs.realpathSync(resolved);
  } catch {}
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function resolveSafeCustomSkillsDir(customDir: string): { skillsDir: string; installDir: string } {
  const raw = typeof customDir === 'string' ? customDir.trim() : '';
  if (!raw || !path.isAbsolute(raw)) {
    throw new Error('自定义安装目录必须是绝对路径');
  }
  const segments = raw.split(/[\\/]+/);
  if (segments.includes('..')) {
    throw new Error('自定义安装目录不允许包含路径穿越段');
  }
  const normalized = path.resolve(raw);
  const parsed = path.parse(normalized);
  if (normalized === parsed.root) {
    throw new Error('不能直接将磁盘根目录作为 Skill 安装目录');
  }
  const baseName = path.basename(normalized).toLowerCase();
  if (baseName === PRISM_SKILL_NAME) {
    return { skillsDir: path.dirname(normalized), installDir: normalized };
  }
  return { skillsDir: normalized, installDir: path.join(normalized, PRISM_SKILL_NAME) };
}

function getAgentDef(targetId: string): AgentTargetDef {
  const def = AGENT_TARGETS.find((item) => item.id === targetId);
  if (!def) throw new Error(`不支持的 Agent 目标: ${targetId}`);
  return def;
}

function resolveSkillTargetPath(
  targetId: string,
  customDir?: string,
  homeDir = os.homedir(),
  env = process.env,
  platform = process.platform,
): {
  skillsDir: string;
  installDir: string;
  label: string;
  copyOnly: boolean;
  copyReason: string | null;
  skillKind: 'standard' | 'claude-desktop' | 'openmausbot';
  def: AgentTargetDef | null;
} {
  if (targetId === 'custom') {
    const resolved = resolveSafeCustomSkillsDir(customDir || '');
    return {
      ...resolved,
      label: '自定义目录',
      copyOnly: false,
      copyReason: null,
      skillKind: 'standard',
      def: null,
    };
  }
  const def = getAgentDef(targetId);
  const skillKind = def.skillKind || 'standard';
  if (!def.skillDir) {
    throw new Error(`目标 ${def.label} 不支持本地 Skill 目录`);
  }
  const resolvedSkillsDir = def.skillDir(path.resolve(homeDir), env, platform);
  if (!resolvedSkillsDir) {
    if (skillKind === 'claude-desktop') {
      throw new Error('未检测到 Claude Desktop Cowork 技能插件目录，请先在 Claude Desktop 中启用 Cowork');
    }
    throw new Error(`目标 ${def.label} 暂未检测到可用的本地 Skill 目录`);
  }
  const skillsDir = path.resolve(resolvedSkillsDir);
  const sharedWithAntigravity =
    isSharedAgentsSkillsDir(skillsDir, path.resolve(homeDir), platform) &&
    isAntigravityDetected(path.resolve(homeDir));
  const copyOnly = def.skillDelivery === 'copy-only' || sharedWithAntigravity;
  const copyReason =
    def.skillCopyReason ||
    (sharedWithAntigravity
      ? '只能用副本：本机已安装 Antigravity，共享目录 ~/.agents/skills 自动改用副本以免被拦截'
      : null);
  return {
    skillsDir,
    installDir: path.join(skillsDir, PRISM_SKILL_NAME),
    label: def.label,
    copyOnly,
    copyReason,
    skillKind,
    def,
  };
}

function readManagedMarker(dirPath: string): { managedBy: string; version?: string; hash?: string } | null {
  const markerPath = path.join(dirPath, MANAGED_COPY_MARKER_FILE);
  if (!fs.existsSync(markerPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.managedBy === 'prismgate') {
      return parsed;
    }
  } catch {}
  return null;
}

function hasManagedSkillFrontmatter(dirPath: string): boolean {
  const skillMdPath = path.join(dirPath, 'SKILL.md');
  if (!fs.existsSync(skillMdPath)) return false;
  try {
    const raw = fs.readFileSync(skillMdPath, 'utf8');
    return /managed_by:\s*["']?prismgate-library["']?/.test(raw);
  } catch {
    return false;
  }
}

function computeSkillFilesHash(dirPath: string): string | null {
  const skillMdPath = path.join(dirPath, 'SKILL.md');
  const scriptPath = path.join(dirPath, 'scripts', 'prismgate.mjs');
  if (!fs.existsSync(skillMdPath) || !fs.existsSync(scriptPath)) return null;
  try {
    const md = fs.readFileSync(skillMdPath, 'utf8');
    const script = fs.readFileSync(scriptPath, 'utf8');
    return sha256(`SKILL.md\0${md}\0scripts/prismgate.mjs\0${script}`);
  } catch {
    return null;
  }
}

function extractSkillDescription(markdown: string): string {
  const match = markdown.match(/^\s*description:\s*(.+?)\s*$/m);
  if (!match) return '';
  return match[1].replace(/^["']|["']$/g, '').trim();
}

function copyManagedSkillFiles(
  librarySkillDir: string,
  installDir: string,
  libraryHash: string,
  platform: NodeJS.Platform = process.platform,
): void {
  fs.mkdirSync(path.join(installDir, 'scripts'), { recursive: true });
  const md = fs.readFileSync(path.join(librarySkillDir, 'SKILL.md'), 'utf8');
  const script = fs.readFileSync(path.join(librarySkillDir, 'scripts', 'prismgate.mjs'), 'utf8');
  writeFileAtomic(path.join(installDir, 'SKILL.md'), md);
  const destScript = path.join(installDir, 'scripts', 'prismgate.mjs');
  writeFileAtomic(destScript, script);
  if (platform !== 'win32') {
    try {
      fs.chmodSync(destScript, 0o755);
    } catch {}
  }
  const markerContent =
    JSON.stringify(
      {
        managedBy: 'prismgate',
        version: PRISM_SKILL_VERSION,
        hash: libraryHash,
      },
      null,
      2,
    ) + '\n';
  writeFileAtomic(path.join(installDir, MANAGED_COPY_MARKER_FILE), markerContent);
}

function syncClaudeDesktopManifest(rootDir: string, action: 'put' | 'drop', description: string): void {
  const manifestPath = path.join(rootDir, 'manifest.json');
  const parsed = readJsonFileSafe(manifestPath);
  if (parsed.exists && parsed.invalid) {
    throw new Error(`未能写入 Claude Desktop 技能清单，文件格式无效: ${manifestPath}`);
  }
  const doc: Record<string, any> = parsed.data ? { ...parsed.data } : {};
  const existingSkills: any[] = Array.isArray(doc.skills) ? doc.skills : [];
  const nowIso = new Date().toISOString();
  const nextSkills: any[] = [];
  let found = false;

  for (const entry of existingSkills) {
    if (entry && typeof entry === 'object' && entry.skillId === PRISM_SKILL_NAME) {
      if (action === 'drop') {
        continue;
      }
      if (!found) {
        found = true;
        nextSkills.push({
          ...entry,
          skillId: PRISM_SKILL_NAME,
          name: PRISM_SKILL_NAME,
          description,
          creatorType: entry.creatorType || 'user',
          syncManaged: false,
          updatedAt: nowIso,
          enabled: typeof entry.enabled === 'boolean' ? entry.enabled : true,
        });
      }
      continue;
    }
    if (entry && typeof entry === 'object' && typeof entry.updatedAt === 'number') {
      nextSkills.push({ ...entry, updatedAt: new Date(entry.updatedAt).toISOString() });
    } else {
      nextSkills.push(entry);
    }
  }

  if (action === 'put' && !found) {
    nextSkills.push({
      skillId: PRISM_SKILL_NAME,
      name: PRISM_SKILL_NAME,
      description,
      creatorType: 'user',
      syncManaged: false,
      updatedAt: nowIso,
      enabled: true,
    });
  }

  if (action === 'drop' && !parsed.exists) return;
  doc.lastUpdated = typeof doc.lastUpdated === 'number' ? Date.now() : nowIso;
  doc.skills = nextSkills;
  writeFileAtomic(manifestPath, JSON.stringify(doc, null, 2) + '\n');
}

function claudeDesktopManifestHasSkill(rootDir: string): boolean {
  const parsed = readJsonFileSafe(path.join(rootDir, 'manifest.json'));
  if (!parsed.exists || !parsed.data || !Array.isArray(parsed.data.skills)) return false;
  return parsed.data.skills.some((e: any) => e && typeof e === 'object' && e.skillId === PRISM_SKILL_NAME);
}

function computeOmbFolderDigest(dirPath: string): string | null {
  let rootStat: fs.Stats;
  try {
    rootStat = fs.lstatSync(dirPath);
  } catch {
    return null;
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return null;

  const hash = crypto.createHash('sha256');
  const walk = (folder: string, prefix: string, depth: number): boolean => {
    if (depth > 16) return false;
    let names: string[];
    try {
      names = fs.readdirSync(folder);
    } catch {
      return false;
    }
    // JavaScript default UTF-16 code unit order (matches OpenMausBot folderDigest)
    names.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const name of names) {
      const full = path.join(folder, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      let st: fs.Stats;
      try {
        st = fs.lstatSync(full);
      } catch {
        return false;
      }
      if (st.isSymbolicLink()) return false;
      if (st.isDirectory()) {
        hash.update(`d ${rel}\n`, 'utf8');
        if (!walk(full, rel, depth + 1)) return false;
      } else if (st.isFile()) {
        let buf: Buffer;
        try {
          buf = fs.readFileSync(full);
        } catch {
          return false;
        }
        const execFlag = (st.mode & 0o100) !== 0 ? 'x' : '-';
        const fileHash = crypto.createHash('sha256').update(buf).digest('hex');
        hash.update(`f ${execFlag} ${rel} ${fileHash}\n`, 'utf8');
      } else {
        return false;
      }
    }
    return true;
  };

  if (!walk(dirPath, '', 0)) return null;
  return hash.digest('hex');
}

function resolveOmbSourceMeta(
  librarySkillDir: string,
  homeDir: string,
  env: NodeJS.ProcessEnv,
): { source: 'claudeCode' | 'codex'; root: string; origin: string } {
  const claudeSkills = path.join(resolveEnvDir(env, 'CLAUDE_CONFIG_DIR', path.join(homeDir, '.claude')), 'skills');
  const claudeInstall = path.join(claudeSkills, PRISM_SKILL_NAME);
  if (fs.existsSync(claudeInstall)) {
    return { source: 'claudeCode', root: claudeSkills, origin: claudeInstall };
  }
  const codexSkills = path.join(resolveEnvDir(env, 'CODEX_HOME', path.join(homeDir, '.codex')), 'skills');
  const codexInstall = path.join(codexSkills, PRISM_SKILL_NAME);
  if (fs.existsSync(codexInstall)) {
    return { source: 'codex', root: codexSkills, origin: codexInstall };
  }
  // OpenMausBot 只接受 source 为 "claudeCode" 或 "codex"，兜底使用 "claudeCode" + 托管库路径
  return {
    source: 'claudeCode',
    root: path.dirname(librarySkillDir),
    origin: librarySkillDir,
  };
}

function syncOpenMausBotIndex(
  dataDir: string,
  installDir: string,
  librarySkillDir: string,
  action: 'put' | 'drop',
  description: string,
  homeDir = os.homedir(),
  env: NodeJS.ProcessEnv = process.env,
): void {
  const indexPath = path.join(dataDir, OMB_INDEX_REL);
  const parsed = readJsonFileSafe(indexPath);
  if (parsed.exists && parsed.invalid) {
    throw new Error(`未能写入 OpenMausBot 导入技能索引，文件格式无效: ${indexPath}`);
  }
  const doc: Record<string, any> = parsed.data ? { ...parsed.data } : {};
  if (action === 'drop') {
    if (!parsed.exists || !Object.hasOwn(doc, PRISM_SKILL_NAME)) return;
    const existing = doc[PRISM_SKILL_NAME];
    // 仅移除由 PrismGate 管理的条目，不误删用户手动导入的同名条目
    if (existing && typeof existing === 'object' && existing.label && existing.label !== 'prismgate') {
      return;
    }
    delete doc[PRISM_SKILL_NAME];
    writeFileAtomic(indexPath, JSON.stringify(doc, null, 2) + '\n');
    return;
  }

  const skillMdBuf = fs.readFileSync(path.join(installDir, 'SKILL.md'));
  const filesSha256 = computeOmbFolderDigest(installDir);
  if (!filesSha256) {
    throw new Error(`计算 OpenMausBot 技能目录哈希失败（目录不能包含符号链接）: ${installDir}`);
  }
  const mdSha256 = crypto.createHash('sha256').update(skillMdBuf).digest('hex');
  const meta = resolveOmbSourceMeta(librarySkillDir, homeDir, env);
  doc[PRISM_SKILL_NAME] = {
    description,
    source: meta.source,
    root: meta.root,
    origin: meta.origin,
    label: 'prismgate',
    sha256: mdSha256,
    filesSha256,
    importedAt: new Date().toISOString(),
    warnings: [],
  };
  writeFileAtomic(indexPath, JSON.stringify(doc, null, 2) + '\n');
}

function openMausBotIndexMatches(dataDir: string, installDir: string): boolean {
  const parsed = readJsonFileSafe(path.join(dataDir, OMB_INDEX_REL));
  if (!parsed.exists || !parsed.data) return false;
  const entry = parsed.data[PRISM_SKILL_NAME];
  if (!entry || typeof entry !== 'object') return false;
  if (entry.source !== 'claudeCode' && entry.source !== 'codex') return false;
  if (entry.label !== 'prismgate') return false;
  if (typeof entry.root !== 'string' || !entry.root || typeof entry.origin !== 'string' || !entry.origin) return false;
  if (!Array.isArray(entry.warnings)) return false;
  const skillMdPath = path.join(installDir, 'SKILL.md');
  if (!fs.existsSync(skillMdPath)) return false;
  let mdSha256: string;
  try {
    mdSha256 = crypto.createHash('sha256').update(fs.readFileSync(skillMdPath)).digest('hex');
  } catch {
    return false;
  }
  const digest = computeOmbFolderDigest(installDir);
  return Boolean(digest && entry.filesSha256 === digest && entry.sha256 === mdSha256);
}

function inspectSingleSkillPath(
  installDir: string,
  librarySkillDir: string,
  opts: {
    copyOnly?: boolean;
    libraryHash?: string | null;
    extraIndexValid?: boolean;
  } = {},
): {
  status: SkillLinkStatus;
  linkTarget: string | null;
  installedVersion: string | null;
} {
  let stat: fs.Stats | null = null;
  try {
    stat = fs.lstatSync(installDir);
  } catch {
    return { status: 'unlinked', linkTarget: null, installedVersion: null };
  }

  let installedVersion: string | null = null;
  const skillMd = path.join(installDir, 'SKILL.md');
  if (fs.existsSync(skillMd)) {
    try {
      installedVersion = extractInstalledVersion(fs.readFileSync(skillMd, 'utf8'));
    } catch {}
  }

  if (opts.copyOnly) {
    if (stat.isSymbolicLink()) {
      let rawLink = '';
      try {
        rawLink = fs.readlinkSync(installDir);
      } catch {}
      const resolvedTarget = rawLink ? path.resolve(path.dirname(installDir), rawLink) : '';
      return {
        status: 'drifted',
        linkTarget: resolvedTarget || null,
        installedVersion,
      };
    }
    if (stat.isDirectory()) {
      const currentHash = computeSkillFilesHash(installDir);
      const upToDate =
        Boolean(currentHash) &&
        Boolean(opts.libraryHash) &&
        currentHash === opts.libraryHash &&
        opts.extraIndexValid !== false;
      return {
        status: upToDate ? 'copied' : 'outdated',
        linkTarget: null,
        installedVersion,
      };
    }
    return { status: 'drifted', linkTarget: null, installedVersion: null };
  }

  if (stat.isSymbolicLink()) {
    let rawLink = '';
    try {
      rawLink = fs.readlinkSync(installDir);
    } catch {}
    const resolvedTarget = rawLink ? path.resolve(path.dirname(installDir), rawLink) : '';
    const same =
      Boolean(resolvedTarget) &&
      normalizePathForCompare(resolvedTarget) === normalizePathForCompare(librarySkillDir);
    return {
      status: same ? 'linked' : 'drifted',
      linkTarget: resolvedTarget || null,
      installedVersion,
    };
  }

  if (stat.isDirectory()) {
    const marker = readManagedMarker(installDir);
    const currentHash = computeSkillFilesHash(installDir);
    if (marker) {
      const upToDate = Boolean(currentHash) && Boolean(opts.libraryHash) && currentHash === opts.libraryHash;
      return {
        status: upToDate ? 'copied' : 'outdated',
        linkTarget: null,
        installedVersion,
      };
    }
    if (hasManagedSkillFrontmatter(installDir)) {
      return {
        status: 'copied',
        linkTarget: null,
        installedVersion,
      };
    }
    return {
      status: 'drifted',
      linkTarget: null,
      installedVersion,
    };
  }

  return { status: 'drifted', linkTarget: null, installedVersion: null };
}

function isPureManagedSkillCopy(dirPath: string): boolean {
  const marker = readManagedMarker(dirPath);
  const hasFrontmatter = !marker && hasManagedSkillFrontmatter(dirPath);
  if (!marker && !hasFrontmatter) return false;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === 'SKILL.md' && entry.isFile()) continue;
      if (entry.name === MANAGED_COPY_MARKER_FILE && entry.isFile()) continue;
      if (entry.name === 'scripts' && entry.isDirectory()) {
        const scriptEntries = fs.readdirSync(path.join(dirPath, 'scripts'), { withFileTypes: true });
        if (scriptEntries.every((e) => e.isFile() && e.name === 'prismgate.mjs')) continue;
      }
      return false;
    }
    // 如果存在 marker.hash，确保用户没有手动修改过受控文件
    if (marker && typeof marker.hash === 'string' && marker.hash) {
      const currentHash = computeSkillFilesHash(dirPath);
      if (currentHash !== marker.hash) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function removeLinkOnly(linkPath: string): void {
  const stat = fs.lstatSync(linkPath);
  if (!stat.isSymbolicLink()) {
    throw new Error('目标路径不是符号链接');
  }
  fs.unlinkSync(linkPath);
}

export function normalizeCustomSkillTarget(customDir: string, customLabel?: string): CustomSkillTarget {
  const { skillsDir } = resolveSafeCustomSkillsDir(customDir);
  const key = process.platform === 'win32' ? skillsDir.toLowerCase() : skillsDir;
  const id = `custom:${sha256(key).slice(0, 10)}`;
  let label = typeof customLabel === 'string' && customLabel.trim() ? customLabel.trim() : '';
  if (!label) {
    const base = path.basename(skillsDir);
    const parent = path.basename(path.dirname(skillsDir));
    if (base.toLowerCase() === 'skills' && parent) {
      label = `${parent}/${base}`;
    } else {
      label = base || skillsDir;
    }
  }
  return { id, label, skillsDir };
}

function moveDirSafe(src: string, dest: string): void {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    fs.renameSync(src, dest);
    return;
  } catch {}
  fs.cpSync(src, dest, { recursive: true });
  fs.rmSync(src, { recursive: true, force: true });
}

function backupExistingSkillDir(installDir: string, libraryRoot: string, targetId: string): string {
  const safeTarget = targetId.replace(/[^a-zA-Z0-9._-]+/g, '_');
  const stamp = `${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const backupDir = path.join(path.resolve(libraryRoot), 'backups', `${stamp}-${safeTarget}`, PRISM_SKILL_NAME);
  moveDirSafe(installDir, backupDir);
  return backupDir;
}

function prepareInstallDir(
  installDir: string,
  backupLabel: string,
  libraryRoot: string,
  targetId: string,
): string | null {
  let existing: fs.Stats | null = null;
  try {
    existing = fs.lstatSync(installDir);
  } catch {
    return null;
  }
  if (existing.isSymbolicLink()) {
    removeLinkOnly(installDir);
    return null;
  }
  if (existing.isDirectory()) {
    if (isPureManagedSkillCopy(installDir)) {
      fs.rmSync(installDir, { recursive: true, force: true });
      return null;
    }
    return backupExistingSkillDir(installDir, libraryRoot, targetId);
  }
  throw new Error(`目标位置已存在同名文件，无法${backupLabel}: ${installDir}`);
}

function tryCreateDirSymlink(targetDir: string, linkPath: string, platform: NodeJS.Platform): boolean {
  if (platform === 'win32') {
    // Windows 优先尝试 dir symlink（开发者模式/管理员可用），遇权限不足降级为 junction
    for (const kind of ['dir', 'junction'] as const) {
      try {
        fs.symlinkSync(targetDir, linkPath, kind);
        if (fs.lstatSync(linkPath).isSymbolicLink()) return true;
      } catch {
        try {
          if (fs.lstatSync(linkPath).isSymbolicLink()) fs.unlinkSync(linkPath);
        } catch {}
      }
    }
    return false;
  }
  try {
    fs.symlinkSync(targetDir, linkPath, 'dir');
    return fs.lstatSync(linkPath).isSymbolicLink();
  } catch {
    return false;
  }
}

export function linkAgentSkill(
  params: LibraryOptions & {
    targetId: AgentTargetId | 'custom';
    customDir?: string;
    deliveryMode?: 'auto' | SkillDeliveryMode;
  },
): {
  targetId: AgentTargetId | 'custom';
  label: string;
  skillsDir: string;
  installDir: string;
  linkTarget: string | null;
  deliveryMode: SkillDeliveryMode;
  backupDir: string | null;
  version: string;
} {
  const homeDir = path.resolve(params.homeDir || os.homedir());
  const env = params.env || process.env;
  const platform = params.platform || process.platform;
  const lib = ensureAgentLibrary(params);
  const { skillsDir, installDir, label, copyOnly, skillKind } = resolveSkillTargetPath(
    params.targetId,
    params.customDir,
    homeDir,
    env,
    platform,
  );
  const effectiveMode: SkillDeliveryMode =
    copyOnly || params.deliveryMode === 'copy' ? 'copy' : 'symlink';
  const libraryHash = computeSkillFilesHash(lib.paths.skillDir) || sha256(lib.skillMarkdown + lib.scriptSource);
  const description = extractSkillDescription(lib.skillMarkdown);

  if (effectiveMode === 'copy') {
    if (skillKind === 'claude-desktop') {
      const roots = resolveClaudeDesktopSkillRoots(homeDir, env, platform);
      let firstBackup: string | null = null;
      for (const rootDir of roots) {
        const rootSkillsDir = path.join(rootDir, 'skills');
        const rootInstallDir = path.join(rootSkillsDir, PRISM_SKILL_NAME);
        fs.mkdirSync(rootSkillsDir, { recursive: true });
        const b = prepareInstallDir(rootInstallDir, '写入技能副本', lib.paths.libraryRoot, params.targetId);
        if (b && !firstBackup) firstBackup = b;
        copyManagedSkillFiles(lib.paths.skillDir, rootInstallDir, libraryHash, platform);
        syncClaudeDesktopManifest(rootDir, 'put', description);
      }
      return {
        targetId: params.targetId,
        label,
        skillsDir,
        installDir,
        linkTarget: null,
        deliveryMode: 'copy',
        backupDir: firstBackup,
        version: PRISM_SKILL_VERSION,
      };
    }

    try {
      fs.mkdirSync(skillsDir, { recursive: true });
    } catch (err) {
      throw new Error(`无法创建目标目录（${skillsDir}）：${(err as Error)?.message || String(err)}`);
    }
    const backupDir = prepareInstallDir(installDir, '写入技能副本', lib.paths.libraryRoot, params.targetId);
    copyManagedSkillFiles(lib.paths.skillDir, installDir, libraryHash, platform);

    if (skillKind === 'openmausbot') {
      const dataDir = resolveEnvDir(env, 'OMB_DATA_DIR', path.join(homeDir, '.openmausbot'));
      syncOpenMausBotIndex(dataDir, installDir, lib.paths.skillDir, 'put', description, homeDir, env);
    }

    return {
      targetId: params.targetId,
      label,
      skillsDir,
      installDir,
      linkTarget: null,
      deliveryMode: 'copy',
      backupDir,
      version: PRISM_SKILL_VERSION,
    };
  }

  try {
    fs.mkdirSync(skillsDir, { recursive: true });
  } catch (err) {
    throw new Error(`无法创建目标目录（${skillsDir}）：${(err as Error)?.message || String(err)}`);
  }
  let backupDir: string | null = null;

  let existing: fs.Stats | null = null;
  try {
    existing = fs.lstatSync(installDir);
  } catch {}

  if (existing) {
    if (existing.isSymbolicLink()) {
      const inspected = inspectSingleSkillPath(installDir, lib.paths.skillDir);
      if (inspected.status === 'linked') {
        return {
          targetId: params.targetId,
          label,
          skillsDir,
          installDir,
          linkTarget: lib.paths.skillDir,
          deliveryMode: 'symlink',
          backupDir: null,
          version: PRISM_SKILL_VERSION,
        };
      }
      removeLinkOnly(installDir);
    } else if (existing.isDirectory()) {
      if (isPureManagedSkillCopy(installDir)) {
        fs.rmSync(installDir, { recursive: true, force: true });
      } else {
        backupDir = backupExistingSkillDir(installDir, lib.paths.libraryRoot, params.targetId);
      }
    } else {
      throw new Error(`目标位置已存在同名文件，无法创建符号链接: ${installDir}`);
    }
  }

  if (tryCreateDirSymlink(lib.paths.skillDir, installDir, platform)) {
    return {
      targetId: params.targetId,
      label,
      skillsDir,
      installDir,
      linkTarget: lib.paths.skillDir,
      deliveryMode: 'symlink',
      backupDir,
      version: PRISM_SKILL_VERSION,
    };
  }

  // 符号链接（含 Windows junction）在受限卷/网络盘上失败时，安全降级为受控副本
  copyManagedSkillFiles(lib.paths.skillDir, installDir, libraryHash, platform);
  return {
    targetId: params.targetId,
    label,
    skillsDir,
    installDir,
    linkTarget: null,
    deliveryMode: 'copy',
    backupDir,
    version: PRISM_SKILL_VERSION,
  };
}

function removeDirIfEmpty(dirPath: string): void {
  try {
    if (fs.existsSync(dirPath) && fs.readdirSync(dirPath).length === 0) {
      fs.rmdirSync(dirPath);
    }
  } catch {}
}

function removeManagedSkillAt(installDir: string, librarySkillDir?: string): boolean {
  let existing: fs.Stats | null = null;
  try {
    existing = fs.lstatSync(installDir);
  } catch {
    return false;
  }

  if (existing.isSymbolicLink()) {
    if (librarySkillDir) {
      try {
        const rawLink = fs.readlinkSync(installDir);
        const resolvedTarget = rawLink ? path.resolve(path.dirname(installDir), rawLink) : '';
        if (
          resolvedTarget &&
          normalizePathForCompare(resolvedTarget) !== normalizePathForCompare(librarySkillDir)
        ) {
          return false;
        }
      } catch {}
    }
    removeLinkOnly(installDir);
    return true;
  }

  if (!existing.isDirectory()) return false;
  // 仅清理带 PrismGate 托管标记或托管 frontmatter 的副本，绝不误删用户手写同名技能
  const hasMarker = Boolean(readManagedMarker(installDir));
  if (!hasMarker && !hasManagedSkillFrontmatter(installDir)) {
    return false;
  }

  const skillFilePath = path.join(installDir, 'SKILL.md');
  const markerPath = path.join(installDir, MANAGED_COPY_MARKER_FILE);
  const scriptsDir = path.join(installDir, 'scripts');
  const scriptFilePath = path.join(scriptsDir, 'prismgate.mjs');
  let removed = false;
  for (const file of [skillFilePath, markerPath, scriptFilePath]) {
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
      removed = true;
    }
  }
  removeDirIfEmpty(scriptsDir);
  removeDirIfEmpty(installDir);
  return removed;
}

export function unlinkAgentSkill(params: {
  targetId: AgentTargetId | 'custom';
  customDir?: string;
  libraryRoot?: string;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}): {
  targetId: AgentTargetId | 'custom';
  label: string;
  installDir: string;
  removed: boolean;
} {
  const homeDir = path.resolve(params.homeDir || os.homedir());
  const env = params.env || process.env;
  const platform = params.platform || process.platform;
  const libSkillDir = params.libraryRoot ? resolveLibraryPaths(params.libraryRoot).skillDir : undefined;
  const { installDir, label, skillKind } = resolveSkillTargetPath(
    params.targetId,
    params.customDir,
    homeDir,
    env,
    platform,
  );

  if (skillKind === 'claude-desktop') {
    const roots = resolveClaudeDesktopSkillRoots(homeDir, env, platform);
    let removed = false;
    for (const rootDir of roots) {
      const rootInstallDir = path.join(rootDir, 'skills', PRISM_SKILL_NAME);
      const removedDir = removeManagedSkillAt(rootInstallDir, libSkillDir);
      if (removedDir) removed = true;
      if (removedDir && claudeDesktopManifestHasSkill(rootDir)) {
        syncClaudeDesktopManifest(rootDir, 'drop', '');
      } else if (!fs.existsSync(rootInstallDir) && claudeDesktopManifestHasSkill(rootDir)) {
        syncClaudeDesktopManifest(rootDir, 'drop', '');
        removed = true;
      }
    }
    return { targetId: params.targetId, label, installDir, removed };
  }

  let removed = removeManagedSkillAt(installDir, libSkillDir);
  if (skillKind === 'openmausbot') {
    const dataDir = resolveEnvDir(env, 'OMB_DATA_DIR', path.join(homeDir, '.openmausbot'));
    const idxPath = path.join(dataDir, OMB_INDEX_REL);
    const parsed = readJsonFileSafe(idxPath);
    const entry = parsed.exists && parsed.data ? parsed.data[PRISM_SKILL_NAME] : undefined;
    if (entry && (!entry.label || entry.label === 'prismgate')) {
      syncOpenMausBotIndex(dataDir, installDir, '', 'drop', '', homeDir, env);
      removed = true;
    }
  }
  return { targetId: params.targetId, label, installDir, removed };
}

const DEFAULT_MCP_TOOL_TIMEOUT_SEC = 600;
const DEFAULT_MCP_TOOL_TIMEOUT_MS = 600_000;

function escapeTomlString(value: string): string {
  return JSON.stringify(value);
}

function renderCodexTomlBlock(
  server: ReturnType<typeof buildMcpServerDefinition>,
  opts: { includeTimeout?: boolean } = {},
): string {
  const lines = [
    TOML_BEGIN_MARKER,
    '[mcp_servers.prismgate]',
    `command = ${escapeTomlString(server.command)}`,
    `args = [${server.args.map(escapeTomlString).join(', ')}]`,
    `env = { PRISMGATE_API_BASE = ${escapeTomlString(server.env.PRISMGATE_API_BASE)}, PRISMGATE_API_KEY_FILE = ${escapeTomlString(server.env.PRISMGATE_API_KEY_FILE)} }`,
  ];
  if (opts.includeTimeout) {
    lines.push(`tool_timeout_sec = ${DEFAULT_MCP_TOOL_TIMEOUT_SEC}`);
  }
  lines.push(TOML_END_MARKER);
  return lines.join('\n');
}

function hasUnmanagedTomlConflict(raw: string): boolean {
  const normalized = raw.replace(/\r\n/g, '\n');
  // 匹配 [mcp_servers.prismgate]、[mcp_servers."prismgate"]、[mcp_servers.'prismgate']、
  // [mcp_servers.prismgate.env] 以及点分键 mcp_servers.prismgate = ...
  return (
    /^\s*\[mcp_servers\.(?:prismgate|"prismgate"|'prismgate')(?:\.[^\]]+)?\]/m.test(normalized) ||
    /^\s*mcp_servers\.(?:prismgate|"prismgate"|'prismgate')\s*=/m.test(normalized)
  );
}

function renderDshYamlBlock(server: ReturnType<typeof buildMcpServerDefinition>): string {
  const argsLines =
    server.args.length > 0
      ? ['        args:', ...server.args.map((arg) => `          - ${JSON.stringify(arg)}`)]
      : ['        args: []'];
  return [
    TOML_BEGIN_MARKER,
    '- insert: # prismgate',
    '    - id: prismgate-mcp-prismgate',
    `      name: ${JSON.stringify(DSH_MCP_PLUGIN)}`,
    '      config:',
    '        serverName: prismgate',
    '        transport: stdio',
    `        command: ${JSON.stringify(server.command)}`,
    ...argsLines,
    '        env:',
    `          PRISMGATE_API_BASE: ${JSON.stringify(server.env.PRISMGATE_API_BASE)}`,
    `          PRISMGATE_API_KEY_FILE: ${JSON.stringify(server.env.PRISMGATE_API_KEY_FILE)}`,
    `        toolCallTimeoutMs: ${DEFAULT_MCP_TOOL_TIMEOUT_MS}`,
    TOML_END_MARKER,
  ].join('\n');
}

function hasUnmanagedDshConflict(raw: string): boolean {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const uncommented = trimmed.replace(/\s+#.*$/, '');
    if (/(?:^|[{\s,])serverName:\s*["']?prismgate["']?(?:$|[}\s,])/.test(uncommented)) {
      return true;
    }
  }
  return false;
}

function isUnsupportedDshYamlStructure(raw: string): boolean {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed === '---' || trimmed === '...') continue;
    if (trimmed === '[]' || trimmed.startsWith('- ') || trimmed === '-') return false;
    // 流式非空数组 [ {...} ] 或顶层 YAML mapping（如 plugins: ...）
    return true;
  }
  return false;
}

function stripJsonCommentsAndTrailingCommas(raw: string): string {
  const text = raw.replace(/^\uFEFF/, '');
  let out = '';
  let inString = false;
  let escape = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (escape) {
        escape = false;
      } else if (ch === '\\') {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 1;
      while (i + 1 < text.length && text[i + 1] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 1;
      while (i + 1 < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') out += '\n';
        i += 1;
      }
      if (i + 1 < text.length) i += 1;
      continue;
    }
    out += ch;
  }

  // 清除对象或数组结束符前的尾逗号（同样避开字符串字面量）
  let cleaned = '';
  inString = false;
  escape = false;
  for (let i = 0; i < out.length; i++) {
    const ch = out[i];
    if (inString) {
      cleaned += ch;
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < out.length && /\s/.test(out[j])) j++;
      if (j < out.length && (out[j] === '}' || out[j] === ']')) {
        continue;
      }
    }
    cleaned += ch;
  }
  return cleaned;
}

function deepEqualJson(a: any, b: any): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, idx) => deepEqualJson(v, b[idx]));
  }
  if (typeof a === 'object') {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((k) => Object.hasOwn(b, k) && deepEqualJson(a[k], b[k]));
  }
  return false;
}

function isOpenCodeV2Layout(doc: Record<string, any>): boolean {
  const mcp = doc.mcp;
  if (!mcp || typeof mcp !== 'object' || Array.isArray(mcp)) return false;
  const servers = mcp.servers;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return false;
  // 若 servers 本身是 V1 服务器（含 type: 'local' | 'remote' 且有 command/url），不是 V2 布局
  if ((servers.type === 'local' || servers.type === 'remote') && (servers.command || servers.url)) {
    return false;
  }
  return true;
}

function defaultTimeoutForAgent(
  targetId: AgentTargetId,
  configPath: string,
): { key: string; value: number } | null {
  if (targetId === 'pi') {
    if (path.basename(configPath).toLowerCase() === 'mcp-adapter.json') {
      return { key: 'requestTimeoutMs', value: DEFAULT_MCP_TOOL_TIMEOUT_MS };
    }
    return { key: 'timeout', value: DEFAULT_MCP_TOOL_TIMEOUT_SEC };
  }
  if (targetId === 'cline' || targetId === 'zed') {
    return { key: 'timeout', value: DEFAULT_MCP_TOOL_TIMEOUT_SEC };
  }
  if (targetId === 'kimi') {
    return { key: 'toolTimeoutMs', value: DEFAULT_MCP_TOOL_TIMEOUT_MS };
  }
  return null;
}

function buildExpectedJsonEntry(
  format: Exclude<McpConfigFormat, 'codex-toml' | 'dsh-yaml'>,
  server: ReturnType<typeof buildMcpServerDefinition>,
  opts: { openCodeV2?: boolean } = {},
): Record<string, any> {
  if (format === 'opencode') {
    const entry: Record<string, any> = {
      type: 'local',
      command: [server.command, ...server.args],
      environment: {
        PRISMGATE_API_BASE: server.env.PRISMGATE_API_BASE,
        PRISMGATE_API_KEY_FILE: server.env.PRISMGATE_API_KEY_FILE,
      },
    };
    if (!opts.openCodeV2) entry.enabled = true;
    return entry;
  }
  if (format === 'copilot') {
    return {
      type: 'local',
      command: server.command,
      args: server.args,
      env: server.env,
      tools: ['*'],
    };
  }
  if (format === 'cline') {
    return {
      transport: {
        type: 'stdio',
        command: server.command,
        args: server.args,
        env: server.env,
      },
    };
  }
  if (format === 'mcpServers-stdio' || format === 'zcode') {
    return {
      type: 'stdio',
      command: server.command,
      args: server.args,
      env: server.env,
    };
  }
  // mcpServers & zed: { command, args, env }
  return server;
}

function mcpEntryMatches(
  format: Exclude<McpConfigFormat, 'codex-toml' | 'dsh-yaml'>,
  current: any,
  expected: Record<string, any>,
): boolean {
  if (!current || typeof current !== 'object' || Array.isArray(current)) return false;
  if (format === 'cline') {
    const curTransport = current.transport;
    const expTransport = expected.transport;
    if (!curTransport || typeof curTransport !== 'object' || Array.isArray(curTransport)) return false;
    return (
      curTransport.type === expTransport.type &&
      curTransport.command === expTransport.command &&
      deepEqualJson(curTransport.args, expTransport.args) &&
      deepEqualJson(curTransport.env, expTransport.env)
    );
  }
  if (format === 'opencode') {
    return (
      current.type === expected.type &&
      deepEqualJson(current.command, expected.command) &&
      deepEqualJson(current.environment, expected.environment)
    );
  }
  if (format === 'copilot') {
    return (
      current.type === expected.type &&
      current.command === expected.command &&
      deepEqualJson(current.args, expected.args) &&
      deepEqualJson(current.env, expected.env) &&
      Array.isArray(current.tools) &&
      current.tools.length > 0
    );
  }
  if (format === 'mcpServers-stdio' || format === 'zcode') {
    return (
      current.type === expected.type &&
      current.command === expected.command &&
      deepEqualJson(current.args, expected.args) &&
      deepEqualJson(current.env, expected.env)
    );
  }
  return (
    current.command === expected.command &&
    deepEqualJson(current.args, expected.args) &&
    deepEqualJson(current.env, expected.env)
  );
}

function mergeMcpEntry(
  format: Exclude<McpConfigFormat, 'codex-toml' | 'dsh-yaml'>,
  existing: any,
  expected: Record<string, any>,
  timeoutHint: { key: string; value: number } | null,
): Record<string, any> {
  const base: Record<string, any> =
    existing && typeof existing === 'object' && !Array.isArray(existing) ? { ...existing } : {};

  if (format === 'cline') {
    const prevTransport =
      base.transport && typeof base.transport === 'object' && !Array.isArray(base.transport)
        ? { ...base.transport }
        : {};
    base.transport = { ...prevTransport, ...expected.transport };
  } else if (format === 'copilot') {
    const prevTools = Array.isArray(base.tools) && base.tools.length > 0 ? base.tools : expected.tools;
    Object.assign(base, expected, { tools: prevTools });
  } else if (format === 'opencode') {
    const hadEnabled = typeof base.enabled === 'boolean';
    Object.assign(base, expected);
    if (hadEnabled && expected.enabled !== undefined) {
      base.enabled = existing.enabled;
    }
  } else {
    Object.assign(base, expected);
  }

  if (timeoutHint && base[timeoutHint.key] === undefined) {
    base[timeoutHint.key] = timeoutHint.value;
  }
  return base;
}

function getJsonMcpRootKey(format: Exclude<McpConfigFormat, 'codex-toml' | 'dsh-yaml' | 'zcode'>): string {
  if (format === 'opencode') return 'mcp';
  if (format === 'zed') return 'context_servers';
  return 'mcpServers';
}

function readJsonFileSafe(filePath: string): { exists: boolean; data: Record<string, any> | null; invalid: boolean } {
  if (!fs.existsSync(filePath)) return { exists: false, data: null, invalid: false };
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const stripped = stripJsonCommentsAndTrailingCommas(raw).trim();
    if (!stripped) return { exists: true, data: {}, invalid: false };
    const parsed = JSON.parse(stripped);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { exists: true, data: null, invalid: true };
    }
    return { exists: true, data: parsed, invalid: false };
  } catch {
    return { exists: true, data: null, invalid: true };
  }
}

function writeFileAtomic(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const rand = crypto.randomBytes(4).toString('hex');
  const tmpPath = `${filePath}.prismgate-${process.pid}-${Date.now()}-${rand}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

function inspectMcpConfigStatus(
  def: AgentTargetDef,
  homeDir: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  server: ReturnType<typeof buildMcpServerDefinition>,
): AgentIntegrationStatus['mcp'] {
  if (!def.mcpConfig) {
    return {
      supported: false,
      status: 'unsupported',
      configPath: null,
      format: null,
      note:
        def.id === 'openmausbot'
          ? 'OpenMausBot 没有可自动写入的 MCP 配置文件'
          : '请参考下方手动配置片段接入',
    };
  }
  const configPath = path.resolve(def.mcpConfig.configPath(homeDir, env, platform));
  const { format, note } = def.mcpConfig;

  if (format === 'codex-toml') {
    if (!fs.existsSync(configPath)) {
      return { supported: true, status: 'unconfigured', configPath, format, note };
    }
    const raw = fs.readFileSync(configPath, 'utf8').replace(/\r\n/g, '\n');
    const blockRegex = new RegExp(
      `${TOML_BEGIN_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${TOML_END_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
    );
    const match = raw.match(blockRegex);
    if (match) {
      const expected = renderCodexTomlBlock(server, { includeTimeout: def.id === 'codex' });
      return {
        supported: true,
        status: match[0].trim() === expected.trim() ? 'synced' : 'outdated',
        configPath,
        format,
        note,
      };
    }
    if (hasUnmanagedTomlConflict(raw)) {
      return { supported: true, status: 'conflict', configPath, format, note };
    }
    return { supported: true, status: 'unconfigured', configPath, format, note };
  }

  if (format === 'dsh-yaml') {
    const allPaths = (def.mcpConfig.allConfigPaths
      ? def.mcpConfig.allConfigPaths(homeDir, env, platform)
      : [configPath]
    ).map((p) => path.resolve(p));
    const expected = renderDshYamlBlock(server);
    const blockRegex = new RegExp(
      `${TOML_BEGIN_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${TOML_END_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
    );
    let anyManaged = false;
    let allSynced = allPaths.length > 0;
    for (const filePath of allPaths) {
      if (!fs.existsSync(filePath)) {
        allSynced = false;
        continue;
      }
      const raw = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
      const match = raw.match(blockRegex);
      if (match) {
        anyManaged = true;
        if (match[0].trim() !== expected.trim()) {
          allSynced = false;
        }
      } else {
        allSynced = false;
        if (hasUnmanagedDshConflict(raw) || isUnsupportedDshYamlStructure(raw)) {
          return { supported: true, status: 'conflict', configPath, format, note };
        }
      }
    }
    if (anyManaged) {
      return { supported: true, status: allSynced ? 'synced' : 'outdated', configPath, format, note };
    }
    return { supported: true, status: 'unconfigured', configPath, format, note };
  }

  const allJsonPaths = (def.mcpConfig.allConfigPaths
    ? def.mcpConfig.allConfigPaths(homeDir, env, platform)
    : [configPath]
  ).map((p) => path.resolve(p));

  let anyPresent = false;
  let allSynced = allJsonPaths.length > 0;
  for (const filePath of allJsonPaths) {
    const parsed = readJsonFileSafe(filePath);
    if (!parsed.exists) {
      allSynced = false;
      continue;
    }
    if (parsed.invalid || !parsed.data) {
      return { supported: true, status: 'conflict', configPath, format, note };
    }

    let current: any;
    let openCodeV2 = false;
    if (format === 'zcode') {
      const mcpObj = parsed.data.mcp;
      const serversObj = mcpObj && typeof mcpObj === 'object' ? mcpObj.servers : undefined;
      current = serversObj && typeof serversObj === 'object' ? serversObj.prismgate : undefined;
    } else if (format === 'opencode' && isOpenCodeV2Layout(parsed.data)) {
      openCodeV2 = true;
      current = parsed.data.mcp.servers.prismgate;
    } else {
      const rootKey = getJsonMcpRootKey(format);
      const bucket = parsed.data[rootKey];
      current = bucket && typeof bucket === 'object' ? bucket.prismgate : undefined;
    }

    if (!current) {
      allSynced = false;
      continue;
    }
    // Zed 扩展配置（仅含 settings，无 command/url）按冲突保护，绝不覆写
    if (
      format === 'zed' &&
      typeof current === 'object' &&
      !Array.isArray(current) &&
      !current.command &&
      !current.url
    ) {
      return { supported: true, status: 'conflict', configPath, format, note };
    }
    anyPresent = true;
    const expected = buildExpectedJsonEntry(format, server, { openCodeV2 });
    if (!mcpEntryMatches(format, current, expected)) {
      allSynced = false;
    }
  }

  if (!anyPresent) {
    return { supported: true, status: 'unconfigured', configPath, format, note };
  }
  return {
    supported: true,
    status: allSynced ? 'synced' : 'outdated',
    configPath,
    format,
    note,
  };
}

export function syncAgentMcp(
  params: LibraryOptions & {
    targetId: AgentTargetId;
  },
): {
  targetId: AgentTargetId;
  label: string;
  configPath: string;
  format: McpConfigFormat;
} {
  const homeDir = path.resolve(params.homeDir || os.homedir());
  const env = params.env || process.env;
  const platform = params.platform || process.platform;
  const def = getAgentDef(params.targetId);
  if (!def.mcpConfig) {
    throw new Error(`目标 ${def.label} 暂不支持自动写入 MCP 配置，请使用手动配置片段`);
  }

  ensureAgentLibrary(params);
  const server = buildMcpServerDefinition(params);
  const configPath = path.resolve(def.mcpConfig.configPath(homeDir, env, platform));
  const { format } = def.mcpConfig;

  if (format === 'codex-toml') {
    const existing = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : '';
    const blockRegex = new RegExp(
      `${TOML_BEGIN_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${TOML_END_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
    );
    const block = renderCodexTomlBlock(server, { includeTimeout: def.id === 'codex' });
    let next: string;
    if (blockRegex.test(existing)) {
      next = existing.replace(blockRegex, () => block);
    } else if (hasUnmanagedTomlConflict(existing)) {
      throw new Error('配置文件 config.toml 已存在手动编写的 [mcp_servers.prismgate]，已停止写入以避免覆盖');
    } else {
      const trimmed = existing.trimEnd();
      next = trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
    }
    writeFileAtomic(configPath, next);
    return { targetId: def.id, label: def.label, configPath, format };
  }

  if (format === 'dsh-yaml') {
    const allPaths = (def.mcpConfig.allConfigPaths
      ? def.mcpConfig.allConfigPaths(homeDir, env, platform)
      : [configPath]
    ).map((p) => path.resolve(p));
    const blockRegex = new RegExp(
      `${TOML_BEGIN_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${TOML_END_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
    );
    const block = renderDshYamlBlock(server);

    // 写入前先对全部 profile 文件完成预检，避免部分写入后失败
    const prepared: Array<{ filePath: string; next: string }> = [];
    for (const filePath of allPaths) {
      const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
      let next: string;
      if (blockRegex.test(existing)) {
        next = existing.replace(blockRegex, () => block);
      } else if (hasUnmanagedDshConflict(existing)) {
        throw new Error(`配置文件 ${filePath} 已存在手动编写的 prismgate MCP 插件条目，已停止写入以避免覆盖`);
      } else if (isUnsupportedDshYamlStructure(existing)) {
        throw new Error(`配置文件 ${filePath} 不是标准块级 YAML 列表结构，已停止写入以避免破坏原配置`);
      } else {
        const normalized = existing.replace(/\r\n/g, '\n');
        const trimmed = normalized.trim();
        if (!trimmed || trimmed === '[]') {
          next = `${block}\n`;
        } else if (/^---\s*\n\s*\[\]\s*$/.test(trimmed)) {
          next = `---\n${block}\n`;
        } else {
          next = `${normalized.trimEnd()}\n\n${block}\n`;
        }
      }
      prepared.push({ filePath, next });
    }
    for (const item of prepared) {
      writeFileAtomic(item.filePath, item.next);
    }
    return { targetId: def.id, label: def.label, configPath, format };
  }

  const allJsonPaths = (def.mcpConfig.allConfigPaths
    ? def.mcpConfig.allConfigPaths(homeDir, env, platform)
    : [configPath]
  ).map((p) => path.resolve(p));

  const prepared: Array<{ filePath: string; content: string }> = [];
  for (const filePath of allJsonPaths) {
    const parsed = readJsonFileSafe(filePath);
    if (parsed.invalid) {
      throw new Error(`配置文件 JSON 格式无效，已停止写入: ${filePath}`);
    }
    const doc: Record<string, any> = parsed.data ? { ...parsed.data } : {};
    const timeoutHint = defaultTimeoutForAgent(def.id, filePath);

    if (format === 'zcode') {
      const prevMcp = doc.mcp && typeof doc.mcp === 'object' && !Array.isArray(doc.mcp) ? { ...doc.mcp } : {};
      const prevServers =
        prevMcp.servers && typeof prevMcp.servers === 'object' && !Array.isArray(prevMcp.servers)
          ? { ...prevMcp.servers }
          : {};
      const expected = buildExpectedJsonEntry(format, server);
      prevServers.prismgate = mergeMcpEntry(format, prevServers.prismgate, expected, timeoutHint);
      prevMcp.servers = prevServers;
      doc.mcp = prevMcp;
    } else if (format === 'opencode' && isOpenCodeV2Layout(doc)) {
      const prevMcp = { ...doc.mcp };
      const prevServers = { ...prevMcp.servers };
      const expected = buildExpectedJsonEntry(format, server, { openCodeV2: true });
      prevServers.prismgate = mergeMcpEntry(format, prevServers.prismgate, expected, timeoutHint);
      prevMcp.servers = prevServers;
      doc.mcp = prevMcp;
    } else {
      const rootKey = getJsonMcpRootKey(format);
      const prevBucket =
        doc[rootKey] && typeof doc[rootKey] === 'object' && !Array.isArray(doc[rootKey]) ? { ...doc[rootKey] } : {};
      const existingEntry = prevBucket.prismgate;
      if (
        format === 'zed' &&
        existingEntry &&
        typeof existingEntry === 'object' &&
        !Array.isArray(existingEntry) &&
        !existingEntry.command &&
        !existingEntry.url
      ) {
        throw new Error(`配置文件 ${filePath} 中存在同名的 Zed 扩展 context_servers.prismgate，已停止写入`);
      }
      const expected = buildExpectedJsonEntry(format, server);
      prevBucket.prismgate = mergeMcpEntry(format, existingEntry, expected, timeoutHint);
      doc[rootKey] = prevBucket;
    }
    prepared.push({ filePath, content: JSON.stringify(doc, null, 2) + '\n' });
  }

  for (const item of prepared) {
    writeFileAtomic(item.filePath, item.content);
  }
  return { targetId: def.id, label: def.label, configPath, format };
}

export function removeAgentMcp(params: {
  targetId: AgentTargetId;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}): {
  targetId: AgentTargetId;
  label: string;
  configPath: string;
  removed: boolean;
} {
  const homeDir = path.resolve(params.homeDir || os.homedir());
  const env = params.env || process.env;
  const platform = params.platform || process.platform;
  const def = getAgentDef(params.targetId);
  if (!def.mcpConfig) {
    throw new Error(`目标 ${def.label} 未启用自动 MCP 配置`);
  }

  const configPath = path.resolve(def.mcpConfig.configPath(homeDir, env, platform));
  const { format } = def.mcpConfig;

  if (format === 'dsh-yaml') {
    const allPaths = (def.mcpConfig.allConfigPaths
      ? def.mcpConfig.allConfigPaths(homeDir, env, platform)
      : [configPath]
    ).map((p) => path.resolve(p));
    const blockRegex = new RegExp(
      `\\n*${TOML_BEGIN_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${TOML_END_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n*`,
    );
    let removed = false;
    for (const filePath of allPaths) {
      if (!fs.existsSync(filePath)) continue;
      const existing = fs.readFileSync(filePath, 'utf8');
      if (!blockRegex.test(existing)) continue;
      const next = existing.replace(blockRegex, '\n').trim();
      // DSH 要求 patch 文件始终是合法 YAML 列表，空列表写回 []
      writeFileAtomic(filePath, next ? `${next}\n` : '[]\n');
      removed = true;
    }
    return { targetId: def.id, label: def.label, configPath, removed };
  }

  if (format === 'codex-toml') {
    if (!fs.existsSync(configPath)) {
      return { targetId: def.id, label: def.label, configPath, removed: false };
    }
    const existing = fs.readFileSync(configPath, 'utf8');
    const blockRegex = new RegExp(
      `\\n*${TOML_BEGIN_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${TOML_END_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n*`,
    );
    if (!blockRegex.test(existing)) {
      return { targetId: def.id, label: def.label, configPath, removed: false };
    }
    const next = existing.replace(blockRegex, '\n').trim();
    writeFileAtomic(configPath, next ? `${next}\n` : '');
    return { targetId: def.id, label: def.label, configPath, removed: true };
  }

  const allJsonPaths = (def.mcpConfig.allConfigPaths
    ? def.mcpConfig.allConfigPaths(homeDir, env, platform)
    : [configPath]
  ).map((p) => path.resolve(p));

  let removed = false;
  for (const filePath of allJsonPaths) {
    if (!fs.existsSync(filePath)) continue;
    const parsed = readJsonFileSafe(filePath);
    if (parsed.invalid || !parsed.data) {
      throw new Error(`配置文件 JSON 格式无效，无法自动移除: ${filePath}`);
    }
    if (format === 'zcode') {
      const mcpObj = parsed.data.mcp;
      const serversObj = mcpObj && typeof mcpObj === 'object' ? mcpObj.servers : undefined;
      if (!serversObj || typeof serversObj !== 'object' || !Object.hasOwn(serversObj, 'prismgate')) {
        continue;
      }
      const nextServers = { ...serversObj };
      delete nextServers.prismgate;
      const nextDoc = { ...parsed.data, mcp: { ...mcpObj, servers: nextServers } };
      writeFileAtomic(filePath, JSON.stringify(nextDoc, null, 2) + '\n');
      removed = true;
      continue;
    }

    let fileChanged = false;
    const nextDoc: Record<string, any> = { ...parsed.data };
    if (format === 'opencode' && isOpenCodeV2Layout(parsed.data)) {
      const serversObj = parsed.data.mcp.servers;
      if (Object.hasOwn(serversObj, 'prismgate')) {
        const nextServers = { ...serversObj };
        delete nextServers.prismgate;
        nextDoc.mcp = { ...parsed.data.mcp, servers: nextServers };
        fileChanged = true;
      }
    }
    const rootKey = getJsonMcpRootKey(format);
    const bucket = nextDoc[rootKey];
    if (bucket && typeof bucket === 'object' && Object.hasOwn(bucket, 'prismgate')) {
      const nextBucket = { ...bucket };
      delete nextBucket.prismgate;
      nextDoc[rootKey] = nextBucket;
      fileChanged = true;
    }
    if (fileChanged) {
      writeFileAtomic(filePath, JSON.stringify(nextDoc, null, 2) + '\n');
      removed = true;
    }
  }
  return { targetId: def.id, label: def.label, configPath, removed };
}

export function refreshOutdatedSkillCopies(
  options: LibraryOptions = {},
): {
  refreshed: Array<{ targetId: string; label: string; installDir: string }>;
} {
  const homeDir = path.resolve(options.homeDir || os.homedir());
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const lib = ensureAgentLibrary(options);
  const inspected = inspectAgentIntegrations({ ...options, homeDir, env, platform, libraryRoot: lib.paths.libraryRoot });
  const refreshed: Array<{ targetId: string; label: string; installDir: string }> = [];
  const seenDirs = new Set<string>();

  for (const agent of inspected) {
    if (!agent.skill.supported || agent.skill.status !== 'outdated' || !agent.skill.installDir) continue;
    const dirKey = platform === 'win32' ? agent.skill.installDir.toLowerCase() : agent.skill.installDir;
    if (seenDirs.has(dirKey)) continue;
    // 仅自动刷新未改动的纯托管副本（或 Claude Desktop / OpenMausBot 受管副本）
    if (!isPureManagedSkillCopy(agent.skill.installDir)) continue;
    seenDirs.add(dirKey);
    try {
      if (agent.isCustom && agent.skill.skillsDir) {
        const res = linkAgentSkill({
          ...options,
          targetId: 'custom',
          customDir: agent.skill.skillsDir,
          deliveryMode: 'copy',
          homeDir,
          env,
          platform,
        });
        refreshed.push({ targetId: agent.id, label: agent.label, installDir: res.installDir });
      } else {
        const res = linkAgentSkill({
          ...options,
          targetId: agent.id as AgentTargetId,
          deliveryMode: agent.skill.copyOnly ? 'copy' : 'copy',
          homeDir,
          env,
          platform,
        });
        refreshed.push({ targetId: agent.id, label: agent.label, installDir: res.installDir });
      }
    } catch {}
  }
  return { refreshed };
}

export function linkAllDetectedSkills(
  options: LibraryOptions = {},
): {
  linked: Array<{ targetId: string; label: string; installDir: string; deliveryMode: SkillDeliveryMode }>;
  skipped: string[];
  failed: Array<{ targetId: string; label: string; reason: string }>;
} {
  const homeDir = path.resolve(options.homeDir || os.homedir());
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const lib = ensureAgentLibrary(options);
  const inspectedList = inspectAgentIntegrations({
    ...options,
    homeDir,
    env,
    platform,
    libraryRoot: lib.paths.libraryRoot,
  });
  const inspectedMap = new Map(inspectedList.map((item) => [item.id, item]));

  const linked: Array<{ targetId: string; label: string; installDir: string; deliveryMode: SkillDeliveryMode }> = [];
  const skipped: string[] = [];
  const failed: Array<{ targetId: string; label: string; reason: string }> = [];
  const seenDirs = new Set<string>();

  for (const def of AGENT_TARGETS) {
    const status = inspectedMap.get(def.id);
    if (!status || !status.detected || !status.skill.supported || !status.skill.installDir) {
      skipped.push(def.id);
      continue;
    }
    const alreadyUpToDate = status.skill.copyOnly
      ? status.skill.status === 'copied'
      : status.skill.status === 'linked';
    if (alreadyUpToDate) {
      skipped.push(def.id);
      continue;
    }
    const dirKey = platform === 'win32' ? status.skill.installDir.toLowerCase() : status.skill.installDir;
    if (seenDirs.has(dirKey)) {
      skipped.push(def.id);
      continue;
    }
    seenDirs.add(dirKey);
    try {
      const res = linkAgentSkill({ ...options, targetId: def.id, homeDir, env, platform });
      linked.push({
        targetId: def.id,
        label: def.label,
        installDir: res.installDir,
        deliveryMode: res.deliveryMode,
      });
    } catch (err) {
      failed.push({
        targetId: def.id,
        label: def.label,
        reason: (err as Error)?.message || String(err),
      });
    }
  }
  for (const custom of options.customTargets || []) {
    try {
      const res = linkAgentSkill({ ...options, targetId: 'custom', customDir: custom.skillsDir, homeDir, env, platform });
      linked.push({
        targetId: custom.id,
        label: custom.label,
        installDir: res.installDir,
        deliveryMode: res.deliveryMode,
      });
    } catch (err) {
      skipped.push(custom.id);
      failed.push({
        targetId: custom.id,
        label: custom.label,
        reason: (err as Error)?.message || String(err),
      });
    }
  }
  return { linked, skipped, failed };
}

export function syncAllDetectedMcp(
  options: LibraryOptions = {},
): {
  synced: Array<{ targetId: AgentTargetId; label: string; configPath: string }>;
  skipped: AgentTargetId[];
  conflicts: Array<{ targetId: AgentTargetId; label: string; reason: string }>;
} {
  const homeDir = path.resolve(options.homeDir || os.homedir());
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  ensureAgentLibrary(options);
  const server = buildMcpServerDefinition(options);

  const synced: Array<{ targetId: AgentTargetId; label: string; configPath: string }> = [];
  const skipped: AgentTargetId[] = [];
  const conflicts: Array<{ targetId: AgentTargetId; label: string; reason: string }> = [];

  for (const def of AGENT_TARGETS) {
    const detected = def.detectPaths(homeDir, env, platform).some((p) => fs.existsSync(p));
    if (!detected || !def.mcpConfig) {
      skipped.push(def.id);
      continue;
    }
    const current = inspectMcpConfigStatus(def, homeDir, env, platform, server);
    if (current.status === 'synced') {
      skipped.push(def.id);
      continue;
    }
    if (current.status === 'conflict') {
      conflicts.push({
        targetId: def.id,
        label: def.label,
        reason: '配置文件存在手动 prismgate 节点或 JSON 格式异常，已跳过以避免覆盖',
      });
      continue;
    }
    try {
      const res = syncAgentMcp({ ...options, targetId: def.id, homeDir, env, platform });
      synced.push({ targetId: def.id, label: def.label, configPath: res.configPath });
    } catch (err) {
      conflicts.push({
        targetId: def.id,
        label: def.label,
        reason: (err as Error)?.message || String(err),
      });
    }
  }

  return { synced, skipped, conflicts };
}

export function inspectAgentIntegrations(options: LibraryOptions = {}): AgentIntegrationStatus[] {
  const homeDir = path.resolve(options.homeDir || os.homedir());
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const libPaths = resolveLibraryPaths(options.libraryRoot || resolveDefaultLibraryRoot());
  const libraryHash = computeSkillFilesHash(libPaths.skillDir);
  const server = buildMcpServerDefinition(options);
  const hasAntigravity = isAntigravityDetected(homeDir);

  const builtin: AgentIntegrationStatus[] = AGENT_TARGETS.map((def) => {
    const detected = def.detectPaths(homeDir, env, platform).some((p) => fs.existsSync(p));
    const skillKind = def.skillKind || 'standard';

    let skillInfo: AgentIntegrationStatus['skill'];
    const rawSkillsDir = def.skillDir ? def.skillDir(homeDir, env, platform) : null;
    if (!rawSkillsDir) {
      const copyOnly = def.skillDelivery === 'copy-only';
      skillInfo = {
        supported: false,
        status: 'unsupported',
        deliveryMode: copyOnly ? 'copy' : 'symlink',
        copyOnly,
        copyReason:
          skillKind === 'claude-desktop'
            ? '只能用副本：未检测到 Cowork 技能插件目录（请先在 Claude Desktop 启用 Cowork）'
            : def.skillCopyReason || null,
        skillsDir: null,
        installDir: null,
        linkTarget: null,
        installedVersion: null,
      };
    } else {
      const skillsDir = path.resolve(rawSkillsDir);
      const installDir = path.join(skillsDir, PRISM_SKILL_NAME);
      const sharedWithAntigravity =
        hasAntigravity && isSharedAgentsSkillsDir(skillsDir, homeDir, platform);
      const copyOnly = def.skillDelivery === 'copy-only' || sharedWithAntigravity;
      const deliveryMode: SkillDeliveryMode = copyOnly ? 'copy' : 'symlink';
      const copyReason =
        def.skillCopyReason ||
        (sharedWithAntigravity
          ? '只能用副本：本机已安装 Antigravity，共享目录 ~/.agents/skills 自动改用副本以免被拦截'
          : null);

      let extraIndexValid = true;
      let forceOutdated = false;
      if (skillKind === 'claude-desktop') {
        const roots = resolveClaudeDesktopSkillRoots(homeDir, env, platform);
        const rootStates = roots.map((r) => {
          const p = path.join(r, 'skills', PRISM_SKILL_NAME);
          const exists = fs.existsSync(p);
          const valid = exists && computeSkillFilesHash(p) === libraryHash && claudeDesktopManifestHasSkill(r);
          return { exists, valid };
        });
        extraIndexValid = roots.length > 0 && rootStates.every((s) => s.valid);
        // 多账号场景下若部分账号已安装、首账号尚未安装，报告为 outdated 而非 unlinked
        if (rootStates.some((s) => s.exists) && !rootStates[0]?.exists) {
          forceOutdated = true;
        }
      } else if (skillKind === 'openmausbot') {
        const dataDir = resolveEnvDir(env, 'OMB_DATA_DIR', path.join(homeDir, '.openmausbot'));
        extraIndexValid = openMausBotIndexMatches(dataDir, installDir);
      }

      const inspected = inspectSingleSkillPath(installDir, libPaths.skillDir, {
        copyOnly,
        libraryHash,
        extraIndexValid,
      });
      skillInfo = {
        supported: true,
        status: forceOutdated ? 'outdated' : inspected.status,
        deliveryMode,
        copyOnly,
        copyReason,
        skillsDir,
        installDir,
        linkTarget: inspected.linkTarget,
        installedVersion: inspected.installedVersion,
      };
    }

    const mcpInfo = inspectMcpConfigStatus(def, homeDir, env, platform, server);
    return {
      id: def.id,
      label: def.label,
      description: def.description,
      detected,
      skill: skillInfo,
      mcp: mcpInfo,
    };
  });

  const customList: AgentIntegrationStatus[] = [];
  const seen = new Set<string>();
  for (const item of options.customTargets || []) {
    if (!item || typeof item.skillsDir !== 'string' || !item.skillsDir.trim()) continue;
    let normalized: CustomSkillTarget;
    try {
      normalized = normalizeCustomSkillTarget(item.skillsDir, item.label);
    } catch {
      continue;
    }
    if (seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    const installDir = path.join(normalized.skillsDir, PRISM_SKILL_NAME);
    const inspected = inspectSingleSkillPath(installDir, libPaths.skillDir, {
      copyOnly: false,
      libraryHash,
    });
    customList.push({
      id: normalized.id,
      label: normalized.label,
      description: `自定义目录 · ${normalized.skillsDir}`,
      detected: true,
      isCustom: true,
      skill: {
        supported: true,
        status: inspected.status,
        deliveryMode: 'symlink',
        copyOnly: false,
        copyReason: null,
        skillsDir: normalized.skillsDir,
        installDir,
        linkTarget: inspected.linkTarget,
        installedVersion: inspected.installedVersion,
      },
      mcp: {
        supported: false,
        status: 'unsupported',
        configPath: null,
        format: null,
        note: '自定义目录仅管理 Skill 符号链接',
      },
    });
  }

  return [...builtin, ...customList];
}

// 兼容导出：installAgentSkill / uninstallAgentSkill 默认走托管库符号链接方式
export const installAgentSkill = linkAgentSkill;
export const uninstallAgentSkill = unlinkAgentSkill;

export function buildSkillBundleInfo(options: LibraryOptions = {}) {
  const baseUrl = normalizeLocalBaseUrl(options.baseUrl);
  const lib = ensureAgentLibrary({ ...options, baseUrl });
  const agents = inspectAgentIntegrations({ ...options, baseUrl, libraryRoot: lib.paths.libraryRoot });

  // 按「已检测优先」排序，保持内部顺序稳定
  const sortedAgents = [...agents].sort((a, b) => Number(b.detected) - Number(a.detected));

  return {
    skillName: PRISM_SKILL_NAME,
    version: PRISM_SKILL_VERSION,
    baseUrl,
    managedKeyReady: Boolean(typeof options.apiKeyFile === 'string' && options.apiKeyFile.trim()),
    managedKeyFile: typeof options.apiKeyFile === 'string' && options.apiKeyFile.trim() ? options.apiKeyFile.trim() : null,
    library: {
      root: lib.paths.libraryRoot,
      skillDir: lib.paths.skillDir,
      skillFilePath: lib.paths.skillFilePath,
      scriptFilePath: lib.paths.scriptFilePath,
      mcpManifestPath: lib.paths.mcpManifestPath,
    },
    skillMarkdown: lib.skillMarkdown,
    scriptSource: lib.scriptSource,
    mcpManifest: lib.mcpManifest,
    skillFiles: [
      { path: 'SKILL.md', content: lib.skillMarkdown },
      { path: 'scripts/prismgate.mjs', content: lib.scriptSource },
    ],
    agents: sortedAgents,
    quickCommands: {
      checkModels: 'node scripts/prismgate.mjs models',
      generateImage:
        'node scripts/prismgate.mjs image --prompt "极简玻璃棱镜折射彩虹光束" --aspect-ratio 16:9 --save ./prism.png',
      routePreview: 'node scripts/prismgate.mjs route --model auto/image-best --strategy balanced',
    },
  };
}
