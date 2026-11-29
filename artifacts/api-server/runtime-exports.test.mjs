import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, mkdir, readFile, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const artifactDir = path.dirname(fileURLToPath(import.meta.url));
const packageDir = path.resolve(artifactDir, "../../lib/api-zod");

test("browser exports bundle from sources without an API build or dist files", async () => {
  const temporaryDir = await mkdtemp(path.join(os.tmpdir(), "api-zod-browser-"));
  try {
    const installedDir = path.join(temporaryDir, "node_modules/@workspace/api-zod");
    await mkdir(installedDir, { recursive: true });
    await cp(path.join(packageDir, "src"), path.join(installedDir, "src"), { recursive: true });
    await cp(path.join(packageDir, "package.json"), path.join(installedDir, "package.json"));
    await symlink(path.join(packageDir, "node_modules"), path.join(installedDir, "node_modules"), "dir");
    const manifest = JSON.parse(await readFile(path.join(installedDir, "package.json"), "utf8"));
    const imports = Object.entries(manifest.exports).map(([subpath, entry], index) => {
      assert.equal(entry.browser, entry.workspace, `${subpath} browser build must use sources`);
      const specifier = subpath === "." ? manifest.name : `${manifest.name}/${subpath.slice(2)}`;
      return `import * as entry${index} from ${JSON.stringify(specifier)}; console.log(entry${index});`;
    });
    await build({
      stdin: { contents: imports.join("\n"), resolveDir: temporaryDir },
      platform: "browser",
      bundle: true,
      write: false,
      logLevel: "silent",
    });
  } finally {
    await rm(temporaryDir, { recursive: true, force: true });
  }
});

test("production api-zod exports load without TypeScript sources or workspace conditions", async () => {
  const temporaryDir = await mkdtemp(path.join(os.tmpdir(), "api-zod-runtime-"));
  try {
    const installedDir = path.join(temporaryDir, "node_modules/@workspace/api-zod");
    await mkdir(installedDir, { recursive: true });
    await cp(path.join(packageDir, "dist"), path.join(installedDir, "dist"), { recursive: true });
    await cp(path.join(packageDir, "package.json"), path.join(installedDir, "package.json"));
    // Only external dependencies are shared; the installed package has no src/.
    await symlink(path.join(packageDir, "node_modules"), path.join(installedDir, "node_modules"), "dir");
    const manifest = JSON.parse(await readFile(path.join(installedDir, "package.json"), "utf8"));
    for (const [subpath, entry] of Object.entries(manifest.exports)) {
      assert.match(entry.default, /^\.\/dist\/.*\.js$/, `${subpath} must resolve to compiled JavaScript`);
    }
    const specifiers = Object.keys(manifest.exports).map((subpath) =>
      subpath === "." ? manifest.name : `${manifest.name}/${subpath.slice(2)}`);
    const script = `
      import assert from "node:assert/strict";
      for (const specifier of ${JSON.stringify(specifiers)}) await import(specifier);
      const { allocateBankPaymentFifo } = await import("@workspace/api-zod/bank-payable-fifo");
      assert.deepEqual(allocateBankPaymentFifo([
        { id: 2, date: "2026-11-02", remainingBalance: 100 },
        { id: 1, date: "2026-11-01", remainingBalance: 100 }
      ], 150, "2026-11-03").settlements, [
        { payableId: 1, amount: 100 }, { payableId: 2, amount: 50 }
      ]);
    `;
    execFileSync(process.execPath, ["--input-type=module", "--eval", script], {
      cwd: temporaryDir,
      env: { ...process.env, NODE_OPTIONS: "" },
      stdio: "pipe",
    });
  } finally {
    await rm(temporaryDir, { recursive: true, force: true });
  }
});
