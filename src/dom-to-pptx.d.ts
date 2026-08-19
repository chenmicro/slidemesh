declare module 'dom-to-pptx' {
  export interface DomToPptxOptions {
    fileName?: string;
    skipDownload?: boolean;
    width?: number;
    height?: number;
    layout?: string;
    skipNormalize?: boolean;
  }

  export function exportToPptx(
    target: HTMLElement | string | Array<HTMLElement | string>,
    options?: DomToPptxOptions,
  ): Promise<Blob>;
}
