import { parentPort } from 'electron';
import { ingestPptx, type PptxParseResult } from '../src/core/parser/pptx';

interface IngestRequest {
  id: string;
  data: Uint8Array;
  fileName: string;
  relPath?: string;
}

if (!parentPort) throw new Error('PPTX ingest worker requires Electron parentPort');

parentPort.on('message', (messageEvent) => {
  void ingest(messageEvent.data as IngestRequest);
});

async function ingest(request: IngestRequest): Promise<void> {
  try {
    const parsed: PptxParseResult = await ingestPptx({
      data: new Uint8Array(request.data),
      fileName: request.fileName,
      ...(request.relPath === undefined ? {} : { relPath: request.relPath }),
    });
    parentPort?.postMessage({ id: request.id, ok: true, parsed });
  } catch (error) {
    parentPort?.postMessage({
      id: request.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
