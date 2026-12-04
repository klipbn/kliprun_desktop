import { memo, useEffect, useState } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { DiffView } from '../git/DiffView';
import { RepositoryFileEditor } from '../git/RepositoryFileEditor';
import { request, type BoardTask } from './board';

const MARKDOWN_PLUGINS = [remarkGfm];
const MARKDOWN_COMPONENTS: Components = { img: () => null };

/** The task board refreshes every few seconds; parse a stage file only when its text changes. */
const TaskMarkdown = memo(function TaskMarkdown({ text }: { text: string }) {
  return (
    <Markdown remarkPlugins={MARKDOWN_PLUGINS} skipHtml components={MARKDOWN_COMPONENTS}>
      {text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')}
    </Markdown>
  );
});

export function TaskFiles({ task, reload }: { task: BoardTask; reload: () => Promise<void> }) {
  const [files, setFiles] = useState<string[]>([]),
    [name, select] = useState(''),
    [text, setText] = useState(''),
    [draft, setDraft] = useState('');
  const [edit, setEdit] = useState(false),
    [error, setError] = useState(''),
    [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState('');
  const [revision, setRevision] = useState(task.revision);
  const base = '/tasks/' + task.id + '/files';
  const attempt = task.run?.attempts.at(-1);
  const editable = ['gate', 'hold'].includes(task.run?.wait?.reason ?? '') && name === attempt?.outputFile;
  useEffect(() => {
    let live = true;
    void request<{ files: string[] }>(base)
      .then((r) => {
        if (live) {
          setFiles(r.files);
          select((n) =>
            r.files.includes(n) ? n : r.files.includes(attempt?.outputFile ?? '') ? attempt!.outputFile : (r.files[0] ?? ''),
          );
        }
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [base, task.revision, attempt?.outputFile]);
  useEffect(() => {
    let live = true;
    if (name && !edit)
      void request<{ text: string }>(base + '/' + name)
        .then((r) => {
          if (live) {
            setText(r.text);
            setDraft(r.text);
            setLoaded(name);
            setRevision(task.revision);
            setError('');
          }
        })
        .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [base, name, edit, task.revision]);
  const save = async () => {
    setSaving(true);
    try {
      await request(base + '/' + name, { runId: task.run?.id, revision, text: draft }, 'PUT');
      setEdit(false);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="orch-files">
      {error && <p role="alert">{error}</p>}
      {files.length === 0 ? (
        <p>No files yet.</p>
      ) : (
        <>
          <div className="orch-row">
            <select aria-label="Task file" disabled={edit} value={name} onChange={(e) => select(e.target.value)}>
              {files.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
            {(editable || edit) && (
              <button disabled={loaded !== name} onClick={() => setEdit(!edit)}>
                {edit ? 'Cancel edit' : 'Edit file'}
              </button>
            )}
          </div>
          {loaded !== name ? (
            <p>Loading file…</p>
          ) : edit && editable ? (
            <RepositoryFileEditor
              path={name}
              content={draft}
              savedContent={text}
              saving={saving}
              onChange={setDraft}
              onSave={() => void save()}
            />
          ) : name.endsWith('.diff') ? (
            <DiffView diff={{ patch: text, binary: false, truncated: false }} />
          ) : (
            <div className="repository-markdown-preview">
              <TaskMarkdown text={text} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
