import { strFromU8, unzipSync } from 'fflate';
import { XMLParser } from 'fast-xml-parser';
import { orderKeyAt } from '../model/order-key';
import type {
  PartRecord,
  ShapeNodeData,
  SlideMeshManifest,
  SlideRecord,
  SourceRef,
  Style,
  TreeItemRecord,
  UnmodeledRecord,
} from '../model/manifest';

type XmlObject = Record<string, unknown>;
type Archive = Record<string, Uint8Array>;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
});

const orderedXmlParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
});

export interface PptxIngestOptions {
  data: Uint8Array;
  fileName: string;
  relPath?: string;
  importedAt?: string;
}

export interface PptxParseResult {
  manifest: SlideMeshManifest;
  files: Archive;
}

interface Relationship {
  id: string;
  type: string;
  target: string;
  targetMode?: string;
}

function asObject(value: unknown): XmlObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as XmlObject : undefined;
}

function asArray(value: unknown): XmlObject[] {
  if (Array.isArray(value)) return value.filter((item): item is XmlObject => Boolean(asObject(item)));
  const object = asObject(value);
  return object ? [object] : [];
}

function textValue(value: unknown): string {
  if (typeof value === 'string') return value;
  const object = asObject(value);
  return object && typeof object['#text'] === 'string' ? object['#text'] : '';
}

function attr(value: unknown, name: string): string | undefined {
  const object = asObject(value);
  const result = object?.[`@_${name}`];
  return typeof result === 'string' ? result : typeof result === 'number' ? String(result) : undefined;
}

function parseXml(data: Uint8Array): XmlObject {
  return xmlParser.parse(strFromU8(data)) as XmlObject;
}

type OrderedXmlNode = Record<string, unknown>;

function orderedTag(node: OrderedXmlNode): string | undefined {
  return Object.keys(node).find((key) => key !== ':@');
}

function orderedChildren(node: OrderedXmlNode, tag: string): OrderedXmlNode[] {
  const children = node[tag];
  return Array.isArray(children) ? children.filter((child): child is OrderedXmlNode => Boolean(asObject(child))) : [];
}

function orderedFindChildren(nodes: OrderedXmlNode[], tag: string): OrderedXmlNode[] | undefined {
  for (const node of nodes) {
    if (Array.isArray(node[tag])) return orderedChildren(node, tag);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        const found = orderedFindChildren(value.filter((child): child is OrderedXmlNode => Boolean(asObject(child))), tag);
        if (found) return found;
      }
    }
  }
  return undefined;
}

function orderedShapeId(node: OrderedXmlNode): number | undefined {
  const find = (nodes: OrderedXmlNode[]): number | undefined => {
    for (const child of nodes) {
      if (Array.isArray(child['p:cNvPr'])) {
        const attributes = asObject(child[':@']);
        const value = Number(attributes?.['@_id']);
        return Number.isInteger(value) ? value : undefined;
      }
      for (const value of Object.values(child)) {
        if (Array.isArray(value)) {
          const found = find(value.filter((item): item is OrderedXmlNode => Boolean(asObject(item))));
          if (found !== undefined) return found;
        }
      }
    }
    return undefined;
  };
  const tag = orderedTag(node);
  return tag ? find(orderedChildren(node, tag)) : undefined;
}

function declaredShapeOrder(xml: string): Map<number, number> {
  const parsed = orderedXmlParser.parse(xml) as OrderedXmlNode[];
  const root = orderedFindChildren(parsed, 'p:spTree');
  const result = new Map<number, number>();
  const shapeKinds = new Set(['p:sp', 'p:grpSp', 'p:pic', 'p:graphicFrame', 'p:cxnSp', 'p:oleObj', 'p:contentPart']);
  const walk = (nodes: OrderedXmlNode[]): void => {
    const shapes = nodes.filter((node) => shapeKinds.has(orderedTag(node) ?? ''));
    shapes.forEach((node, index) => {
      const id = orderedShapeId(node);
      if (id !== undefined) result.set(id, index);
      const tag = orderedTag(node);
      if (tag === 'p:grpSp') walk(orderedChildren(node, tag));
    });
  };
  if (root) walk(root);
  return result;
}

function archiveDirectory(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}

function archiveBaseName(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? path : path.slice(slash + 1);
}

