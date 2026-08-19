import { useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { compilePreviewHtml } from './core/compiler/html';
import { childrenOf } from './core/transformer/tree';
import type { ApiRequest, CoreEvent, Method, MethodParams } from './core/api/types';
import type { SlideMeshManifest, TreeItemRecord } from './core/model/manifest';
import { installExportRenderer } from './export-renderer';
import './App.css';

const exportMode = new URLSearchParams(window.location.search).get('export') === '1';
if (exportMode) installExportRenderer();

let requestSequence = 0;

function makeRequest<M extends Method>(method: M, params: MethodParams[M], clientRev?: number): ApiRequest<M> {
  requestSequence += 1;
  return {
    apiVersion: 1,
    method,
    params,
    meta: {
      requestId: `req_ui_${requestSequence.toString(36)}`,
      workspaceId: 'ui',
      origin: 'ui',
      ...(clientRev === undefined ? {} : { clientRev }),
    },
  };
}

function isOpenResult(value: unknown): value is { manifest: SlideMeshManifest; rev: number } {
  return typeof value === 'object' && value !== null && 'manifest' in value && 'rev' in value;
}

function treeLines(manifest: SlideMeshManifest): string[] {
  const lines: string[] = [];
  const visit = (record: TreeItemRecord, depth: number): void => {
    const marker = record.data.isVisible ? '●' : '○';
    lines.push(`${'  '.repeat(depth)}${marker} ${record.data.name}  [${record.data.type}]  ${record.index}`);
    for (const child of childrenOf(manifest.tree, record.index)) visit(child, depth + 1);
  };
  for (const root of manifest.tree.filter((record) => record.parent === null)) visit(root, 0);
  return lines;
}

function ExportWindow(): ReactElement {
  return <main className="export-window"><p>Preparing export…</p></main>;
}

function DebugWindow(): ReactElement {
  const bridge = window.slidemesh;
  const [manifest, setManifest] = useState<SlideMeshManifest>();
  const [preview, setPreview] = useState<{ key: string; html: string }>();
  const [status, setStatus] = useState(() => bridge ? 'Choose a .pptx or workspace manifest to begin.' : 'The Electron preload bridge is unavailable. Run this page inside Electron.');
  const [job, setJob] = useState<string>();
  const [lastEvent, setLastEvent] = useState<CoreEvent['type']>();

  useEffect(() => {
    if (!bridge) {
      return undefined;
    }
    return bridge.on((event) => {
      setLastEvent(event.type);
      if (event.type === 'job.progress') {
        setStatus(`${event.phase} (${event.pct}%)`);
      } else if (event.type === 'job.failed') {
        setStatus(`${event.error.code}: ${event.error.message}`);
      } else if (event.type === 'job.done' && isOpenResult(event.result)) {
        setManifest(event.result.manifest);
        setStatus(`Opened ${event.result.manifest.source.fileName} at revision ${event.result.rev}.`);
        setJob(undefined);
      }
    });
  }, [bridge]);

  useEffect(() => {
    let alive = true;
    if (!manifest) return () => { alive = false; };
    void compilePreviewHtml(manifest, { includeManifest: true }).then((compiled) => {
      if (alive) setPreview({ key: manifest.source.sha256, html: compiled.html });
    });
    return () => { alive = false; };
  }, [manifest]);

  const lines = useMemo(() => manifest ? treeLines(manifest) : [], [manifest]);

  async function openFile(file: File | undefined): Promise<void> {
    if (!bridge || !file) return;
    const filePath = (file as File & { path?: string }).path;
    if (!filePath) {
      setStatus('Electron did not provide a local file path.');
      return;
    }
    setStatus(`Opening ${file.name}…`);
    const response = await bridge.invoke(makeRequest('presentation.open', { path: filePath }));
    if (!response.ok) {
      setStatus(`${response.error.code}: ${response.error.message}`);
      return;
    }
    setJob(response.data.jobId);
  }

  async function save(): Promise<void> {
    if (!bridge || !manifest) return;
    const response = await bridge.invoke(makeRequest('presentation.save', {}, undefined));
    setStatus(response.ok ? `Saved revision ${response.data.rev}.` : `${response.error.code}: ${response.error.message}`);
  }

  if (exportMode) return <ExportWindow />;

  return (
    <main className="debug-shell">
      <header className="debug-header">
        <div>
          <p className="eyebrow">SlideMesh · Phase 1</p>
          <h1>Deck workspace</h1>
          <p className="muted">Open the source deck, inspect the durable tree, and preview the compiled HTML.</p>
        </div>
        <label className="file-button">
          Open deck
          <input type="file" accept=".pptx,.json,application/vnd.openxmlformats-officedocument.presentationml.presentation" onChange={(event) => { void openFile(event.target.files?.[0]); event.currentTarget.value = ''; }} />
        </label>
      </header>

      <section className="status-bar" aria-live="polite">
        <span>{status}</span>
        {job ? <span className="pill">job {job}</span> : null}
        {lastEvent ? <span className="pill">{lastEvent}</span> : null}
        {manifest ? <button type="button" onClick={() => { void save(); }}>Save manifest</button> : null}
      </section>

      {manifest ? (
        <section className="workspace-grid">
          <article className="panel tree-panel">
            <div className="panel-heading"><h2>Dependency tree</h2><span>{manifest.tree.length} records</span></div>
            <pre className="tree-dump">{lines.join('\n')}</pre>
          </article>
          <article className="panel preview-panel">
            <div className="panel-heading"><h2>Preview</h2><span>{manifest.slides.length} slide{manifest.slides.length === 1 ? '' : 's'}</span></div>
            {preview?.key === manifest.source.sha256 ? <iframe title="Compiled HTML preview" srcDoc={preview.html} /> : <p className="muted">Compiling preview…</p>}
          </article>
        </section>
      ) : (
        <section className="empty-state panel"><h2>No workspace open</h2><p>Choose a local PowerPoint file to create a sibling <code>.slidemesh</code> workspace, or choose an existing <code>manifest.json</code>.</p></section>
      )}
    </main>
  );
}

export default function App(): ReactElement {
  return <DebugWindow />;
}
