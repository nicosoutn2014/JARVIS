import { useCallback, useEffect, useState } from 'react';

const CORE_BASE = 'http://127.0.0.1:4820';

interface BrowseEntry {
  name: string;
  path: string;
  type: 'dir';
}

interface BrowseBody {
  path: string;
  parent: string | null;
  entries: BrowseEntry[];
}

interface RecentRow {
  rootPath: string;
  displayName: string;
  selectedAt: string;
}

interface ProjectBrowserProps {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onSelect: (absolutePath: string) => Promise<void>;
}

export function ProjectBrowser(props: ProjectBrowserProps): React.JSX.Element | null {
  const { open, busy, onClose, onSelect } = props;
  const [roots, setRoots] = useState<string[]>([]);
  const [recents, setRecents] = useState<RecentRow[]>([]);
  const [browse, setBrowse] = useState<BrowseBody | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadBrowse = useCallback(async (path?: string) => {
    setLoading(true);
    setError(null);
    try {
      const qs = path !== undefined ? `?path=${encodeURIComponent(path)}` : '';
      const res = await fetch(`${CORE_BASE}/v1/project/browse${qs}`);
      const body = (await res.json()) as BrowseBody & { message?: string };
      if (!res.ok) throw new Error(body.message ?? 'Browse failed');
      setBrowse(body);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Browse failed');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void (async () => {
      try {
        const [r1, r2] = await Promise.all([
          fetch(`${CORE_BASE}/v1/project/roots`),
          fetch(`${CORE_BASE}/v1/project/recents`),
        ]);
        const rootsBody = (await r1.json()) as { roots?: string[] };
        const recentsBody = (await r2.json()) as { recents?: RecentRow[] };
        setRoots(rootsBody.roots ?? []);
        setRecents(recentsBody.recents ?? []);
        await loadBrowse(rootsBody.roots?.[0]);
      } catch {
        setError('Could not load folders — is the core running?');
      }
    })();
  }, [open, loadBrowse]);

  if (!open) return null;

  return (
    <div className="project-browser-backdrop" role="presentation" onClick={onClose}>
      <div
        className="project-browser"
        role="dialog"
        aria-label="Select project folder"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row row-between">
          <h2 className="panel-title">Select project</h2>
          <button type="button" className="linkish" disabled={busy} onClick={onClose}>
            Close
          </button>
        </div>

        {recents.length > 0 && (
          <div className="project-browser-section">
            <p className="muted">Recent</p>
            <ul className="project-browser-list">
              {recents.map((r) => (
                <li key={r.rootPath}>
                  <button
                    type="button"
                    disabled={busy || loading}
                    onClick={() => {
                      void onSelect(r.rootPath);
                    }}
                  >
                    <strong>{r.displayName}</strong>
                    <span className="muted">{r.rootPath}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="project-browser-section">
          <p className="muted">Browse</p>
          <div className="project-browser-chips">
            {roots.map((root) => (
              <button
                key={root}
                type="button"
                disabled={busy || loading}
                onClick={() => {
                  void loadBrowse(root);
                }}
              >
                {root.split('/').pop() || root}
              </button>
            ))}
          </div>
          {browse && (
            <>
              <p className="project-path" title={browse.path}>
                {browse.path}
              </p>
              <div className="row">
                <button
                  type="button"
                  disabled={busy || loading || !browse.parent}
                  onClick={() => {
                    if (browse.parent) void loadBrowse(browse.parent);
                  }}
                >
                  ↑ Up
                </button>
                <button
                  type="button"
                  disabled={busy || loading}
                  onClick={() => {
                    void onSelect(browse.path);
                  }}
                >
                  Use this folder
                </button>
              </div>
              <ul className="project-browser-list">
                {browse.entries.map((e) => (
                  <li key={e.path}>
                    <button
                      type="button"
                      className="project-browser-folder"
                      disabled={busy || loading}
                      onClick={() => {
                        void loadBrowse(e.path);
                      }}
                    >
                      <span className="project-browser-folder-mark" aria-hidden="true">
                        ▸
                      </span>
                      <span>{e.name}</span>
                    </button>
                  </li>
                ))}
                {browse.entries.length === 0 && <li className="muted">No subfolders</li>}
              </ul>
            </>
          )}
        </div>

        {error && <p className="error">{error}</p>}
        {loading && <p className="muted">Loading…</p>}
      </div>
    </div>
  );
}
