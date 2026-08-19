export const ERROR_CODES = [
  'INVALID_PARAMS',
  'NOT_FOUND',
  'INVARIANT_VIOLATION',
  'STALE_REVISION',
  'UNSUPPORTED',
  'IO_ERROR',
  'PARSE_ERROR',
  'EXPORT_FAILED',
  'INTERNAL',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export const ERROR_REMEDIATION: Record<ErrorCode, string> = {
  INVALID_PARAMS: 'Fix the field or invariant named in details.path, then retry.',
  NOT_FOUND: 'Refresh the current document and retry with a current identifier.',
  INVARIANT_VIOLATION: 'Choose a target that does not violate the named tree invariant.',
  STALE_REVISION: 'Read the current revision and reapply the change.',
  UNSUPPORTED: 'Convert the source to a supported .pptx file or use a supported method.',
  IO_ERROR: 'Check the path, permissions, free space, and whether the file was moved.',
  PARSE_ERROR: 'Repair or decrypt the source deck, then open it again.',
  EXPORT_FAILED: 'Check the output path and run export.preflight for actionable warnings.',
  INTERNAL: 'Report this error with the request id so the structured log can be inspected.',
};

export function isErrorCode(value: string): value is ErrorCode {
  return (ERROR_CODES as readonly string[]).includes(value);
}

export function remediationFor(code: string): string {
  return isErrorCode(code)
    ? ERROR_REMEDIATION[code]
    : 'Retry the operation. If it continues to fail, report the request id.';
}

export interface ErrorOptions {
  message?: string;
  details?: Record<string, unknown>;
  retryable?: boolean;
}

export function apiError(code: ErrorCode, options: ErrorOptions = {}): {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
  retryable: boolean;
} {
  return {
    code,
    message: options.message ?? remediationFor(code),
    ...(options.details === undefined ? {} : { details: options.details }),
    retryable: options.retryable ?? (code === 'STALE_REVISION' || code === 'IO_ERROR' || code === 'EXPORT_FAILED'),
  };
}
