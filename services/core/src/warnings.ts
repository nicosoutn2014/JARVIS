/**
 * The brain index uses `node:sqlite`, which is still flagged experimental, so
 * Node prints one `ExperimentalWarning` per process the first time the module
 * loads. That line is expected and is left alone.
 *
 * It is deliberately **not** suppressed. Suppressing it would mean installing a
 * `process.emitWarning` filter before `node:sqlite` is loaded — the warning is
 * queued at module load and flushed on a later tick, so a filter installed from
 * an entry point that statically imports the server is always too late. Making
 * it work needs a dynamic import plus a load-order constraint no test can
 * protect, and it would hide a true statement: we depend on an unstable API.
 *
 * So the dependency is stated once, on purpose, next to the Node version it
 * requires.
 */
export function announceExperimentalDeps(): void {
  console.log(`[core] node ${process.versions.node} · brain index uses experimental node:sqlite`);
}
