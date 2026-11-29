/**
 * Where the WPE adapter's engine comes from, and the bubblewrap command that
 * starts its helper with no network.
 *
 * - A system runtime is the distribution's WPE WebKit 2.54 or newer
 *   (`libwpewebkit-2.0` with the WPEPlatform API). The helper is compiled
 *   against it on first use and cached by source hash, so it always matches the
 *   installed library.
 * - A runtime root (`CUELOOP_WPE_RUNTIME`, made by native/wpe/setup-runtime.sh)
 *   is a separate Linux root with WPE WebKit and a prebuilt helper, for hosts
 *   whose distribution ships an older WebKit. When present it wins.
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

// embedded as text so the compiled cueloop binary, which has no native/ on disk, can still build the helper
import helperSource from "../../native/wpe/cueloop-wpe-helper.c" with { type: "text" };

/** WPE cannot start here: no runtime was found, or the helper did not build against it. */
export class WpeUnavailableError extends Error {
  override readonly name = "WpeUnavailableError";
}

export const MINIMUM_WPE_WEBKIT_VERSION = "2.54";

/**
 * A system runtime's `helperPath` is where the helper built for the installed
 * library lives, built on first launch when missing. A runtime root's `root`
 * holds `rootfs/` (a Linux root with WPE WebKit 2.54+) and `bin/cueloop-wpe-helper`.
 */
export type WpeRuntime =
  | {
      kind: "system";
      helperPath: string;
      webkitVersion: string;
      bubblewrapPath: string;
    }
  | {
      kind: "root";
      root: string;
      bubblewrapPath: string;
    };

const HELPER_PKG_CONFIG_MODULES = [
  "wpe-webkit-2.0",
  "wpe-platform-2.0",
  "json-glib-1.0",
  "cairo",
  "libpng",
];

function findOnPath(executable: string): string | null {
  for (const directory of (process.env.PATH ?? "").split(":")) {
    const candidate = join(directory, executable);

    if (directory && existsSync(candidate)) return candidate;
  }

  return null;
}

interface QuietCommandResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

function runQuietly(command: string[]): QuietCommandResult {
  try {
    const result = Bun.spawnSync(command, { stdout: "pipe", stderr: "pipe" });

    return {
      ok: result.exitCode === 0,
      stdout: result.stdout.toString().trim(),
      stderr: result.stderr.toString(),
    };
  } catch (error) {
    return { ok: false, stdout: "", stderr: String(error) };
  }
}

function runtimeRootDirectory(): string {
  return process.env.CUELOOP_WPE_RUNTIME ?? join(homedir(), ".local", "cueloop-wpe-runtime");
}

function helperCacheDirectory(): string {
  return join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "cueloop", "wpe-helper");
}

/** The installed WPE WebKit version when it is new enough and its development files are present, else null. */
export function systemWpeWebKitVersion(): string | null {
  const pkgConfigPath = findOnPath("pkg-config");

  if (!pkgConfigPath) return null;

  const modules = runQuietly([pkgConfigPath, "--exists", ...HELPER_PKG_CONFIG_MODULES]);
  const newEnough = runQuietly([
    pkgConfigPath,
    `--atleast-version=${MINIMUM_WPE_WEBKIT_VERSION}`,
    "wpe-webkit-2.0",
  ]);

  if (!modules.ok || !newEnough.ok) return null;

  return runQuietly([pkgConfigPath, "--modversion", "wpe-webkit-2.0"]).stdout || null;
}

/**
 * The runtime the adapter would use: a runtime root when one exists, else a
 * system WPE WebKit new enough to build the helper against, else null.
 */
export function findWpeRuntime(): WpeRuntime | null {
  if (process.platform !== "linux") return null;

  const bubblewrapPath = findOnPath("bwrap");

  if (!bubblewrapPath) return null;

  const root = runtimeRootDirectory();

  if (
    existsSync(join(root, "rootfs", "usr")) &&
    existsSync(join(root, "bin", "cueloop-wpe-helper"))
  ) {
    return { kind: "root", root, bubblewrapPath };
  }

  const webkitVersion = systemWpeWebKitVersion();

  if (!webkitVersion || !findOnPath("cc")) return null;

  const sourceHash = createHash("sha256")
    .update(helperSource)
    .update(webkitVersion)
    .digest("hex")
    .slice(0, 16);

  return {
    kind: "system",
    helperPath: join(helperCacheDirectory(), sourceHash, "cueloop-wpe-helper"),
    webkitVersion,
    bubblewrapPath,
  };
}

/**
 * Compile the helper for a system runtime unless the cached one exists. The
 * build writes beside the target and renames into place, so concurrent first
 * launches never see a half-written helper.
 */
