import type { LevelSource } from './level';

export interface ProjectPaths {
  sourceLevels: string;
  runtimeLevels: string;
  sourceImages: string;
  reports: string;
}

export interface SvnConfig {
  enabled: boolean;
  workingCopyRoot: string;
  autoAddNewFiles: boolean;
  requireUpdateBeforeCommit: boolean;
}

export interface LevelSummary {
  levelId: string;
  runtimeConfigId: string;
  sourceFile: string;
  runtimeFile: string;
  enabled: boolean;
  order: number;
  displayName?: string;
}

export interface ProjectManifest {
  schemaVersion: number;
  projectId: string;
  projectName: string;
  paletteVersion: number;
  paths: ProjectPaths;
  runtimeNaming: 'runtimeConfigId';
  svn: SvnConfig;
  levels: LevelSummary[];
}

export interface ProjectContext {
  root: string;
  manifest: ProjectManifest;
}

/** 关卡目录模型：项目 = 一个文件夹，目录内每个 .json 文件即一个关卡配置。 */
export interface ProjectFileEntry {
  fileName: string;
  levelName: string;
  runtimeConfigId: string;
  status: 'ok' | 'error';
  error?: string;
  order: number;
}

export interface FolderProject {
  schemaVersion: number;
  projectKey: string;
  projectName: string;
  root: string;
  levels: ProjectFileEntry[];
}

export interface FolderProjectContext {
  root: string;
  projectKey: string;
  projectName: string;
  levels: ProjectFileEntry[];
}

export interface CreateLevelInput {
  levelId?: string;
  runtimeConfigId?: string;
  displayName?: string;
  /** 为空时使用内置模板。 */
  template?: LevelSource | null;
}

export interface SaveLevelResult {
  levelId: string;
  saved: boolean;
  runtimeBuilt: boolean;
  warnings: string[];
  errors: string[];
}

export interface SaveAllResult {
  savedCount: number;
  skippedCount: number;
  warnings: string[];
  errors: string[];
}

export interface BuildResult {
  levelId: string;
  runtimeFile: string;
  ok: boolean;
  hash: string;
}

export interface BuildAllResult {
  builtCount: number;
  results: BuildResult[];
  errors: string[];
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  path?: string;
}

export interface ValidationReport {
  valid: boolean;
  issues: ValidationIssue[];
}

export interface SvnStatusEntry {
  path: string;
  status: string;
  statusText: string;
  revision?: string;
}

export interface SvnInfo {
  url: string;
  revision: string;
  root: string;
}

export interface SvnCommandResult {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
}

export type SvnStatusKind = 'M' | 'A' | 'D' | '!' | 'C' | '?' | 'I' | ' ' | '~';
