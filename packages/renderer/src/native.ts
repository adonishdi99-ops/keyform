import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { LottieJSON } from "@keyform/lottie";
import { parseBackground } from "./options.js";
import type { ContactSheetOptions, FrameRenderer, RenderOptions } from "./types.js";

const BINARY = process.platform === "win32" ? "keyform-render.exe" : "keyform-render";
const inRepo = (path: string) => fileURLToPath(new URL(`../../../${path}/${BINARY}`, import.meta.url));

/** The npm package with this computer's native renderer. Installed along with Keyform where there is one. */
export const NATIVE_PACKAGE = `@keyform/render-${process.platform}-${process.arch}`;

/**
 * Where the native renderer binary is: env KEYFORM_RENDER_BIN, else built or
 * downloaded in the repository, else from npm. Returns undefined if there's none,
 * and throws if KEYFORM_RENDER_BIN names a file that isn't there.
 */
export function findNativeBinary(): string | undefined {
  const fromEnv = process.env.KEYFORM_RENDER_BIN;
  if (fromEnv) {
    if (!existsSync(fromEnv)) throw new Error(`KEYFORM_RENDER_BIN points at "${fromEnv}", which doesn't exist`);
    return fromEnv;
  }
  // cargo build --release, then pnpm renderer:download.
  for (const candidate of [inRepo("target/release"), inRepo("packages/renderer/bin")]) {
    if (existsSync(candidate)) return candidate;
  }
  try {
    return createRequire(import.meta.url).resolve(`${NATIVE_PACKAGE}/${BINARY}`);
  } catch {
    return undefined; // not on npm for this computer, or installed without optional packages
  }
}

/** The native renderer is there, but this computer won't run it. */
export class NativeStartError extends Error {
  constructor(binary: string, cause: unknown) {
    const code = (cause as NodeJS.ErrnoException | undefined)?.code ?? String(cause);
    const why = process.platform === "win32" ? " Windows may have blocked it (Smart App Control or antivirus)." : "";
    super(`The native renderer at "${binary}" couldn't start (${code}).${why} The browser renderer draws the same frames.`, { cause });
    this.name = "NativeStartError";
  }
}

/**
 * Renders Lottie frames with the Rust `keyform-render` binary (dotlottie-rs / ThorVG).
 * Fast, and needs no browser.
 */
export class NativeRenderer implements FrameRenderer {
  readonly engine = "native";
  readonly binary: string;

  constructor(binary?: string) {
    const found = binary ?? findNativeBinary();
    if (!found) {
      throw new Error("The native renderer isn't installed. Get it with `pnpm renderer:download`, build it with `cargo build --release`, or set KEYFORM_RENDER_BIN.");
    }
    this.binary = found;
  }

  async renderFrame(lottie: LottieJSON, seconds: number, opts: RenderOptions = {}): Promise<Buffer> {
    return this.run(lottie, ["--at", String(seconds), ...common(opts)]);
  }

  async contactSheet(lottie: LottieJSON, opts: ContactSheetOptions = {}): Promise<Buffer> {
    const args = common(opts);
    if (opts.count !== undefined) args.push("--count", String(opts.count));
    if (opts.from !== undefined) args.push("--from", String(opts.from));
    if (opts.to !== undefined) args.push("--to", String(opts.to));
    if (opts.columns !== undefined) args.push("--columns", String(opts.columns));
    return this.run(lottie, args);
  }

  async close(): Promise<void> {}

  private run(lottie: LottieJSON, args: string[]): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      // Node reports some failures to start by throwing and others with an "error" event.
      let child: ChildProcessWithoutNullStreams;
      try {
        child = spawn(this.binary, ["-", ...args], { stdio: ["pipe", "pipe", "pipe"] });
      } catch (error) {
        reject(new NativeStartError(this.binary, error));
        return;
      }
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      child.stdout.on("data", (d: Buffer) => out.push(d));
      child.stderr.on("data", (d: Buffer) => err.push(d));
      child.on("error", (error) => reject(new NativeStartError(this.binary, error)));
      child.on("close", (code) => {
        if (code === 0) resolve(Buffer.concat(out));
        else reject(new Error(Buffer.concat(err).toString().trim() || `keyform-render exited with code ${code}`));
      });
      // If the binary stops before reading everything, "close" reports why. Without a
      // listener, the broken pipe would take down the whole process.
      child.stdin.on("error", () => {});
      child.stdin.end(JSON.stringify(lottie));
    });
  }
}

function common(opts: RenderOptions): string[] {
  const args: string[] = [];
  if (opts.width !== undefined) args.push("--width", String(Math.max(1, Math.round(opts.width))));
  if (opts.scale !== undefined) args.push("--scale", String(opts.scale));
  if (opts.background !== undefined) args.push("--background", parseBackground(opts.background));
  return args;
}
