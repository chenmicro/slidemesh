import { childrenOf, paintOrder } from '../transformer/tree';
import type { LayoutSpec, ShapeNodeData, SlideMeshManifest, Style, TreeItemRecord } from '../model/manifest';
import { serializeManifestJson } from '../model/manifest-utils';

export const EMU_PER_PX = 9525;

export interface HtmlAssetReader {
  (partPath: string): Uint8Array | undefined | Promise<Uint8Array | undefined>;
}

export interface HtmlCompilerOptions {
  targetId?: string;
  title?: string;
  assetReader?: HtmlAssetReader;
  includeManifest?: boolean;
}

export interface HtmlCompilation {
  html: string;
  css: string;
  targetId: string;
}

interface TargetSize {
  id: string;
  cx: number;
  cy: number;
}

interface RectEmu {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Geometry {
  rects: Map<string, RectEmu>;
  target: TargetSize;
}

interface RenderContext {
  manifest: SlideMeshManifest;
  geometry: Geometry;
  targetId: string;
  options: HtmlCompilerOptions;
  styleClasses: Map<string, string>;
  visible: Map<string, boolean>;
  flattened: boolean;
  paintRanks: Map<string, number>;
}

const HTML_ESCAPE: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPE[character]);
}

function safeToken(value: string): string {
  let hash = 2166136261;
  for (const character of value) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  const readable = value.replace(/[^A-Za-z0-9_-]/g, '_').replace(/^[^A-Za-z_]/, '_');
  return `${readable || 'value'}_${(hash >>> 0).toString(36)}`;
}

export function styleClassName(styleId: string): string {
  return `sm-style-${safeToken(styleId)}`;
}

function px(value: number): string {
  if (!Number.isFinite(value) || Math.abs(value) < 0.0005) return '0px';
  return `${Math.round(value * 1000) / 1000}px`;
}

function emuToPx(value: number): number {
  return value / EMU_PER_PX;
}

function cssLengthToEmu(value: string | undefined, reference: number): number | undefined {
  if (!value) return undefined;
  const match = /^(-?(?:\d+\.?\d*|\.\d+))(px|pt|in|cm|mm|emu|%)$/i.exec(value.trim());
  if (!match) return undefined;
  const amount = Number(match[1]);
  switch (match[2].toLowerCase()) {
    case 'px': return amount * EMU_PER_PX;
    case 'pt': return amount * 12700;
    case 'in': return amount * 914400;
    case 'cm': return amount * 360000;
    case 'mm': return amount * 36000;
    case 'emu': return amount;
    case '%': return reference * amount / 100;
    default: return undefined;
  }
}

function targetFor(manifest: SlideMeshManifest, targetId?: string): TargetSize {
  const id = targetId ?? Object.keys(manifest.targets)[0] ?? 'tg_source';
  const target = manifest.targets[id];
  if (!target) throw new Error(`Unknown render target ${id}`);
  return { id, cx: target.cx, cy: target.cy };
}

function layoutFor(data: ShapeNodeData, targetId: string): LayoutSpec {
  return { ...data.layout, ...(data.overrides?.[targetId] ?? {}) };
}

function sourceRect(data: ShapeNodeData): RectEmu | undefined {
  if (!data.source) return undefined;
  const bounds = data.source.bounds;
  return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
}

function union(rects: RectEmu[], fallback: RectEmu): RectEmu {
  if (rects.length === 0) return fallback;
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  const right = Math.max(...rects.map((rect) => rect.x + rect.width));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height));
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

