import { useCallback, useEffect, useState } from 'react';
import type { MemoryRecord } from '@jarvis/contracts';

const CORE_BASE = 'http://127.0.0.1:4820';

interface WorkingRow {
  kind: 'working';
  content: string;
  source: string;
  scope: string;
}

interface MemoryPanelProps {
  busy: boolean;
  hasProject: boolean;
}

export function MemoryPanel(props: MemoryPanelProps): React.JSX.Element {
  const { busy, hasProject } = props;
  const [working, setWorking] = useState<WorkingRow[]>([]);
  const [project, setProject] = useState<MemoryRecord[]>([]);
  const [global, setGlobal] = useState<MemoryRecord[]>([]);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<MemoryRecord[] | null>(null);
  const [draft, setDraft] = useState('');
  const [source, setSource] = useState('user note');
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');

  const refresh = useCallback(async () => {
    if (!hasProject) {
      setWorking([]);
      setProject([]);
      setGlobal([]);
      return;
    }
    try {
      const res = await fetch(`${CORE_BASE}/v1/memory`);
      if (!res.ok) throw new Error('memory list failed');
      const body = (await res.json()) as {
        working: WorkingRow[];
        project: MemoryRecord[];
        global: MemoryRecord[];
      };
      setWorking(body.working);
      setProject(body.project);
      setGlobal(body.global);
      setError(null);
    } catch {
      setError('Core unreachable or no project');
    }
  }, [hasProject]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function search(): Promise<void> {
    if (!query.trim()) {
      setHits(null);
      return;
    }
    const res = await fetch(`${CORE_BASE}/v1/memory/search?q=${encodeURIComponent(query)}`);
    if (!res.ok) {
      setError('Search failed');
      return;
    }
    const body = (await res.json()) as { hits: MemoryRecord[] };
    setHits(body.hits);
  }

  async function saveDraft(): Promise<void> {
    if (!draft.trim()) return;
    setStatus('Saving…');
    const res = await fetch(`${CORE_BASE}/v1/memory`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        content: draft.trim(),
        kind: 'project',
        source: source.trim() || 'user note',
        confidence: 1,
        sensitivity: 'normal',
      }),
    });
    if (!res.ok) {
      setError('Save failed');
      setStatus('');
      return;
    }
    setDraft('');
    setStatus('Saved');
    await refresh();
  }

  async function summarize(): Promise<void> {
    setStatus('Summarizing session…');
    const res = await fetch(`${CORE_BASE}/v1/memory/summarize`, { method: 'POST' });
    if (!res.ok) {
      setError('Need more chat history to summarize');
      setStatus('');
      return;
    }
    setStatus('Episodic summary saved');
    await refresh();
  }

  async function patch(
    id: string,
    where: 'project' | 'global',
    body: { content?: string; status?: 'active' | 'pinned' | 'archived' },
  ): Promise<void> {
    const res = await fetch(`${CORE_BASE}/v1/memory/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, where }),
    });
    if (!res.ok) {
      setError('Update failed');
      return;
    }
    setEditingId(null);
    await refresh();
  }

  async function forget(id: string, where: 'project' | 'global'): Promise<void> {
    const res = await fetch(`${CORE_BASE}/v1/memory/${id}`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ where }),
    });
    if (!res.ok) {
      setError('Forget failed');
      return;
    }
    await refresh();
  }

  function renderList(items: MemoryRecord[], where: 'project' | 'global'): React.JSX.Element {
    if (items.length === 0) {
      return <p className="muted">None yet.</p>;
    }
    return (
      <ul className="memory-list">
        {items.map((m) => (
          <li key={m.id} className="memory-item">
            <div className="memory-meta">
              <span className="memory-kind">
                {m.kind} · {m.status}
              </span>
              <span className="muted" title={m.source}>
                {m.source}
              </span>
            </div>
            {editingId === m.id ? (
              <textarea
                className="textarea"
                rows={3}
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
              />
            ) : (
              <p className="memory-content">{m.content}</p>
            )}
            <div className="row gap">
              {editingId === m.id ? (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void patch(m.id, where, { content: editText })}
                  >
                    Save edit
                  </button>
                  <button type="button" disabled={busy} onClick={() => setEditingId(null)}>
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setEditingId(m.id);
                    setEditText(m.content);
                  }}
                >
                  Edit
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void patch(m.id, where, {
                    status: m.status === 'pinned' ? 'active' : 'pinned',
                  })
                }
              >
                {m.status === 'pinned' ? 'Unpin' : 'Pin'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void patch(m.id, where, { status: 'archived' })}
              >
                Archive
              </button>
              <button type="button" disabled={busy} onClick={() => void forget(m.id, where)}>
                Forget
              </button>
            </div>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section className="panel" aria-label="Memory">
      <div className="row row-between">
        <h2 className="panel-title">Memory</h2>
        <button type="button" disabled={busy || !hasProject} onClick={() => void refresh()}>
          Refresh
        </button>
      </div>
      {!hasProject ? (
        <p className="muted">Select a project to inspect persistent memory.</p>
      ) : (
        <>
          <p className="muted">
            Working = this session’s chat. Project/global survive restarts (outside the project
            tree).
          </p>
          {error ? <p className="error">{error}</p> : null}
          {status ? <p className="muted">{status}</p> : null}

          <div className="row gap">
            <input
              className="input"
              placeholder="Search memories…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              disabled={busy}
            />
            <button type="button" disabled={busy} onClick={() => void search()}>
              Search
            </button>
            <button type="button" disabled={busy} onClick={() => void summarize()}>
              Summarize session
            </button>
          </div>

          {hits ? (
            <div className="memory-section">
              <h3 className="label">Search hits</h3>
              {renderList(hits, 'project')}
            </div>
          ) : null}

          <div className="memory-section">
            <h3 className="label">Add project memory</h3>
            <textarea
              className="textarea"
              rows={2}
              placeholder="Convention to remember…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={busy}
            />
            <input
              className="input"
              placeholder="Source"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              disabled={busy}
            />
            <button type="button" disabled={busy || !draft.trim()} onClick={() => void saveDraft()}>
              Save
            </button>
          </div>

          <div className="memory-section">
            <h3 className="label">Project ({project.length})</h3>
            {renderList(project, 'project')}
          </div>
          <div className="memory-section">
            <h3 className="label">Global ({global.length})</h3>
            {renderList(global, 'global')}
          </div>
          <div className="memory-section">
            <h3 className="label">Working ({working.length} turns)</h3>
            {working.length === 0 ? (
              <p className="muted">Empty until you chat.</p>
            ) : (
              <ul className="memory-list">
                {working.slice(-6).map((w, i) => (
                  <li key={`${w.source}-${String(i)}`} className="memory-item">
                    <div className="memory-meta">
                      <span className="memory-kind">working</span>
                      <span className="muted">{w.source}</span>
                    </div>
                    <p className="memory-content">{w.content.slice(0, 280)}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
