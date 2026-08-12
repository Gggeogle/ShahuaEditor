import { buildLevelSource, type LevelDocument } from '../core/serialization/source-serializer';
import type { GameExportMeta, LevelSource } from '../shared/models/level';
import type { EditorStore } from './store/editor-store';

/** 将编辑器内存状态构建为可保存的 LevelSource。 */
export function buildSourceFromEditorStore(store: EditorStore): LevelSource {
  const state = store.state;
  const document: LevelDocument = {
    grids: {
      size: state.document.grids.size,
      upperRows: state.document.grids.upperRows,
      sandGrid: state.document.grids.sandGrid,
      upperGrid: state.document.grids.upperGrid
    },
    buckets: state.document.buckets,
    bucketRows: state.document.bucketRows,
    bucketCols: state.document.bucketCols,
    capacityRules: state.document.capacityRules,
    spacingX: state.document.spacingX,
    spacingY: state.document.spacingY,
    generator: state.document.generator,
    imageSource: state.document.imageSource,
    gameplay: state.document.gameplay,
    analysisSettings: state.document.analysisSettings
  };
  const editor = state.gameExport?.editor && typeof state.gameExport.editor === 'object'
    ? { ...(state.gameExport.editor as Record<string, unknown>) }
    : {};
  const gameExport: GameExportMeta = {
    ...state.gameExport,
    editor: {
      ...editor,
      generationMeta: state.generationMeta ?? undefined
    }
  };
  return buildLevelSource({
    levelId: state.levelId,
    runtimeConfigId: state.runtimeConfigId,
    displayName: state.displayName,
    gameExport,
    document
  });
}
