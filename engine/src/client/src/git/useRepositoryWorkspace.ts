import { useState } from "react";
import { loadRepositoryWorkspace, saveRepositoryWorkspace, type RepositoryWorkspace } from "./workspaceState";

export function useRepositoryWorkspace(directory: string) {
  const [state, setState] = useState(() => ({ directory, value: loadRepositoryWorkspace(directory) }));
  if (state.directory !== directory) setState({ directory, value: loadRepositoryWorkspace(directory) });
  function update(patch: Partial<RepositoryWorkspace> | ((previous: RepositoryWorkspace) => Partial<RepositoryWorkspace>)) {
    setState({ directory, value: saveRepositoryWorkspace(directory, patch) });
  }
  return [state.value, update] as const;
}
