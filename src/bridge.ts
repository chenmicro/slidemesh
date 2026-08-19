import type { ApiRequest, ApiResponse, CoreEvent, Method } from './core/api/types';

export interface SlideMeshBridge {
  invoke<M extends Method>(request: ApiRequest<M>): Promise<ApiResponse<M>>;
  on(listener: (event: CoreEvent) => void): () => void;
}

declare global {
  interface Window {
    slidemesh?: SlideMeshBridge;
  }
}

export {};
