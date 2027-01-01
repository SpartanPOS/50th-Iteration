import { readdir, realpath, stat } from "fs/promises";
import path from "path";
import { pathToFileURL } from "url";
import {
    validateModuleDefinition,
    type DiscoveredModuleEntry,
} from "./contracts.ts";

export const DEFAULT_SPARTAN_MODULES_DIR = path.resolve(
    import.meta.dir,
    "..",
    "spartan_modules"
);

const SAFE_DIR_NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

function isPathInsideRoot(rootDir: string, candidatePath: string): boolean {
    const rel = path.relative(rootDir, candidatePath);
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

async function resolveModuleEntryFile(moduleDirReal: string): Promise<string | null> {
    const candidates = ["index.ts", "module.ts", "index.js"];

    // Check package.json "module" or "main" first if present
    const pkgPath = path.join(moduleDirReal, "package.json");
    try {
        const pkgFile = Bun.file(pkgPath);
        if (await pkgFile.exists()) {
            const pkg = (await pkgFile.json()) as { module?: unknown; main?: unknown };
            const declared =
                typeof pkg.module === "string"
                    ? pkg.module
                    : typeof pkg.main === "string"
                      ? pkg.main
                      : null;
            if (declared) {
                const resolved = path.resolve(moduleDirReal, declared);
                if (isPathInsideRoot(moduleDirReal, resolved)) {
                    const realEntry = await realpath(resolved).catch(() => null);
                    if (realEntry && isPathInsideRoot(moduleDirReal, realEntry)) {
                        return realEntry;
                    }
                }
            }
        }
    } catch {
        // Ignore malformed package.json here; fallback to default entry candidates
    }

    for (const candidate of candidates) {
        const fullPath = path.join(moduleDirReal, candidate);
        try {
            const info = await stat(fullPath);
            if (info.isFile()) {
                const realEntry = await realpath(fullPath);
                if (isPathInsideRoot(moduleDirReal, realEntry)) {
                    return realEntry;
                }
            }
        } catch {
            // Try next candidate
        }
    }

    return null;
}

/**
 * Safely scans `backend/spartan_modules/*` for discoverable external modules.
 * - Skips dotfiles, `node_modules`, and template/private directories starting with `_` (e.g. `__template__`).
 * - Prevents symlink & path traversal escapes outside the modules root directory.
 * - Isolates per-module load/validation errors so a broken module never crashes the server.
 */
export async function discoverSpartanModules(
    modulesDir: string = DEFAULT_SPARTAN_MODULES_DIR,
    options?: { bustCache?: boolean }
): Promise<DiscoveredModuleEntry[]> {
    let rootReal: string;
    try {
        rootReal = await realpath(modulesDir);
    } catch {
        return [];
    }

    let entries: string[];
    try {
        entries = await readdir(rootReal);
    } catch {
        return [];
    }

    const discovered: DiscoveredModuleEntry[] = [];

    for (const entryName of entries.sort()) {
        // Skip hidden dirs, private/template dirs (e.g. __template__), and node_modules
        if (
            entryName.startsWith(".") ||
            entryName.startsWith("_") ||
            entryName === "node_modules"
        ) {
            continue;
        }

        if (!SAFE_DIR_NAME_REGEX.test(entryName)) {
            continue;
        }

        const candidateDir = path.join(rootReal, entryName);
        let candidateReal: string;
        try {
            const dirStat = await stat(candidateDir);
            if (!dirStat.isDirectory()) continue;
            candidateReal = await realpath(candidateDir);
        } catch {
            continue;
        }

        // Guard against symlinks escaping the spartan_modules root
        if (!isPathInsideRoot(rootReal, candidateReal)) {
            discovered.push({
                ok: false,
                id: `spartan.${entryName.toLowerCase()}`,
                name: entryName,
                directory: entryName,
                source: "spartan_module",
                loadError: "Blocked module directory: symlink points outside spartan_modules root",
            });
            continue;
        }

        const entryFile = await resolveModuleEntryFile(candidateReal);
        if (!entryFile) {
            discovered.push({
                ok: false,
                id: `spartan.${entryName.toLowerCase()}`,
                name: entryName,
                directory: entryName,
                source: "spartan_module",
                loadError: "No valid module entry point found (expected index.ts or module.ts)",
            });
            continue;
        }

        try {
            const fileUrl = pathToFileURL(entryFile).href;
            const importSpecifier = options?.bustCache ? `${fileUrl}?t=${Date.now()}` : fileUrl;
            const loaded = (await import(importSpecifier)) as Record<string, unknown>;
            const rawDef = loaded.moduleDefinition ?? loaded.default;

            if (!rawDef) {
                throw new Error(
                    "Module entry must export `moduleDefinition` or a default SpartanModuleDefinition object"
                );
            }

            const definition = validateModuleDefinition(rawDef, "spartan_module", entryName);
            discovered.push({ ok: true, definition });
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            discovered.push({
                ok: false,
                id: `spartan.${entryName.toLowerCase()}`,
                name: entryName,
                directory: entryName,
                source: "spartan_module",
                loadError: message,
            });
        }
    }

    return discovered;
}
