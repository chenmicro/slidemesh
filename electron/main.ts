import { app, BrowserWindow, ipcMain } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiError } from '../src/core/api/errors';
import { CoreBroker, type SourceFile } from '../src/core/api/broker';
import type { ApiRequest, ApiResponse, CoreEvent } from '../src/core/api/types';
import { runBrowserExport } from './export';
import { IngestWorker } from './ingest';
import { FileWorkspace } from './workspace';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
process.env.APP_ROOT = path.join(__dirname, '..');

export const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL'];
export const MAIN_DIST = path.join(process.env.APP_ROOT, 'dist-electron');
export const RENDERER_DIST = path.join(process.env.APP_ROOT, 'dist');
process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL ? path.join(process.env.APP_ROOT, 'public') : RENDERER_DIST;

const PRELOAD_PATH = path.join(__dirname, 'preload.mjs');
const INGEST_WORKER_PATH = path.join(__dirname, 'ingest-worker.js');
const activeWorkspace = new FileWorkspace(path.join(process.env.APP_ROOT, 'workspace'));
const windows = new Set<BrowserWindow>();
let mainWindow: BrowserWindow | undefined;
let ingestWorker: IngestWorker | undefined;

const broker = new CoreBroker({
  workspace: activeWorkspace,
  readSource: async (sourcePath): Promise<SourceFile> => {
    const absoluteSourcePath = path.resolve(sourcePath);
    const bytes = await readFile(absoluteSourcePath);
    const relPath = path.relative(activeWorkspace.root, absoluteSourcePath).replaceAll(path.sep, '/');
    return {
      data: new Uint8Array(bytes),
      fileName: path.basename(absoluteSourcePath),
      ...(relPath ? { relPath } : {}),
    };
  },
  ingestPptx: async (source) => {
    if (!ingestWorker) throw apiError('PARSE_ERROR', { message: 'PPTX ingest worker is not ready' });
    try {
      return await ingestWorker.ingest(source);
    } catch (error) {
      throw apiError('PARSE_ERROR', {
        message: error instanceof Error ? error.message : String(error),
        details: { stage: 'ingest-worker' },
      });
    }
  },
  runExport: (args) => {
    const outputPath = path.isAbsolute(args.outputPath)
      ? args.outputPath
      : path.resolve(activeWorkspace.root, args.outputPath);
    return runBrowserExport({
      ...args,
      outputPath,
      workspace: activeWorkspace,
      rendererDist: RENDERER_DIST,
      preloadPath: PRELOAD_PATH,
      devServerUrl: VITE_DEV_SERVER_URL,
    });
  },
});

broker.on((event: CoreEvent) => {
  for (const window of windows) {
    if (!window.isDestroyed()) window.webContents.send('core:event', event);
  }
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isApiRequest(value: unknown): value is ApiRequest {
  if (!isRecord(value) || typeof value.apiVersion !== 'number' || typeof value.method !== 'string') return false;
  if (!isRecord(value.params) || !isRecord(value.meta)) return false;
  return typeof value.meta.requestId === 'string' && typeof value.meta.workspaceId === 'string';
}

function invalidResponse(raw: unknown): ApiResponse {
  const requestId = isRecord(raw) && isRecord(raw.meta) && typeof raw.meta.requestId === 'string'
    ? raw.meta.requestId
    : 'req_invalid';
  return {
    ok: false,
    apiVersion: 1,
    error: apiError('INVALID_PARAMS', { message: 'Request envelope must contain apiVersion, method, params, and meta.' }),
    meta: { requestId, rev: broker.rev },
  };
}

function absolutePath(value: string): string {
  return path.resolve(value);
}

function configureWorkspace(request: ApiRequest): void {
  if (request.method !== 'presentation.open') return;
  const params = request.params as { path?: unknown; workspacePath?: unknown };
  if (typeof params.path !== 'string') return;
  const sourcePath = absolutePath(params.path);
  if (path.basename(sourcePath).toLowerCase() === 'manifest.json') {
    activeWorkspace.setRoot(path.dirname(sourcePath));
    return;
  }
  if (typeof params.workspacePath === 'string' && params.workspacePath.length > 0) {
    activeWorkspace.setRoot(absolutePath(params.workspacePath));
    return;
  }
  const extension = path.extname(sourcePath);
  const stem = path.basename(sourcePath, extension);
  activeWorkspace.setRoot(path.join(path.dirname(sourcePath), `${stem}.slidemesh`));
}

ipcMain.handle('core:invoke', async (_event, raw: unknown): Promise<ApiResponse> => {
  if (!isApiRequest(raw)) return invalidResponse(raw);
  try {
    configureWorkspace(raw);
    return await broker.invoke(raw);
  } catch (error) {
    return {
      ok: false,
      apiVersion: 1,
      error: apiError('IO_ERROR', { message: error instanceof Error ? error.message : String(error) }),
      meta: { requestId: raw.meta.requestId, rev: broker.rev },
    };
  }
});

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    title: 'SlideMesh',
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  windows.add(window);
  window.on('closed', () => {
    windows.delete(window);
    if (mainWindow === window) mainWindow = undefined;
  });
  if (VITE_DEV_SERVER_URL) {
    void window.loadURL(VITE_DEV_SERVER_URL);
  } else {
    void window.loadFile(path.join(RENDERER_DIST, 'index.html'));
  }
  return window;
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  ingestWorker?.stop();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
});

void app.whenReady().then(() => {
  activeWorkspace.setRoot(path.join(app.getPath('documents'), 'SlideMesh Workspace'));
  ingestWorker = new IngestWorker(INGEST_WORKER_PATH);
  mainWindow = createWindow();
});
