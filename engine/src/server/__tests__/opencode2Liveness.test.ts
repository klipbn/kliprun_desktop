import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanOpenCode2TuiCwds } from "../opencode2/liveness";
import { probeOpenCodeVersion, tuiCwds } from "../liveness";

test("OpenCode 2 liveness includes only interactive V2 terminal directories", async () => {
  const commands: string[][] = [];
  const directories = await scanOpenCode2TuiCwds({
    run: async command => {
      commands.push(command);
      if (command[0] === "ps") return "100 /opt/opencode\n101 /opt/opencode run demo\n102 /opt/other\n";
      if (command[0] === "lsof") return "p100\nfcwd\nn/v2-project\np101\nfcwd\nn/ignored\n";
      return null;
    },
    versionProbe: async executable => executable === "/opt/opencode" ? 2 : null,
  });

  expect(directories).toEqual(new Set(["/v2-project"]));
  expect(commands[1]).toEqual(["lsof", "-a", "-Fn", "-d", "cwd,txt", "-p", "100"]);
});

test("OpenCode 2 liveness reports process scan failures instead of an empty terminal set", async () => {
  expect(await scanOpenCode2TuiCwds({ run: async () => null, versionProbe: async () => 2 })).toBeNull();
  expect(await scanOpenCode2TuiCwds({
    run: async command => command[0] === "ps" ? "100 /opt/opencode\n" : null,
    versionProbe: async () => 2,
  })).toBeNull();
});

test("the process image decides the version even when argv0 is a bare name outside the engine PATH", async () => {
  // The engine runs with /usr/bin:/bin, while terminals also search Homebrew, ~/.bun/bin and ~/.local/bin.
  const commands: string[][] = [];
  const run = async (command: string[]) => {
    commands.push(command);
    if (command[0] === "ps") return "200 opencode\n201 opencode --continue\n";
    if (command[0] === "lsof") return "p200\nfcwd\nn/v2-project\nftxt\nn/opt/homebrew/bin/opencode\nftxt\nn/usr/lib/dyld\n"
      + "p201\nfcwd\nn/v1-project\nftxt\nn/Users/demo/.bun/bin/opencode\n";
    return null;
  };
  const versionProbe = async (executable: string) => executable === "/opt/homebrew/bin/opencode" ? 2 : executable === "/Users/demo/.bun/bin/opencode" ? 1 : null;

  expect(await scanOpenCode2TuiCwds({ run, versionProbe })).toEqual(new Set(["/v2-project"]));
  expect(await tuiCwds(versionProbe, run)).toEqual(new Map([["201", "/v1-project"]]));
  // One ps and one lsof per scan, whatever the number of terminals.
  expect(commands.map(command => command[0])).toEqual(["ps", "lsof", "ps", "lsof"]);
});

test("a process that exits between ps and lsof is skipped without probing its version", async () => {
  const probed: string[] = [];
  const directories = await scanOpenCode2TuiCwds({
    run: async command => command[0] === "ps" ? "300 /opt/opencode\n" : "",
    versionProbe: async executable => { probed.push(executable); return 2; },
  });
  expect(directories).toEqual(new Set());
  expect(probed).toEqual([]);
});

test("a version probe that times out is retried instead of cached", async () => {
  const directory = mkdtempSync(join(tmpdir(), "kliprun-opencode-probe-"));
  const executable = join(directory, "opencode");
  // A disposable script standing in for a slow first launch; it never starts an agent.
  writeFileSync(executable, `#!/bin/sh\nif [ ! -f "$0.ran" ]; then touch "$0.ran"; exec sleep 3; fi\necho "opencode v2.2.5"\n`);
  chmodSync(executable, 0o700);
  try {
    expect(await probeOpenCodeVersion(executable)).toBeNull();
    expect(await probeOpenCodeVersion(executable)).toBe(2);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