function geometryFor(manifest: SlideMeshManifest, target: TargetSize): Geometry {
  const rects = new Map<string, RectEmu>();
  const estimate = (record: TreeItemRecord, parent: RectEmu): RectEmu => {
    const layout = layoutFor(record.data, target.id);
    const base = record.data.type === 'root'
      ? { x: 0, y: 0, width: target.cx, height: target.cy }
      : sourceRect(record.data) ?? { x: parent.x, y: parent.y, width: 0, height: 0 };
    const children = childrenOf(manifest.tree, record.index);
    const childRects = children.map((child) => estimate(child, base));
    let result = sourceRect(record.data) ?? (record.data.type === 'root' ? base : union(childRects, base));
    const width = record.data.type === 'root' ? undefined : cssLengthToEmu(layout.width, parent.width);
    const height = record.data.type === 'root' ? undefined : cssLengthToEmu(layout.height, parent.height);
    if (width !== undefined) result = { ...result, width };
    if (height !== undefined) result = { ...result, height };
    rects.set(record.index, result);
    return result;
  };

  for (const root of manifest.tree.filter((record) => record.parent === null)) {
    estimate(root, { x: 0, y: 0, width: target.cx, height: target.cy });
  }
  for (const record of manifest.tree) {
    if (!rects.has(record.index)) rects.set(record.index, sourceRect(record.data) ?? { x: 0, y: 0, width: 0, height: 0 });
  }
  return { rects, target };
}

function visibleIndex(manifest: SlideMeshManifest): Map<string, boolean> {
  const byId = new Map(manifest.tree.map((record) => [record.index, record]));
  const result = new Map<string, boolean>();
  const visit = (record: TreeItemRecord): boolean => {
    const cached = result.get(record.index);
    if (cached !== undefined) return cached;
    const parentVisible = record.parent === null ? true : (byId.get(record.parent) ? visit(byId.get(record.parent)!) : false);
    const value = parentVisible && record.data.isVisible && record.data.role !== 'guide';
    result.set(record.index, value);
    return value;
  };
  manifest.tree.forEach(visit);
  return result;
}

function isContainer(record: TreeItemRecord): boolean {
  return record.data.type === 'root' || record.data.type === 'group' || record.data.type === 'container' || record.isFolder;
}

function addDeclaration(declarations: string[], property: string, value: string | number | undefined): void {
  if (value === undefined || value === '') return;
  declarations.push(`${property}:${String(value)}`);
}

function justifyValue(value: LayoutSpec['justify']): string | undefined {
  if (!value) return undefined;
  return value === 'start' ? 'flex-start' : value === 'end' ? 'flex-end' : value;
}

function alignValue(value: LayoutSpec['alignItems'] | LayoutSpec['align']): string | undefined {
  if (!value) return undefined;
  return value === 'start' ? 'flex-start' : value === 'end' ? 'flex-end' : value;
}

function layoutDeclarations(layout: LayoutSpec): string[] {
  const declarations: string[] = [];
  addDeclaration(declarations, 'width', layout.width);
  addDeclaration(declarations, 'height', layout.height);
  addDeclaration(declarations, 'min-width', layout.minWidth);
  addDeclaration(declarations, 'min-height', layout.minHeight);
  addDeclaration(declarations, 'max-width', layout.maxWidth);
  addDeclaration(declarations, 'max-height', layout.maxHeight);
  addDeclaration(declarations, 'align-self', alignValue(layout.align));
  addDeclaration(declarations, 'flex-grow', layout.grow);
  addDeclaration(declarations, 'order', layout.order);
  addDeclaration(declarations, 'grid-area', layout.gridArea);
  addDeclaration(declarations, 'margin', layout.margin);
  addDeclaration(declarations, 'gap', layout.gap);
  addDeclaration(declarations, 'padding', layout.padding);
  if (layout.display) addDeclaration(declarations, 'display', layout.display === 'block' ? 'block' : layout.display);
  if (layout.direction) addDeclaration(declarations, 'flex-direction', layout.direction);
  if (layout.wrap !== undefined) addDeclaration(declarations, 'flex-wrap', layout.wrap ? 'wrap' : 'nowrap');
  addDeclaration(declarations, 'justify-content', justifyValue(layout.justify));
  addDeclaration(declarations, 'align-items', alignValue(layout.alignItems));
  addDeclaration(declarations, 'grid-template-columns', layout.templateColumns);
  addDeclaration(declarations, 'grid-template-rows', layout.templateRows);
  return declarations;
}

