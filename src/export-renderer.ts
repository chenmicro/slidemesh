import { exportToPptx } from 'dom-to-pptx';

export const DOM_TO_PPTX_VERSION = '2.1.1';

export interface ExportTargetSize {
  cx: number;
  cy: number;
}

function base64(data: Uint8Array): string {
  let result = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < data.length; offset += chunk) {
    result += String.fromCharCode(...data.subarray(offset, Math.min(offset + chunk, data.length)));
  }
  return btoa(result);
}

async function waitForImages(root: HTMLElement): Promise<void> {
  const images = Array.from(root.querySelectorAll('img'));
  await Promise.all(images.map((image) => image.complete
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
      image.addEventListener('load', () => resolve(), { once: true });
      image.addEventListener('error', () => resolve(), { once: true });
    })));
}

/** Called by the main process inside a hidden BrowserWindow. */
export async function exportHtmlFragment(html: string, target: ExportTargetSize): Promise<string> {
  document.body.replaceChildren();
  document.body.style.margin = '0';
  const host = document.createElement('main');
  host.innerHTML = html;
  document.body.append(host);
  const slides = Array.from(host.querySelectorAll<HTMLElement>('.sm-export-slide'));
  if (slides.length === 0) throw new Error('Export DOM did not contain a slide');
  await waitForImages(host);
  if (document.fonts) await document.fonts.ready;
  const blob = await exportToPptx(slides, {
    skipDownload: true,
    width: target.cx / 914400,
    height: target.cy / 914400,
    fileName: 'slidemesh-export.pptx',
  });
  return base64(new Uint8Array(await blob.arrayBuffer()));
}

export function installExportRenderer(): void {
  window.__slidemeshExport = exportHtmlFragment;
}

declare global {
  interface Window {
    __slidemeshExport?: (html: string, target: ExportTargetSize) => Promise<string>;
  }
}
