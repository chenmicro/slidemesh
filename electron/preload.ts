import { contextBridge, ipcRenderer } from 'electron';
import type { ApiRequest, ApiResponse, CoreEvent, Method } from '../src/core/api/types';

contextBridge.exposeInMainWorld('slidemesh', {
  invoke<M extends Method>(request: ApiRequest<M>): Promise<ApiResponse<M>> {
    return ipcRenderer.invoke('core:invoke', request) as Promise<ApiResponse<M>>;
  },
  on(listener: (event: CoreEvent) => void): () => void {
    const handler = (_event: Electron.IpcRendererEvent, event: CoreEvent): void => listener(event);
    ipcRenderer.on('core:event', handler);
    return () => ipcRenderer.removeListener('core:event', handler);
  },
});