function styleDeclarations(style: Partial<Style>): string[] {
  const declarations: string[] = [];
  addDeclaration(declarations, 'background', style.fill);
  addDeclaration(declarations, 'opacity', style.opacity);
  addDeclaration(declarations, 'border-radius', style.cornerRadius);
  addDeclaration(declarations, 'border', style.border);
  addDeclaration(declarations, 'backdrop-filter', style.backdropBlur);
  addDeclaration(declarations, 'box-shadow', style.shadow);
  addDeclaration(declarations, 'font-family', style.fontFamily);
  addDeclaration(declarations, 'font-size', style.fontSize);
  addDeclaration(declarations, 'font-weight', style.fontWeight);
  if (style.italic) addDeclaration(declarations, 'font-style', 'italic');
  addDeclaration(declarations, 'line-height', style.lineHeight);
  addDeclaration(declarations, 'letter-spacing', style.letterSpacing);
  addDeclaration(declarations, 'color', style.color);
  addDeclaration(declarations, 'text-align', style.textAlign);
  addDeclaration(declarations, 'text-transform', style.textTransform);
  return declarations;
}

function styleSheet(manifest: SlideMeshManifest): string {
  const rules = Object.entries(manifest.styles).map(([styleId, style]) => {
    const declarations = styleDeclarations(style);
    return declarations.length === 0 ? '' : `.${styleClassName(styleId)}{${declarations.join(';')}}`;
  });
  return rules.filter(Boolean).join('\n');
}

function baseSheet(): string {
  return [
    '*{box-sizing:border-box}',
    '.sm-deck{margin:0;display:block}',
    '.sm-slide{position:relative;overflow:hidden;container-type:size;isolation:isolate}',
    '.sm-slide:not([data-sm-active="true"]){display:none}',
    '.sm-node{box-sizing:border-box;transform-origin:center center}',
    '.sm-text{white-space:pre-wrap;overflow-wrap:anywhere}',
    '.sm-image{display:block;object-fit:fill}',
    '.sm-export-root{display:block}',
    '.sm-export-slide{position:relative;overflow:hidden;container-type:size}',
  ].join('\n');
}

function inlineStyle(context: RenderContext, record: TreeItemRecord, flattened: boolean): string {
  const rect = context.geometry.rects.get(record.index) ?? { x: 0, y: 0, width: 0, height: 0 };
  const parent = !flattened && record.parent ? context.geometry.rects.get(record.parent) : undefined;
  const layout = layoutFor(record.data, context.targetId);
  const declarations = layoutDeclarations(layout);
  if (record.data.type === 'root') {
    addDeclaration(declarations, 'position', 'relative');
    addDeclaration(declarations, 'width', px(emuToPx(context.geometry.target.cx)));
    addDeclaration(declarations, 'height', px(emuToPx(context.geometry.target.cy)));
  } else if (flattened || layout.mode === 'absolute') {
    addDeclaration(declarations, 'position', 'absolute');
    addDeclaration(declarations, 'left', px(emuToPx(flattened ? rect.x : rect.x - (parent?.x ?? 0))));
    addDeclaration(declarations, 'top', px(emuToPx(flattened ? rect.y : rect.y - (parent?.y ?? 0))));
    if (!layout.width) addDeclaration(declarations, 'width', px(emuToPx(rect.width)));
    if (!layout.height) addDeclaration(declarations, 'height', px(emuToPx(rect.height)));
  } else {
    addDeclaration(declarations, 'position', 'relative');
    if (!layout.width) addDeclaration(declarations, 'width', px(emuToPx(rect.width)));
    if (!layout.height) addDeclaration(declarations, 'height', px(emuToPx(rect.height)));
  }
  if (record.data.opacity !== undefined) addDeclaration(declarations, 'opacity', record.data.opacity);
  addDeclaration(declarations, 'z-index', flattened ? (context.paintRanks.get(record.index) ?? 0) + 1 : record.data.z);
  if (record.data.source?.rotation !== undefined || record.data.source?.flipH || record.data.source?.flipV) {
    const transforms: string[] = [];
    if (record.data.source.rotation !== undefined) transforms.push(`rotate(${record.data.source.rotation}deg)`);
    if (record.data.source.flipH) transforms.push('scaleX(-1)');
    if (record.data.source.flipV) transforms.push('scaleY(-1)');
    addDeclaration(declarations, 'transform', transforms.join(' '));
  }
  if (layout.aspectLock && rect.height > 0) addDeclaration(declarations, 'aspect-ratio', `${rect.width / rect.height}`);
  if (record.data.styleOverrides) declarations.push(...styleDeclarations(record.data.styleOverrides));
  return declarations.join(';');
}