function normalizeArchivePath(path: string): string {
  const result: string[] = [];
  for (const segment of path.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      result.pop();
    } else {
      result.push(segment);
    }
  }
  return result.join('/');
}

function resolveTarget(sourcePath: string, target: string): string {
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(target)) return target;
  const unprefixed = target.startsWith('/') ? target.slice(1) : `${archiveDirectory(sourcePath)}/${target}`;
  return normalizeArchivePath(unprefixed.split('#')[0]);
}

function relationshipPartPath(partPath: string): string {
  if (partPath === '') return '_rels/.rels';
  return `${archiveDirectory(partPath)}/_rels/${archiveBaseName(partPath)}.rels`.replace(/^\//, '');
}

function parseRelationships(archive: Archive, partPath: string): Relationship[] {
  const relPath = relationshipPartPath(partPath);
  const bytes = archive[relPath];
  if (!bytes) return [];
  const root = parseXml(bytes)['Relationships'];
  return asArray(asObject(root)?.Relationship).flatMap((relationship) => {
    const id = attr(relationship, 'Id');
    const type = attr(relationship, 'Type');
    const target = attr(relationship, 'Target');
    if (!id || !type || !target) return [];
    return [{ id, type, target: resolveTarget(partPath, target), targetMode: attr(relationship, 'TargetMode') }];
  });
}

function relationshipMap(archive: Archive, partPath: string): Record<string, string> {
  return Object.fromEntries(parseRelationships(archive, partPath).map((relationship) => [relationship.id, relationship.target]));
}

function parseContentTypes(archive: Archive): { overrides: Map<string, string>; defaults: Map<string, string> } {
  const root = asObject(parseXml(archive['[Content_Types].xml'] ?? new Uint8Array())['Types']);
  const overrides = new Map<string, string>();
  const defaults = new Map<string, string>();
  for (const entry of asArray(root?.Override)) {
    const partName = attr(entry, 'PartName');
    const contentType = attr(entry, 'ContentType');
    if (partName && contentType) overrides.set(partName.replace(/^\//, ''), contentType);
  }
  for (const entry of asArray(root?.Default)) {
    const extension = attr(entry, 'Extension');
    const contentType = attr(entry, 'ContentType');
    if (extension && contentType) defaults.set(extension.toLowerCase(), contentType);
  }
  return { overrides, defaults };
}

function contentTypeFor(path: string, contentTypes: ReturnType<typeof parseContentTypes>): string {
  const override = contentTypes.overrides.get(path);
  if (override) return override;
  const dot = path.lastIndexOf('.');
  return contentTypes.defaults.get(dot < 0 ? '' : path.slice(dot + 1).toLowerCase()) ?? 'application/octet-stream';
}

async function sha256(data: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Web Crypto is required to hash PPTX parts');
  }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data as BufferSource);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function findDescendant(value: unknown, key: string): XmlObject | undefined {
  const object = asObject(value);
  if (!object) return undefined;
  const direct = asObject(object[key]);
  if (direct) return direct;
  for (const child of Object.values(object)) {
    const found = findDescendant(child, key);
    if (found) return found;
  }
  return undefined;
}

function findTransform(value: unknown): XmlObject | undefined {
  return findDescendant(value, 'a:xfrm');
}

function emu(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function sourceBounds(value: unknown): { bounds: SourceRef['bounds']; rotation?: number; flipH?: boolean; flipV?: boolean } {
  const transform = findTransform(value);
  const offset = asObject(transform?.['a:off']);
  const extent = asObject(transform?.['a:ext']);
  const rotationValue = attr(transform, 'rot');
  const rotation = rotationValue === undefined ? undefined : emu(rotationValue) / 60_000;
  return {
    bounds: {
      x: emu(attr(offset, 'x')),
      y: emu(attr(offset, 'y')),
      width: emu(attr(extent, 'cx')),
      height: emu(attr(extent, 'cy')),
    },
    ...(rotation === undefined ? {} : { rotation }),
    ...(attr(transform, 'flipH') === undefined ? {} : { flipH: attr(transform, 'flipH') === '1' || attr(transform, 'flipH') === 'true' }),
    ...(attr(transform, 'flipV') === undefined ? {} : { flipV: attr(transform, 'flipV') === '1' || attr(transform, 'flipV') === 'true' }),
  };
}

function shapeProperties(element: XmlObject, kind: string): XmlObject | undefined {
  const names: Record<string, string> = {
    'p:sp': 'p:nvSpPr',
    'p:grpSp': 'p:nvGrpSpPr',
    'p:pic': 'p:nvPicPr',
    'p:graphicFrame': 'p:nvGraphicFramePr',
    'p:cxnSp': 'p:nvCxnSpPr',
  };
  return asObject(asObject(element[names[kind]])?.['p:cNvPr']);
}

function shapeId(element: XmlObject, kind: string): number | undefined {
  const value = Number(attr(shapeProperties(element, kind), 'id'));
  return Number.isInteger(value) ? value : undefined;
}

function shapeName(element: XmlObject, kind: string, spid: number): string {
  return attr(shapeProperties(element, kind), 'name') ?? `Shape ${spid}`;
}

function shapeDescription(element: XmlObject, kind: string): string | undefined {
  return attr(shapeProperties(element, kind), 'descr');
}

function placeholderOf(element: XmlObject): ShapeNodeData['placeholder'] | undefined {
  const placeholder = findDescendant(element, 'p:ph');
  const type = attr(placeholder, 'type');
  const idx = attr(placeholder, 'idx');
  if (!type) return undefined;
  return { type, ...(idx === undefined ? {} : { idx: Number(idx) }) };
}

function textFromBody(value: unknown): string {
  const body = asObject(value);
  if (!body) return '';
  const paragraphs = asArray(body['a:p']);
  return paragraphs.map((paragraph) => {
    const pieces: string[] = [];
    const runs = asArray(paragraph['a:r']);
    for (const run of runs) {
      pieces.push(textValue(asObject(run)?.['a:t']));
    }
    for (const field of asArray(paragraph['a:fld'])) {
      pieces.push(textValue(asObject(field)?.['a:t']));
    }
    pieces.push(...asArray(paragraph['a:br']).map(() => '\n'));
    return pieces.join('');
  }).join('\n');
}

function textOf(element: XmlObject): string | undefined {
  const body = findDescendant(element, 'p:txBody');
  const text = textFromBody(body);
  return text.length > 0 ? text : undefined;
}

function imageTarget(archive: Archive, slidePath: string, element: XmlObject): { partPath: string; contentType?: string } | undefined {
  const blip = findDescendant(element, 'a:blip');
  const relationshipId = attr(blip, 'r:embed');
  if (!relationshipId) return undefined;
  const target = relationshipMap(archive, slidePath)[relationshipId];
  if (!target || target.startsWith('http')) return undefined;
  return { partPath: target };
}

function elementByteRange(xml: string, spid: number): SourceRef['xmlByteRange'] | undefined {
  const idPattern = new RegExp(`<p:cNvPr\\b[^>]*\\bid=["']${spid}["'][^>]*>`);
  const idMatch = idPattern.exec(xml);
  if (!idMatch || idMatch.index < 0) return undefined;
  const shapePattern = /<p:(sp|grpSp|pic|graphicFrame|cxnSp)\b[^>]*>/g;
  let startMatch: RegExpExecArray | null = null;
  let candidate: RegExpExecArray | null;
  while ((candidate = shapePattern.exec(xml)) !== null && candidate.index < idMatch.index) {
    startMatch = candidate;
  }
  if (!startMatch) return undefined;
  const kind = startMatch[1];
  const tokenPattern = new RegExp(`<\\/?p:${kind}\\b[^>]*>`, 'g');
  tokenPattern.lastIndex = startMatch.index;
  let depth = 0;
  let token: RegExpExecArray | null;
  while ((token = tokenPattern.exec(xml)) !== null) {
    if (token[0].startsWith(`</p:${kind}`)) {
      depth -= 1;
      if (depth === 0) {
        const start = new TextEncoder().encode(xml.slice(0, startMatch.index)).length;
        const end = new TextEncoder().encode(xml.slice(0, token.index + token[0].length)).length;
        return { start, end };
      }
    } else if (!token[0].endsWith('/>')) {
      depth += 1;
    }
  }
  return undefined;
}

function shapeItems(container: XmlObject): Array<{ kind: string; element: XmlObject }> {
  const result: Array<{ kind: string; element: XmlObject }> = [];
  for (const kind of ['p:sp', 'p:grpSp', 'p:pic', 'p:graphicFrame', 'p:cxnSp', 'p:oleObj', 'p:contentPart']) {
    for (const element of asArray(container[kind])) result.push({ kind, element });
  }
  const order = new Map(['p:sp', 'p:grpSp', 'p:pic', 'p:graphicFrame', 'p:cxnSp', 'p:oleObj', 'p:contentPart'].map((kind, index) => [kind, index]));
  result.sort((left, right) => order.get(left.kind)! - order.get(right.kind)!);
  return result;
}

function placeholderStyle(styles: Record<string, Style>, placeholder: ShapeNodeData['placeholder']): string | undefined {
  if (!placeholder) return undefined;
  const slug = placeholder.type.replace(/[^A-Za-z0-9_-]/g, '_');
  const styleId = `st_placeholder_${slug}`;
  styles[styleId] ??= { name: `${placeholder.type} placeholder` };
  return styleId;
}

function slideLayoutInfo(archive: Archive, slidePath: string): { layoutPath?: string; layoutName?: string; layoutType?: string } {
  const relationship = parseRelationships(archive, slidePath).find((item) => item.type.endsWith('/slideLayout'));
  if (!relationship || !archive[relationship.target]) return {};
  const root = parseXml(archive[relationship.target]);
  const layout = asObject(root['p:sldLayout']);
  const cSld = asObject(layout?.['p:cSld']);
  return {
    layoutPath: relationship.target,
    layoutName: attr(cSld, 'name'),
    layoutType: attr(layout, 'type'),
  };
}

function slideSize(archive: Archive, presentationPath: string): { cx: number; cy: number } {
  const presentation = asObject(parseXml(archive[presentationPath])['p:presentation']);
  const size = asObject(presentation?.['p:sldSz']);
  return { cx: emu(attr(size, 'cx')), cy: emu(attr(size, 'cy')) };
}

function presentationSlides(archive: Archive, presentationPath: string): Array<{ id: string; path: string }> {
  const presentation = asObject(parseXml(archive[presentationPath])['p:presentation']);
  const slideIds = asArray(asObject(presentation?.['p:sldIdLst'])?.['p:sldId']);
  const relationships = relationshipMap(archive, presentationPath);
  return slideIds.flatMap((slide, index) => {
    const relationshipId = attr(slide, 'id') === undefined ? attr(slide, 'r:id') : attr(slide, 'r:id');
    const path = relationshipId ? relationships[relationshipId] : undefined;
    return path ? [{ id: `sl_${attr(slide, 'id') ?? index + 1}`, path }] : [];
  });
}

function relationshipIdFor(element: XmlObject): string | undefined {
  const object = asObject(element);
  const value = object?.['@_r:id'];
  return typeof value === 'string' ? value : undefined;
}

function buildUnmodeledForPart(part: PartRecord, reason = 'Part is carried verbatim but not represented in the model'): UnmodeledRecord {
  return {
    kind: part.contentType.includes('chart') ? 'chart' : part.contentType.includes('diagram') ? 'smartArt' : 'unknown',
    partPath: part.path,
    reason,
    severity: 'cosmetic',
    restorable: true,
  };
}

function markPart(parts: PartRecord[], path: string, role: PartRecord['role']): void {
  const part = parts.find((candidate) => candidate.path === path);
  if (part && (part.role === 'passthrough' || role === 'unmodeled' || role === 'modeled')) part.role = role;
}

function addPartLedgerRows(parts: PartRecord[], rows: UnmodeledRecord[]): void {
  const existing = new Set(rows.map((row) => row.partPath));
  for (const part of parts) {
    if (part.role === 'passthrough' || part.role === 'unmodeled') {
      if (!existing.has(part.path)) rows.push(buildUnmodeledForPart(part));
    }
  }
}

function parseShapeTree(
  archive: Archive,
  slidePath: string,
  slideId: string,
  xml: string,
  spTree: XmlObject,
  slideSizeValue: { cx: number; cy: number },
  styles: Record<string, Style>,
  parts: PartRecord[],
  unmodeled: UnmodeledRecord[],
  declaredZ: Map<number, number>,
): TreeItemRecord[] {
  const rootId = `nd_${slideId}_root`;
  const records: TreeItemRecord[] = [{
    index: rootId,
    parent: null,
    order: 'V',
    isFolder: true,
    canMove: false,
    data: {
      id: rootId,
      name: slideId,
      type: 'root',
      isVisible: true,
      z: 0,
      layout: {
        mode: 'absolute',
        width: `${slideSizeValue.cx / 9525}px`,
        height: `${slideSizeValue.cy / 9525}px`,
      },
    },
  }];

  const walk = (container: XmlObject, parent: string, path: string): void => {
    const items = shapeItems(container).sort((left, right) => {
      const leftId = shapeId(left.element, left.kind);
      const rightId = shapeId(right.element, right.kind);
      const leftZ = leftId === undefined ? Number.MAX_SAFE_INTEGER : declaredZ.get(leftId) ?? Number.MAX_SAFE_INTEGER;
      const rightZ = rightId === undefined ? Number.MAX_SAFE_INTEGER : declaredZ.get(rightId) ?? Number.MAX_SAFE_INTEGER;
      return leftZ - rightZ;
    });
    const modeledItems = items.filter(({ kind }) => ['p:sp', 'p:grpSp', 'p:pic'].includes(kind));
    modeledItems.forEach(({ kind, element }, index) => {
      const spid = shapeId(element, kind);
      if (spid === undefined) {
        unmodeled.push({ kind: 'unsupportedShape', partPath: slidePath, slideId, reason: `A ${kind} element has no stable shape id`, severity: 'blocking', restorable: true });
        return;
      }
      const id = `nd_${slideId}_${spid}`;
      const bounds = sourceBounds(element);
      const source: SourceRef = {
        partPath: slidePath,
        spid,
        xpath: `${path}/${kind}[@id="${spid}"]`,
        xmlByteRange: elementByteRange(xml, spid),
        bounds: bounds.bounds,
        z: declaredZ.get(spid) ?? index,
        ...(bounds.rotation === undefined ? {} : { rotation: bounds.rotation }),
        ...(bounds.flipH === undefined ? {} : { flipH: bounds.flipH }),
        ...(bounds.flipV === undefined ? {} : { flipV: bounds.flipV }),
      };
      const placeholder = placeholderOf(element);
      const text = kind === 'p:sp' ? textOf(element) : undefined;
      const type = kind === 'p:grpSp' ? 'group' : kind === 'p:pic' ? 'image' : text === undefined ? 'shape' : 'text';
      const data: ShapeNodeData = {
        id,
        name: shapeName(element, kind, spid),
        type,
        isVisible: true,
        source,
        z: index,
        layout: {
          mode: 'absolute',
          width: `${bounds.bounds.width / 9525}px`,
          height: `${bounds.bounds.height / 9525}px`,
        },
        ...(placeholder === undefined ? {} : { placeholder }),
        ...(shapeDescription(element, kind) === undefined ? {} : { altText: shapeDescription(element, kind) }),
        ...(text === undefined ? {} : { text }),
      };
      const styleRef = placeholderStyle(styles, placeholder);
      if (styleRef) data.styleRef = styleRef;
      if (kind === 'p:pic') {
        const image = imageTarget(archive, slidePath, element);
        if (image) {
          const part = parts.find((candidate) => candidate.path === image.partPath);
          data.image = { ...image, ...(part ? { contentType: part.contentType } : {}) };
          markPart(parts, image.partPath, 'referenced');
        } else {
          unmodeled.push({ kind: 'media', partPath: slidePath, slideId, spid, reason: 'Picture has no resolvable embedded image relationship', severity: 'contentLoss', restorable: false });
        }
      }
      records.push({ index: id, parent, order: orderKeyAt(index, modeledItems.length), isFolder: type === 'group', canMove: true, data });
      if (type === 'group') {
        walk(element, id, `${path}/${kind}[@id="${spid}"]`);
      }
    });
    for (const { kind, element } of items.filter(({ kind }) => !['p:sp', 'p:grpSp', 'p:pic'].includes(kind))) {
      const spid = shapeId(element, kind);
      const relatedKind = kind === 'p:graphicFrame' ? 'chart' : kind === 'p:oleObj' ? 'oleObject' : kind === 'p:contentPart' ? 'media' : 'unsupportedShape';
      const relationship = relationshipIdFor(element);
      const relatedTarget = relationship ? relationshipMap(archive, slidePath)[relationship] : undefined;
      if (relatedTarget) markPart(parts, relatedTarget, 'unmodeled');
      unmodeled.push({ kind: relatedKind, partPath: relatedTarget ?? slidePath, slideId, ...(spid === undefined ? {} : { spid }), reason: `The ${kind} shape is outside the Phase 1 model`, severity: 'contentLoss', restorable: Boolean(relatedTarget) });
    }
  };

  walk(spTree, rootId, '/p:sld/p:cSld/p:spTree');
  return records;
}

/** Parse a PPTX archive into the durable workspace manifest and untouched parts. */
export async function ingestPptx(options: PptxIngestOptions): Promise<PptxParseResult> {
  let archive: Archive;
  try {
    archive = unzipSync(options.data);
  } catch (error) {
    throw new Error(`Unable to unzip PPTX: ${String(error)}`, { cause: error });
  }
  const contentTypes = parseContentTypes(archive);
  const paths = Object.keys(archive).sort();
  const partRecords: PartRecord[] = [];
  for (const path of paths) {
    const data = archive[path];
    const rels = relationshipMap(archive, path);
    partRecords.push({ path, contentType: contentTypeFor(path, contentTypes), sha256: await sha256(data), byteLength: data.byteLength, role: 'passthrough', ...(Object.keys(rels).length === 0 ? {} : { rels }) });
  }

  const rootRelationships = parseRelationships(archive, '');
  const presentationRelationship = rootRelationships.find((relationship) => relationship.type.endsWith('/officeDocument'));
  const presentationPath = presentationRelationship?.target ?? 'ppt/presentation.xml';
  if (!archive[presentationPath]) throw new Error('PPTX has no presentation.xml part');
  markPart(partRecords, presentationPath, 'modeled');
  const rootRelationshipsPath = relationshipPartPath('');
  if (archive[rootRelationshipsPath]) markPart(partRecords, rootRelationshipsPath, 'modeled');
  markPart(partRecords, '[Content_Types].xml', 'modeled');

  const size = slideSize(archive, presentationPath);
  const slides: SlideRecord[] = [];
  const tree: TreeItemRecord[] = [];
  const styles: Record<string, Style> = {};
  const unmodeled: UnmodeledRecord[] = [];
  for (const [index, slide] of presentationSlides(archive, presentationPath).entries()) {
    markPart(partRecords, slide.path, 'modeled');
    const slideXml = strFromU8(archive[slide.path]);
    const slideRoot = parseXml(archive[slide.path]);
    const slideObject = asObject(slideRoot['p:sld']);
    const cSld = asObject(slideObject?.['p:cSld']);
    const spTree = asObject(cSld?.['p:spTree']);
    if (!spTree) throw new Error(`Slide ${slide.path} has no shape tree`);
    const layout = slideLayoutInfo(archive, slide.path);
    if (layout.layoutPath) markPart(partRecords, layout.layoutPath, 'referenced');
    const notesRelationship = parseRelationships(archive, slide.path).find((relationship) => relationship.type.endsWith('/notesSlide'));
    const rootNodeId = `nd_${slide.id}_root`;
    slides.push({ slideId: slide.id, partPath: slide.path, index, rootNodeId, ...(layout.layoutName === undefined ? {} : { layoutName: layout.layoutName }), ...(layout.layoutType === undefined ? {} : { layoutType: layout.layoutType }), ...(notesRelationship ? { notesPartPath: notesRelationship.target } : {}) });
    tree.push(...parseShapeTree(archive, slide.path, slide.id, slideXml, spTree, size, styles, partRecords, unmodeled, declaredShapeOrder(slideXml)));
  }

  const partRoles = new Set(partRecords.filter((part) => part.role === 'modeled').map((part) => part.path));
  for (const part of partRecords) {
    if (part.path.endsWith('.rels') && !partRoles.has(part.path)) markPart(partRecords, part.path, 'modeled');
  }
  addPartLedgerRows(partRecords, unmodeled);

  return {
    manifest: {
      schemaVersion: 1,
      source: {
        fileName: options.fileName,
        ...(options.relPath === undefined ? {} : { relPath: options.relPath }),
        sha256: await sha256(options.data),
        byteLength: options.data.byteLength,
        importedAt: options.importedAt ?? new Date().toISOString(),
        slideSize: size,
      },
      targets: { tg_source: { label: 'Source size', ...size } },
      styles,
      parts: partRecords,
      slides,
      tree,
      unmodeled,
    },
    files: archive,
  };
}

export const parserInternals = {
  normalizeArchivePath,
  relationshipPartPath,
  resolveTarget,
  textFromBody,
};
