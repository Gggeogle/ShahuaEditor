import type { LevelSource } from '../../shared/models/level';
import type {
  FolderProjectContext,
  ProjectFileEntry,
  SaveAllResult,
  SaveLevelResult,
  SvnCommandResult,
  SvnInfo,
  SvnStatusEntry,
  ValidationReport
} from '../../shared/models/project';
import type { BrowseEntry } from '../../server/api/fs-api';

interface ApiEnvelope<T> {
  ok: boolean;
  error?: string;
  [key: string]: unknown;
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json() as ApiEnvelope<T>
    : null;
  if (!response.ok) {
    const message = (data && 'error' in data && typeof data.error === 'string') ? data.error : `请求失败（${response.status}）`;
    throw new Error(message);
  }
  return data as T;
}

function fileParam(fileName: string): string {
  return encodeURIComponent(fileName);
}

export const api = {
  openProject(root: string): Promise<{ context: FolderProjectContext }> {
    return request('/api/project/open', { method: 'POST', body: JSON.stringify({ root }) });
  },
  createProject(parent: string, name: string): Promise<{ context: FolderProjectContext }> {
    return request('/api/project/create', { method: 'POST', body: JSON.stringify({ parent, name }) });
  },
  getProject(): Promise<{ context: FolderProjectContext | null }> {
    return request('/api/project/current');
  },
  scanProject(): Promise<{
    scan: { levels: ProjectFileEntry[]; added: ProjectFileEntry[]; removed: string[]; errors: string[] };
  }> {
    return request('/api/project/scan', { method: 'POST', body: JSON.stringify({}) });
  },
  validateProject(): Promise<{ report: { valid: boolean; issues: string[] } }> {
    return request('/api/project/validate', { method: 'POST', body: JSON.stringify({}) });
  },
  saveAll(levels: Array<{ fileName: string; source: LevelSource }>): Promise<{ result: SaveAllResult }> {
    return request('/api/project/save-all', { method: 'POST', body: JSON.stringify({ levels }) });
  },
  listLevels(): Promise<{ levels: ProjectFileEntry[] }> {
    return request('/api/levels');
  },
  getLevel(fileName: string): Promise<{ source: LevelSource }> {
    return request(`/api/levels/${fileParam(fileName)}`);
  },
  createLevel(dir?: string): Promise<{ source: LevelSource }> {
    return request('/api/levels', { method: 'POST', body: JSON.stringify({ dir: dir ?? '' }) });
  },
  saveLevel(fileName: string, source: LevelSource): Promise<{ result: SaveLevelResult }> {
    return request(`/api/levels/${fileParam(fileName)}`, { method: 'PUT', body: JSON.stringify(source) });
  },
  deleteLevel(fileName: string): Promise<{ ok: boolean }> {
    return request(`/api/levels/${fileParam(fileName)}`, { method: 'DELETE' });
  },
  cloneLevel(fileName: string): Promise<{ source: LevelSource }> {
    return request(`/api/levels/${fileParam(fileName)}/clone`, { method: 'POST', body: JSON.stringify({}) });
  },
  validateLevel(fileName: string): Promise<{ report: ValidationReport }> {
    return request(`/api/levels/${fileParam(fileName)}/validate`, { method: 'POST', body: JSON.stringify({}) });
  },
  browseDirectory(dirPath?: string): Promise<{
    ok: boolean;
    path: string | null;
    parent: string | null;
    drives: string[];
    entries: BrowseEntry[];
  }> {
    const query = dirPath ? `?path=${encodeURIComponent(dirPath)}` : '';
    return request(`/api/fs/browse${query}`);
  },
  svnInfo(): Promise<{ ok: boolean; info?: SvnInfo; error?: string }> {
    return request('/api/svn/info');
  },
  svnStatus(): Promise<{ ok: boolean; entries?: SvnStatusEntry[]; error?: string }> {
    return request('/api/svn/status');
  },
  svnGetRoot(): Promise<{ ok: boolean; root: string }> {
    return request('/api/svn/root');
  },
  svnSetRoot(root: string): Promise<{ ok: boolean; root: string }> {
    return request('/api/svn/root', { method: 'POST', body: JSON.stringify({ root }) });
  },
  svnUpdate(): Promise<{ ok: boolean; result: SvnCommandResult }> {
    return request('/api/svn/update', { method: 'POST', body: JSON.stringify({}) });
  },
  svnAdd(paths: string[]): Promise<{ ok: boolean; result: SvnCommandResult }> {
    return request('/api/svn/add', { method: 'POST', body: JSON.stringify({ paths }) });
  },
  svnCommit(message: string, paths?: string[]): Promise<{ ok: boolean; result: SvnCommandResult }> {
    return request('/api/svn/commit', { method: 'POST', body: JSON.stringify({ message, paths: paths ?? [] }) });
  },
  svnCleanup(paths?: string[]): Promise<{ ok: boolean; result: SvnCommandResult }> {
    return request('/api/svn/cleanup', { method: 'POST', body: JSON.stringify({ paths: paths ?? [] }) });
  },
  async svnDiff(fileName: string): Promise<string> {
    const response = await fetch(`/api/svn/diff?path=${encodeURIComponent(fileName)}`);
    if (!response.ok) throw new Error((await response.text()) || 'svn diff 失败');
    return response.text();
  }
};
