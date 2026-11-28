/** Linux /proc readers for an engine's process tree: memory (PSS, RSS) and CPU time. */

import { readdirSync, readFileSync } from "node:fs";

const CLOCK_TICKS_PER_SECOND = 100;

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function parentOf(pid: number): number | null {
  const stat = readText(`/proc/${pid}/stat`);

  if (!stat) return null;

  // the command name is parenthesised and may contain spaces
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");

  return Number(fields[1]);
}

/** Every live descendant of `rootPid`, not including it. */
export function descendants(rootPid: number): number[] {
  const childrenByParent = new Map<number, number[]>();

  for (const entry of readdirSync("/proc")) {
    const pid = Number(entry);

    if (!Number.isInteger(pid)) continue;

    const parent = parentOf(pid);

    if (parent === null) continue;

    childrenByParent.set(parent, [...(childrenByParent.get(parent) ?? []), pid]);
  }

  const found: number[] = [];
  const pending = [rootPid];

  while (pending.length > 0) {
    const children = childrenByParent.get(pending.pop()!) ?? [];

    found.push(...children);
    pending.push(...children);
  }

  return found;
}

export interface MemorySample {
  processes: number;
  pssKib: number;
  rssKib: number;
  unreadable: number;
}

/** PSS and RSS summed over the processes, from smaps_rollup. */
export function memoryOf(pids: number[]): MemorySample {
  let pssKib = 0;
  let rssKib = 0;
  let unreadable = 0;

  for (const pid of pids) {
    const rollup = readText(`/proc/${pid}/smaps_rollup`);

    if (!rollup) {
      unreadable += 1;
      continue;
    }

    pssKib += Number(/^Pss:\s+(\d+)/m.exec(rollup)?.[1] ?? 0);
    rssKib += Number(/^Rss:\s+(\d+)/m.exec(rollup)?.[1] ?? 0);
  }

  return { processes: pids.length, pssKib, rssKib, unreadable };
}

/**
 * CPU milliseconds used by the processes and by their already-reaped
 * children (utime + stime + cutime + cstime).
 */
export function cpuMillisecondsOf(pids: number[]): number {
  let ticks = 0;

  for (const pid of pids) {
    const stat = readText(`/proc/${pid}/stat`);

    if (!stat) continue;

    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");

    // fields[11..14] are utime, stime, cutime, cstime (stat fields 14-17)
    ticks += Number(fields[11]) + Number(fields[12]) + Number(fields[13]) + Number(fields[14]);
  }

  return (ticks * 1000) / CLOCK_TICKS_PER_SECOND;
}

export function commandOf(pid: number): string {
  return (readText(`/proc/${pid}/cmdline`) ?? "").split("\0")[0]?.split("/").pop() ?? "";
}