export async function ensureWpeHelper(runtime: WpeRuntime): Promise<void> {
  if (runtime.kind !== "system" || existsSync(runtime.helperPath)) return;

  const flags = runQuietly(["pkg-config", "--cflags", "--libs", ...HELPER_PKG_CONFIG_MODULES]);

  if (!flags.ok)
    throw new WpeUnavailableError(
      `pkg-config cannot resolve the WPE helper's libraries: ${flags.stderr}`,
    );

  const directory = dirname(runtime.helperPath);
  const partialPath = `${runtime.helperPath}.${process.pid}.partial`;
  const sourcePath = `${partialPath}.c`;

  mkdirSync(directory, { recursive: true });
  writeFileSync(sourcePath, helperSource);

  const compiler = Bun.spawn(
    ["cc", "-O2", "-o", partialPath, sourcePath, ...flags.stdout.split(/\s+/).filter(Boolean)],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [exitCode, compilerOutput] = await Promise.all([
    compiler.exited,
    new Response(compiler.stderr).text(),
  ]);

  rmSync(sourcePath, { force: true });

  if (exitCode !== 0) {
    rmSync(partialPath, { force: true });
    throw new WpeUnavailableError(`the WPE helper did not compile: ${compilerOutput.slice(-2000)}`);
  }

  renameSync(partialPath, runtime.helperPath);
}

/** `/lib`, `/bin` and friends as the host has them: symlinks into /usr on merged-usr systems, directories elsewhere. */
function hostTopLevelMounts(): string[] {
  return ["/bin", "/sbin", "/lib", "/lib32", "/lib64"].flatMap((path) => {
    try {
      const entry = lstatSync(path);

      if (entry.isSymbolicLink()) return ["--symlink", readlinkSync(path), path];

      return entry.isDirectory() ? ["--ro-bind", path, path] : [];
    } catch {
      return [];
    }
  });
}

/** Host paths a system runtime reads besides /usr: the loader cache, fonts and alternatives links. */
const SYSTEM_RUNTIME_HOST_PATHS = [
  "/etc/ld.so.cache",
  "/etc/fonts",
  "/etc/alternatives",
  "/var/cache/fontconfig",
];

/** Host font directories mounted over a runtime root's, so both engines resolve the same fonts. */
export const HOST_FONT_DIRECTORIES = ["/usr/share/fonts", "/etc/fonts"];

function rootMounts(
  runtime: Extract<WpeRuntime, { kind: "root" }>,
  hostFontDirectories: string[],
): string[] {
  const fontMounts = hostFontDirectories.flatMap((directory) =>
    existsSync(directory) ? ["--ro-bind", directory, directory] : [],
  );
  // a font cache built by the runtime's own fontconfig for those fonts (setup-runtime.sh);
  // without it every new web process rescans every font before its first layout
  const fontCache = join(runtime.root, "fontconfig-cache");
  const fontCacheMount = existsSync(fontCache)
    ? ["--ro-bind", fontCache, "/var/cache/fontconfig"]
    : [];

  return [
    "--ro-bind",
    join(runtime.root, "rootfs"),
    "/",
    "--ro-bind",
    join(runtime.root, "bin"),
    "/opt",
    ...fontMounts,
    ...fontCacheMount,
  ];
}

function systemMounts(runtime: Extract<WpeRuntime, { kind: "system" }>): string[] {
  return [
    "--ro-bind",
    "/usr",
    "/usr",
    ...hostTopLevelMounts(),
    ...SYSTEM_RUNTIME_HOST_PATHS.flatMap((path) =>
      existsSync(path) ? ["--ro-bind", path, path] : [],
    ),
    "--ro-bind",
    dirname(runtime.helperPath),
    "/opt",
  ];
}

/** Host settings the helper reads, passed through the cleared environment. */
const HELPER_SETTINGS = [
  "CUELOOP_WPE_PREWARM",
  "CUELOOP_WPE_FEATURES",
  "CUELOOP_WPE_TRACE",
  "CUELOOP_WPE_PNG_FILTERS",
  "CUELOOP_WPE_PNG_LEVEL",
  "CUELOOP_WPE_CAPTURE_QUIET_MS",
];

/**
 * The bubblewrap command line that starts the helper: read-only system files,
 * fresh user, PID, IPC, UTS, cgroup and network namespaces, an empty home, and
 * a cleared environment. WebKit's own sandbox then wraps each web process.
 */
export function wpeHelperCommand(
  runtime: WpeRuntime,
  hostFontDirectories: string[] = HOST_FONT_DIRECTORIES,
): string[] {
  return [
    runtime.bubblewrapPath,
    ...(runtime.kind === "root" ? rootMounts(runtime, hostFontDirectories) : systemMounts(runtime)),
    // WebKit's own sandbox mounts parts of /sys for its web process
    "--ro-bind",
    "/sys",
    "/sys",
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    "--tmpfs",
    "/tmp",
    "--tmpfs",
    "/run",
    "--dir",
    "/tmp/home",
    "--dir",
    "/run/user",
    "--unshare-user",
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
    "--unshare-net",
    "--unshare-cgroup",
    "--die-with-parent",
    "--clearenv",
    "--setenv",
    "HOME",
    "/tmp/home",
    "--setenv",
    "XDG_RUNTIME_DIR",
    "/tmp/home",
    "--setenv",
    "XDG_CACHE_HOME",
    "/tmp/home/cache",
    "--setenv",
    "XDG_DATA_HOME",
    "/tmp/home/data",
    "--setenv",
    "LANG",
    "C.UTF-8",
    "--setenv",
    "PATH",
    "/usr/bin:/bin",
    // no accessibility bus exists inside the namespace
    "--setenv",
    "NO_AT_BRIDGE",
    "1",
    // Skia rasterizes on the CPU into the SHM buffers the capture view reads;
    // the GL path through Mesa's software rasterizer is slower and larger
    "--setenv",
    "WEBKIT_SKIA_ENABLE_CPU_RENDERING",
    "1",
    // the compositor still draws through Mesa's software rasterizer; one
    // rasterizer thread costs less CPU per frame than a pool for UI frames
    "--setenv",
    "LP_NUM_THREADS",
    "1",
    ...HELPER_SETTINGS.flatMap((name) => {
      const value = process.env[name];

      return value === undefined ? [] : ["--setenv", name, value];
    }),
    ...(process.env.CUELOOP_WPE_EXTRA_ENV ?? "")
      .split(",")
      .filter(Boolean)
      .flatMap((pair) => [
        "--setenv",
        pair.slice(0, pair.indexOf("=")),
        pair.slice(pair.indexOf("=") + 1),
      ]),
    "/opt/cueloop-wpe-helper",
  ];
}
