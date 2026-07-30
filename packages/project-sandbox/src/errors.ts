export type SandboxErrorCode =
  'escape' | 'not_found' | 'not_a_file' | 'not_a_directory' | 'invalid';

/**
 * Typed failure for sandbox path operations. Callers map these to tool
 * results and security audit entries — never leak raw system paths to the model
 * beyond what the user already selected as the project root.
 */
export class SandboxError extends Error {
  readonly code: SandboxErrorCode;

  constructor(code: SandboxErrorCode, message: string) {
    super(message);
    this.name = 'SandboxError';
    this.code = code;
  }
}

export function isSandboxError(err: unknown): err is SandboxError {
  return err instanceof SandboxError;
}