function attributes(context: RenderContext, record: TreeItemRecord, flattened: boolean, style: string): string {
  const classes = ['sm-node', `sm-${safeToken(record.data.type)}`];
  if (record.data.styleRef) classes.push(context.styleClasses.get(record.data.styleRef) ?? styleClassName(record.data.styleRef));
  if (flattened) classes.push('sm-export-node');
  const source = record.data.source ? ` data-sm-source-spid="${record.data.source.spid}"` : '';
  const parent = record.parent ? ` data-sm-parent="${escapeHtml(record.parent)}"` : '';
  const kind = ` data-sm-kind="${escapeHtml(record.data.type)}"`;
  const styleAttr = style.length > 0 ? ` style="${escapeHtml(style)}"` : '';
  return `class="${classes.join(' ')}" data-sm-node="${escapeHtml(record.index)}"${kind}${parent}${source}${styleAttr}`;
}

function partContentType(manifest: SlideMeshManifest, partPath: string, fallback?: string): string {
  return fallback ?? manifest.parts.find((part) => part.path === partPath)?.contentType ?? 'application/octet-stream';
}

function base64(data: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let result = '';
  for (let index = 0; index < data.length; index += 3) {
    const first = data[index];
    const second = data[index + 1];
    const third = data[index + 2];
    result += alphabet[first >> 2];
    result += alphabet[((first & 3) << 4) | ((second ?? 0) >> 4)];
    result += second === undefined ? '=' : alphabet[((second & 15) << 2) | ((third ?? 0) >> 6)];
    result += third === undefined ? '=' : alphabet[third & 63];
  }
  return result;
}

async function imageSource(context: RenderContext, data: ShapeNodeData): Promise<string | undefined> {
  if (!data.image) return undefined;
  const bytes = context.options.assetReader ? await context.options.assetReader(data.image.partPath) : undefined;
  if (bytes) return `data:${partContentType(context.manifest, data.image.partPath, data.image.contentType)};base64,${base64(bytes)}`;
  return `res/${data.image.partPath}`;
}

function tagFor(record: TreeItemRecord): string {
  if (record.data.type === 'root') return 'section';
  if (record.data.type === 'image') return 'img';
  return 'div';
}

async function renderNode(context: RenderContext, record: TreeItemRecord): Promise<string> {
  if (!context.visible.get(record.index)) return '';
  const tag = tagFor(record);
  const style = inlineStyle(context, record, context.flattened);
  const attrs = attributes(context, record, context.flattened, style);
  if (tag === 'img') {
    const src = await imageSource(context, record.data);
    const alt = escapeHtml(record.data.altText ?? record.data.name);
    return `<img ${attrs} src="${escapeHtml(src ?? '')}" alt="${alt}">`;
  }
  if (isContainer(record)) {
    const children: string[] = [];
    for (const child of childrenOf(context.manifest.tree, record.index)) children.push(await renderNode(context, child));
    const text = record.data.type === 'root' ? '' : record.data.text === undefined ? '' : escapeHtml(record.data.text);
    return `<${tag} ${attrs}>${text}${children.join('')}</${tag}>`;
  }
  const text = record.data.text === undefined ? '' : escapeHtml(record.data.text);
  return `<${tag} ${attrs}>${text}</${tag}>`;
}

