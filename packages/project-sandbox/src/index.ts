export { SandboxError, isSandboxError, type SandboxErrorCode } from './errors.js';
export { DEFAULT_IGNORE_DIRS, shouldIgnoreDir } from './ignore.js';
export {
  assertContained,
  assertLexicalContainment,
  canonicalizeRoot,
  isContained,
  resolveContainedDirectory,
  resolveContainedFile,
  resolveContainedPath,
  resolveCreatableContainedPath,
  toProjectRelative,
} from './paths.js';
