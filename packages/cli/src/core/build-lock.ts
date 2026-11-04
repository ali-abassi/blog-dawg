import { createHash } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { preflightBuildLocation } from "./build-output.js";
import { completeBuildJournal, type BuildJournal } from "./build-recovery.js";
import { readConfigText, safeOutputFile } from "./files.js";

interface Owner { version: 1; pid: number; source: string; output: string; basePath: string }
const LIMIT = 32 * 1024 * 1024;
function lockPath(output: string): string {
  const resolved = resolve(output), name = createHash("sha256").update(resolved).digest("hex").slice(0, 24);
  return join(dirname(resolved), `.blogdawg-build-${name}`);
}
function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
}
function readOwner(lock: string, output: string): Owner {
  const path = join(lock, "owner.json"), text = readConfigText(path, 4096);
  if (!text) throw new Error(`Build lock is incomplete; preserve and inspect ${lock}.`);
  let owner: Owner; try { owner = JSON.parse(text) as Owner; } catch { throw new Error(`Invalid build lock; preserve and inspect ${lock}.`); }
  if (owner.version !== 1 || !Number.isSafeInteger(owner.pid) || owner.pid < 1 || owner.output !== resolve(output) || typeof owner.source !== "string" || typeof owner.basePath !== "string") throw new Error(`Invalid build lock; preserve and inspect ${lock}.`);
  return owner;
}
function writeOwner(lock: string, owner: Owner): void {
  const file = safeOutputFile(join(lock, "owner.json"));
  writeFileSync(file, JSON.stringify(owner), { flag: "wx", mode: 0o600 });
}

export async function withBuildLock<T>(source: string, output: string, basePath: string, run: (stage: string, journal: string) => Promise<T>): Promise<T> {
  const resolved = resolve(output), lock = lockPath(resolved), owner: Owner = { version: 1, pid: process.pid, source: resolve(source), output: resolved, basePath };
  preflightBuildLocation(source, resolved);
  mkdirSync(dirname(resolved), { recursive: true });
  try { mkdirSync(lock, { mode: 0o700 }); writeOwner(lock, owner); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const previous = readOwner(lock, resolved);
    if (alive(previous.pid)) throw new Error(`Build destination is in use by process ${previous.pid}.`);
    const claim = join(lock, "recovering");
    try { mkdirSync(claim, { mode: 0o700 }); }
    catch (claimError) { if ((claimError as NodeJS.ErrnoException).code === "EEXIST") throw new Error(`Build recovery is already claimed; preserve and inspect ${lock}.`); throw claimError; }
    try {
      const journal = readConfigText(join(lock, "journal.json"), LIMIT);
      if (journal !== undefined) {
        preflightBuildLocation(previous.source, resolved);
        let saved: BuildJournal; try { saved = JSON.parse(journal) as BuildJournal; } catch { throw new Error(`Invalid build recovery journal; preserve and inspect ${lock}.`); }
        completeBuildJournal(saved, resolved, join(lock, "stage"), previous.basePath);
      }
      rmSync(join(lock, "stage"), { recursive: true, force: true });
      rmSync(join(lock, "journal.json"), { force: true });
      rmSync(join(lock, "owner.json"), { force: true });
      writeOwner(lock, owner);
    } finally { rmSync(claim, { recursive: true, force: true }); }
  }
  const stage = join(lock, "stage"), journal = join(lock, "journal.json");
  try {
    mkdirSync(stage, { mode: 0o700 });
    const result = await run(stage, journal);
    rmSync(lock, { recursive: true, force: true });
    return result;
  } catch (error) {
    if (!existsSync(journal)) rmSync(lock, { recursive: true, force: true });
    throw error;
  }
}
