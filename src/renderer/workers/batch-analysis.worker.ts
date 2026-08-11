import { analyzeLevel, type BatchAnalysisInput } from '../../core/simulation/batch-analyzer';
import type { BatchAnalysisSettings, BatchAnalysisResult } from '../../shared/models/simulation';

export interface BatchWorkerRequest {
  id: number;
  input: BatchAnalysisInput;
  settings: BatchAnalysisSettings;
}

export interface BatchWorkerResponse {
  id: number;
  results: BatchAnalysisResult;
}

self.onmessage = (event: MessageEvent<BatchWorkerRequest>) => {
  const { id, input, settings } = event.data;
  const results = analyzeLevel(input, settings);
  const response: BatchWorkerResponse = { id, results };
  (self as unknown as Worker).postMessage(response);
};
