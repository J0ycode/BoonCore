import { execFile } from "node:child_process";

/**
 * Runs a local command-line tool (tesseract, pdftoppm, heif-dec) installed in the API image. Output is captured in
 * memory; the process is killed after `timeoutMs`. OMP_THREAD_LIMIT=1 keeps tesseract on one core.
 */
export function runBinary(cmd: string, args: string[], timeoutMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, encoding: "buffer", env: { ...process.env, OMP_THREAD_LIMIT: "1" } },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
  });
}

const found = new Map<string, Promise<boolean>>();

/** Whether `cmd` can be started (cached per process). */
export function hasBinary(cmd: string, versionArg = "--version"): Promise<boolean> {
  let probe = found.get(cmd);
  if (!probe) {
    probe = runBinary(cmd, [versionArg], 10_000).then(
      () => true,
      // A non-zero exit still means the tool exists; only "not found" means it is missing.
      (err: NodeJS.ErrnoException) => err.code !== "ENOENT",
    );
    found.set(cmd, probe);
  }
  return probe;
}
