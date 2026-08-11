import type { LevelSummary, ProjectManifest, ValidationReport } from '../../shared/models/project';

/** 校验项目清单：ID 唯一性、运行配置 ID 唯一性、文件路径唯一性与排序。 */
export function validateProjectManifest(manifest: ProjectManifest): ValidationReport {
  const issues: ValidationReport['issues'] = [];
  const add = (severity: 'error' | 'warning', code: string, message: string) => {
    issues.push({ severity, code, message });
  };

  if (!manifest.projectId || !manifest.projectName) {
    add('error', 'missing_project_meta', '项目缺少 projectId 或 projectName。');
  }
  const seenLevelIds = new Map<string, number>();
  const seenRuntimeIds = new Map<string, number>();
  const seenSourceFiles = new Map<string, number>();
  const seenRuntimeFiles = new Map<string, number>();

  manifest.levels.forEach((level, index) => {
    const position = `levels[${index}]`;
    if (!level.levelId) add('error', 'missing_level_id', `${position} 缺少 levelId。`);
    if (!level.runtimeConfigId) add('error', 'missing_runtime_id', `${position} 缺少 runtimeConfigId。`);
    if (!level.sourceFile) add('error', 'missing_source_file', `${position} 缺少 sourceFile。`);
    if (!level.runtimeFile) add('error', 'missing_runtime_file', `${position} 缺少 runtimeFile。`);

    const track = (map: Map<string, number>, key: string, field: string) => {
      const previous = map.get(key);
      if (previous !== undefined) {
        add('error', 'duplicate_value', `${field}「${key}」重复（levels[${previous}] 与 ${position}）。`);
      } else {
        map.set(key, index);
      }
    };
    track(seenLevelIds, level.levelId, 'levelId');
    track(seenRuntimeIds, level.runtimeConfigId, 'runtimeConfigId');
    track(seenSourceFiles, level.sourceFile, 'sourceFile');
    track(seenRuntimeFiles, level.runtimeFile, 'runtimeFile');
  });

  const sorted = manifest.levels
    .map((level, index) => ({ level, index }))
    .sort((a, b) => (a.level.order ?? 0) - (b.level.order ?? 0) || a.level.levelId.localeCompare(b.level.levelId));
  for (let i = 0; i < sorted.length; i += 1) {
    if (sorted[i]!.index !== i) {
      add('warning', 'manifest_unsorted', `关卡清单未按 order → levelId 稳定排序（第 ${i + 1} 项）。`);
      break;
    }
  }
  return { valid: issues.every(issue => issue.severity !== 'error'), issues };
}

export function sortLevelSummaries(levels: LevelSummary[]): LevelSummary[] {
  return levels
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.levelId.localeCompare(b.levelId));
}
