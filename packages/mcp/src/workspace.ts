import { lstatSync, realpathSync } from "node:fs";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export const SCENE_EXT = ".keyform.json";

/**
 * The folder the server may read and write in. Every path an agent gives
 * is resolved inside it, following links, so the server can't touch files elsewhere.
 */
export class Workspace {
  readonly root: string;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  /** Resolve a path inside the workspace, or throw. */
  resolve(p: string): string {
    const full = path.resolve(this.root, p);
    if (!isInside(this.root, full) || !isInside(realPath(this.root), realPath(full))) {
      throw new Error(`"${p}" is outside the workspace (${this.root})`);
    }
    return full;
  }

  /**
   * Run `fn` with the files to itself. Agents often send several edits at once;
   * without this, each would read the same scene and the last save would win.
   */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(fn);
    this.queue = result.catch(() => {});
    return result;
  }

  /** Path relative to the workspace, for messages. */
  relative(full: string): string {
    return path.relative(this.root, full) || ".";
  }

  scenePath(p: string): string {
    if (!p.endsWith(SCENE_EXT)) throw new Error(`Scene files must end in ${SCENE_EXT}: "${p}"`);
    return this.resolve(p);
  }

  async readScene(p: string): Promise<unknown> {
    const full = this.scenePath(p);
    let text: string;
    try {
      text = await readFile(full, "utf8");
    } catch (e) {
      const { code } = e as NodeJS.ErrnoException;
      throw new Error(code === "ENOENT" ? `No scene at "${p}". Create one with write_scene.` : `Can't read "${p}" (${code})`);
    }
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new Error(`"${p}" is not valid JSON: ${(e as Error).message}`);
    }
  }

  async writeScene(p: string, scene: unknown): Promise<string> {
    const full = this.scenePath(p);
    await this.write(full, JSON.stringify(scene, null, 2) + "\n");
    return full;
  }

  async exists(full: string): Promise<boolean> {
    try {
      await access(full);
      return true;
    } catch {
      return false;
    }
  }

  async readText(full: string): Promise<string> {
    try {
      return await readFile(full, "utf8");
    } catch {
      throw new Error(`Can't read "${this.relative(full)}"`);
    }
  }

  async readBytes(full: string): Promise<Uint8Array> {
    try {
      return await readFile(full);
    } catch {
      throw new Error(`Can't read "${this.relative(full)}"`);
    }
  }

  /** The full path of a picture that a scene names, relative to the scene's own folder. */
  picturePath(scene: string, src: string): string {
    return this.resolve(path.join(path.dirname(scene), src));
  }

  /** Write any file inside the workspace, creating folders as needed. */
  async write(full: string, data: string | Uint8Array): Promise<void> {
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, data);
  }
}

function isInside(root: string, full: string): boolean {
  const rel = path.relative(root, full);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
}

/** Where a path really leads, following links. Parts that don't exist yet are kept as they are. */
function realPath(full: string): string {
  try {
    return realpathSync(full);
  } catch {
    if (lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`"${full}" is a broken link`);
    const parent = path.dirname(full);
    return parent === full ? full : path.join(realPath(parent), path.basename(full));
  }
}
