import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Clock3, FolderOpen, Pin, RefreshCw } from "lucide-react";
import { RecentSessionFilter } from "../components/RecentSessionFilter";
import type { FolderLists } from "./workspaceState";

const nameOf = (path: string) => path.split("/").filter(Boolean).at(-1) ?? path;
const option = (path: string) => ({ value: path, path, label: nameOf(path) });
const pinWidth = 112;
const pinGap = 4;

function FolderMenu({ name, paths, directory, disabled, onChoose }: {
  name: string; paths: string[]; directory: string; disabled: boolean; onChoose: (path: string) => void;
}) {
  const options = useMemo(() => paths.map(option), [paths]);
  return <div className="git-repository-picker"><RecentSessionFilter name={name} triggerLabel={name} value={directory}
    options={options} onChange={onChoose} disabled={disabled || !paths.length} searchable placement="viewport" searchSubject="folders" /></div>;
}

export function FolderToolbar({ directory, lists, disabled, available, loading, onChoose, onOpen, onPin, onRefresh }: {
  directory: string; lists: FolderLists; disabled: boolean; available: boolean; loading: boolean; onChoose: (path: string) => void;
  onOpen: () => void; onPin: () => void; onRefresh: () => void;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = slot.current;
    if (!element) return;
    const measure = () => setWidth(element.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const pinned = useMemo(() => lists.pinned.includes(directory), [lists.pinned, directory]);
  const compact = lists.pinned.length * (pinWidth + pinGap) - pinGap > width - 8;
  return <div className="git-toolbar">
    <Clock3 size={14} className="git-toolbar-icon" aria-hidden="true" />
    <FolderMenu name="Recent" paths={lists.recent} directory={directory} disabled={disabled} onChoose={onChoose} />
    <button type="button" className="git-button files-open" title={directory || "Open folder"} aria-label="Choose Folder…" disabled={disabled} onClick={onOpen}>
      <FolderOpen size={14} /><span>{directory ? nameOf(directory) : "Open folder"}</span>
    </button>
    <button type="button" className="git-button git-toolbar-action" title={pinned ? "Unpin folder" : "Pin folder"} aria-label={pinned ? "Unpin folder" : "Pin folder"} aria-pressed={pinned}
      disabled={disabled || (!available && !pinned)} onClick={onPin}><Pin size={14} /></button>
    <button type="button" className="git-button git-refresh" title="Refresh folder" aria-label="Refresh folder" disabled={disabled} onClick={onRefresh}>
      <RefreshCw size={14} className={loading ? "animate-spin" : ""} /></button>
    <div className="files-pins" ref={slot}>
      {compact && lists.pinned.length > 0 ? <FolderMenu name="Pinned" paths={lists.pinned} directory={directory} disabled={disabled} onChoose={onChoose} />
        : lists.pinned.map(path => <button type="button" className="git-button files-pin" key={path} style={{ width: pinWidth }} title={path} disabled={disabled}
            aria-pressed={directory === path} onClick={() => onChoose(path)}><span>{nameOf(path)}</span></button>)}
    </div>
  </div>;
}
