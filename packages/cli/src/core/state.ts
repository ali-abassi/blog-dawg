// Blog Dawg keeps local, private state (results, IndexNow, leads, autopilot runs) in .blogdawg/
// beside the blog. Blogs made before the rename used .blogkit/; the first use moves it across.
import { existsSync, lstatSync, renameSync } from "node:fs";
import { join } from "node:path";

export const STATE_DIR = ".blogdawg";
export const LEGACY_STATE_DIR = ".blogkit";

export function stateDir(root: string): string {
  const dir = join(root, STATE_DIR), legacy = join(root, LEGACY_STATE_DIR);
  if (!existsSync(dir) && existsSync(legacy)) {
    try { if (lstatSync(legacy).isDirectory()) renameSync(legacy, dir); else return dir; } catch { return legacy; }
  }
  return dir;
}