function safeManifestScript(manifest: SlideMeshManifest): string {
  return serializeManifestJson(manifest)
    .replace(/&/g, '\\u0026')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function playerScript(): string {
  return `(function(){const s=[...document.querySelectorAll('.sm-slide')];let i=0;function show(n){if(!s.length)return;i=Math.max(0,Math.min(n,s.length-1));s.forEach((e,j)=>e.dataset.smActive=String(j===i));}document.addEventListener('keydown',e=>{if(e.key==='ArrowRight'||e.key==='PageDown')show(i+1);if(e.key==='ArrowLeft'||e.key==='PageUp')show(i-1);if(e.key==='Home')show(0);if(e.key==='End')show(s.length-1);});show(0);})();`;
}

function styleClassIndex(manifest: SlideMeshManifest): Map<string, string> {
  return new Map(Object.keys(manifest.styles).map((styleId) => [styleId, styleClassName(styleId)]));
}

function paintRankIndex(manifest: SlideMeshManifest, rootId: string): Map<string, number> {
  return new Map(paintOrder(manifest.tree, rootId).map((record, index) => [record.index, index]));
}

function contextFor(manifest: SlideMeshManifest, target: TargetSize, options: HtmlCompilerOptions, flattened: boolean, rootId: string): RenderContext {
  return {
    manifest,
    geometry: geometryFor(manifest, target),
    targetId: target.id,
    options,
    styleClasses: styleClassIndex(manifest),
    visible: visibleIndex(manifest),
    flattened,
    paintRanks: paintRankIndex(manifest, rootId),
  };
}

function slides(manifest: SlideMeshManifest): TreeItemRecord[] {
  const roots = new Set(manifest.slides.map((slide) => slide.rootNodeId));
  return manifest.tree.filter((record) => roots.has(record.index));
}

/** Compile the structure-preserving deck player. It is pure apart from optional asset reads. */
export async function compilePreviewHtml(manifest: SlideMeshManifest, options: HtmlCompilerOptions = {}): Promise<HtmlCompilation> {
  const target = targetFor(manifest, options.targetId);
  const rendered: string[] = [];
  for (const root of slides(manifest)) {
    const context = contextFor(manifest, target, options, false, root.index);
    rendered.push(await renderNode(context, root));
  }
  const css = `${baseSheet()}\n${styleSheet(manifest)}`;
  const manifestScript = options.includeManifest === false ? '' : `<script type="application/json" id="slidemesh-manifest">${safeManifestScript(manifest)}</script>`;
  const title = escapeHtml(options.title ?? manifest.source.fileName);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${css}</style></head><body><main class="sm-deck" data-sm-target="${escapeHtml(target.id)}">${rendered.join('')}</main>${manifestScript}<script>${playerScript()}</script></body></html>`;
  return { html, css, targetId: target.id };
}

/** Compile the separate, flattened DOM consumed by the renderer-side PPTX writer. */
export async function compileExportDom(manifest: SlideMeshManifest, options: HtmlCompilerOptions = {}): Promise<HtmlCompilation> {
  const target = targetFor(manifest, options.targetId);
  const rendered: string[] = [];
  for (const root of slides(manifest)) {
    const context = contextFor(manifest, target, options, true, root.index);
    const leaves = paintOrder(manifest.tree, root.index).filter((record) => !isContainer(record) && context.visible.get(record.index));
    const nodes: string[] = [];
    for (const leaf of leaves) nodes.push(await renderNode(context, leaf));
    const rootRect = context.geometry.rects.get(root.index) ?? { x: 0, y: 0, width: target.cx, height: target.cy };
    rendered.push(`<div class="sm-export-slide" data-sm-slide="${escapeHtml(root.index)}" data-sm-target="${escapeHtml(target.id)}" style="width:${px(emuToPx(rootRect.width))};height:${px(emuToPx(rootRect.height))}">${nodes.join('')}</div>`);
  }
  const css = `${baseSheet()}\n${styleSheet(manifest)}`;
  const manifestScript = options.includeManifest === false ? '' : `<script type="application/json" id="slidemesh-manifest">${safeManifestScript(manifest)}</script>`;
  const html = `<div class="sm-export-root" data-sm-target="${escapeHtml(target.id)}"><style>${css}</style>${rendered.join('')}</div>${manifestScript}`;
  return { html, css, targetId: target.id };
}

export const compilerInternals = {
  cssLengthToEmu,
  geometryFor,
  safeToken,
};
