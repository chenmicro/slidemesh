import { utilityProcess, type UtilityProcess } from 'electron';
import type { PptxParseResult } from '../src/core/parser/pptx';
import type { SourceFile } from '../src/core/api/broker';

interface WorkerResponse {
  id?: unknown;
  ok?: unknown;
  parsed?: PptxParseResult;
  error?: unknown;
}
interface PendingRequest {
  resolve: (parsed: PptxParseResult) => void;
  reject: (error: Error) => void;
}

/** Main-process client for the CPU-bound PPTX parser utility process. */
export class IngestWorker {
  private child?: UtilityProcess;
  private sequence = 0;
  private readonly pending = new Map<string, PendingRequest>();

  constructor(private readonly modulePath: string) {}

  ingest(source: SourceFile): Promise<PptxParseResult> {
    const child = this.ensureChild();
    const id = `ingest_${++this.sequence}`;
    return new Promise<PptxParseResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      child.postMessage({ id, data: source.data, fileName: source.fileName, relPath: source.relPath });
    });
  }

  stop(): void {
    if (this.child && this.child.pid !== undefined) this.child.kill();
    this.child = undefined;
    this.rejectPending(new Error('PPTX ingest worker stopped'));
  }

  private ensureChild(): UtilityProcess {
    if (this.child) return this.child;
    const child = utilityProcess.fork(this.modulePath, [], { serviceName: 'SlideMesh PPTX ingest' });
    child.on('message', (message: WorkerResponse) => this.handleMessage(message));
    child.on('exit', (code) => {
      if (this.child !== child) return;
      this.child = undefined;
      this.rejectPending(new Error(`PPTX ingest worker exited with code ${code}`));
    });
    this.child = child;
    return child;
  }

  private handleMessage(message: WorkerResponse): void {
    if (typeof message.id !== 'string') return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    if (message.ok === true && message.parsed) {
      pending.resolve(message.parsed);
    } else {
      pending.reject(new Error(typeof message.error === 'string' ? message.error : 'PPTX ingest worker failed'));
    }
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }
}
