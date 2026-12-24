// Copies an explicit CxC 2.1 scope into an existing isolated worktree. This
// script never stages, commits, pushes, deploys, installs or runs a migration.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { loadDotEnv } from "./migration-common.mjs";
const source = await fs.realpath(process.cwd());
const targetArg = process.argv.slice(2).find(arg => !arg.startsWith("--"));
const target = await fs.realpath(path.resolve(targetArg ?? path.join(os.homedir(), ".codex/worktrees/cxc-v21-preproduccion/rentautos-cloud-master")));
const worktreeRoot = path.join(os.homedir(), ".codex/worktrees");
const relativeTarget = path.relative(worktreeRoot, target);
if (target === source || relativeTarget.startsWith("..") || path.isAbsolute(relativeTarget)) throw new Error("El destino debe ser una copia aislada dentro de .codex/worktrees.");
const git = (args, cwd = source) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();
const base = git(["rev-parse", "HEAD"]);
if (git(["rev-parse", "HEAD"], target) !== base || !git(["branch", "--show-current"], target).startsWith("codex/cxc-v21-")) throw new Error("La copia aislada no coincide con la base de esta entrega.");
const files = new Set([
  "src/pages/ReceivablesV21Page.tsx", "src/receivablesV21.ts", "src/pages/receivables/ReceivablesAgingReport.tsx", "src/pages/receivables/receivablesAging.css",
  "src/pages/controlUnits/FleetStatusModal.tsx",
  "src/pages/RouteCollectionCard.tsx", "src/pages/RouteCollectionDecisionActions.tsx",
  "src/app/AppNavigation.tsx", "src/app/NavigationIcon.tsx", "src/app/appRoutes.ts", "src/app/pageLoaders.ts", "src/lib/supabaseReadQueue.ts",
  "supabase/migrations/20261207000100_cxc_v21_portfolios.sql", "supabase/migrations/20261209000300_cxc_v21_atomic_clear.sql",
  "supabase/migrations/20261209000400_cxc_v21_portfolio_accounts.sql",
  "supabase/migrations/20261210000100_cxc_v21_confirmed_route_payment_reviews.sql",
  "supabase/migrations/20261210000200_cxc_v21_optional_route_review_note.sql",
  "docs/cuentas-por-cobrar-2-1-pendientes.md", "tests/receivables-aging-report.mjs", "scripts/test-cxc-v21.mjs", "scripts/prepare-cxc-v21-release.mjs",
  "scripts/check-cxc-v21-readiness.mjs"
]);
async function collect(directory) {
  for (const entry of await fs.readdir(path.join(source, directory), { withFileTypes: true })) {
    const file = `${directory}/${entry.name}`;
    if (entry.isDirectory()) await collect(file); else files.add(file);
  }
}
await collect("src/pages/receivablesV21");
for (const file of await fs.readdir(path.join(source, "tests"))) if (/^receivables-v21-.*\.mjs$/.test(file)) files.add(`tests/${file}`);
for (const file of await fs.readdir(path.join(source, "docs"))) if (/^cxc-v21-.*\.md$/.test(file)) files.add(`docs/${file}`);
const generated = ["src/AppShell.tsx", "package.json", "package-lock.json", ".gitignore", ".vercelignore", "release/cxc-v21-manifest.json"];
const allowed = new Set([...files, ...generated]);
const dirty = git(["status", "--porcelain", "--untracked-files=all"], target);
for (const line of dirty.split(/\r?\n/).filter(Boolean)) {
  const file = line.slice(3).replaceAll('"', "").replaceAll("\\", "/");
  if (!allowed.has(file)) throw new Error(`Hay un cambio ajeno en la copia aislada: ${file}. No se sobrescribió.`);
}
for (const file of files) { await fs.mkdir(path.dirname(path.join(target, file)), { recursive: true }); await fs.copyFile(path.join(source, file), path.join(target, file)); }
// AppShell has unrelated edits in the main workspace. Recreate only the 2.1
// import, access entry and page block on the committed baseline.
let shell = git(["show", `${base}:src/AppShell.tsx`]);
const workingShell = await fs.readFile(path.join(source, "src/AppShell.tsx"), "utf8");
const start = workingShell.indexOf('        {page === "receivables_v21"');
const end = workingShell.indexOf('        {page === "receivables_v2"', start);
if (start < 0 || end < 0) throw new Error("No se pudo aislar la integración de 2.1.");
const pageBlock = workingShell.slice(start, end).replaceAll('writeStorageValue("cobrapp.module3.street_management.v1", JSON.stringify(value))', 'localStorage.setItem("cobrapp.module3.street_management.v1", JSON.stringify(value))');
shell = shell.replace('const ReceivablesV2Page = lazy(appPageLoaders.receivables_v2);', 'const ReceivablesV2Page = lazy(appPageLoaders.receivables_v2);\nconst ReceivablesV21Page = lazy(appPageLoaders.receivables_v21);')
  .replace('    receivables_v2: canViewReceivables,', '    receivables_v2: canViewReceivables,\n    receivables_v21: canViewReceivables,')
  .replace('        {page === "receivables_v2"', pageBlock + '        {page === "receivables_v2"');
await fs.writeFile(path.join(target, "src/AppShell.tsx"), shell + "\n");
const currentPackage = JSON.parse(await fs.readFile(path.join(source, "package.json"), "utf8"));
const pkg = JSON.parse(git(["show", `${base}:package.json`]));
pkg.devDependencies["@electric-sql/pglite"] = currentPackage.devDependencies["@electric-sql/pglite"];
pkg.scripts["test:cxc-v21"] = "node scripts/test-cxc-v21.mjs";
await fs.writeFile(path.join(target, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
const lock = JSON.parse(git(["show", `${base}:package-lock.json`]));
const currentLock = JSON.parse(await fs.readFile(path.join(source, "package-lock.json"), "utf8"));
lock.packages[""].devDependencies["@electric-sql/pglite"] = pkg.devDependencies["@electric-sql/pglite"];
lock.packages["node_modules/@electric-sql/pglite"] = currentLock.packages["node_modules/@electric-sql/pglite"];
await fs.writeFile(path.join(target, "package-lock.json"), JSON.stringify(lock, null, 2) + "\n");
for (const file of [".gitignore", ".vercelignore"]) await fs.writeFile(path.join(target, file), git(["show", `${base}:${file}`]) + "\n\nartifacts/\ntmp/\n");
const hashes = [];
for (const file of [...files, ...generated.filter(file => !file.startsWith("release/"))].sort()) hashes.push({ file, sha256: createHash("sha256").update(await fs.readFile(path.join(target, file))).digest("hex") });
const manifest = { base, preparedAt: new Date().toISOString(), scope: "Solo Cuentas por cobrar 2.1 y dependencias compartidas enumeradas", files: hashes,
  excludes: ["Autos/OCR/documentos", "Pagos/historial general", "Siniestros/agenda", "cambios de facturación", "almacenamiento IndexedDB", "credenciales y datos operativos"],
  migrationsApplied: false, committed: false, published: false };
await fs.mkdir(path.join(target, "release"), { recursive: true });
await fs.writeFile(path.join(target, "release/cxc-v21-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`Preparados ${hashes.length} archivos en ${target}. Sin commit, push, deploy ni migraciones remotas.`);
if (process.argv.includes("--build")) {
  // Forward only public build configuration. Never copy environment files or
  // expose service credentials to Vite/the candidate directory.
  const values = { ...loadDotEnv(path.join(source, ".env")), ...loadDotEnv(path.join(source, ".env.local")), ...process.env };
  const env = { ...process.env, VITE_PERSISTENCE_MODE: "SUPABASE_ONLY", VITE_SUPABASE_URL: values.VITE_SUPABASE_URL ?? "", VITE_SUPABASE_ANON_KEY: values.VITE_SUPABASE_ANON_KEY ?? "" };
  for (const key of Object.keys(env)) if (/SERVICE_ROLE|SUPABASE_ACCESS_TOKEN|DATABASE_URL|DB_PASSWORD/i.test(key)) delete env[key];
  for (const args of [["node_modules/typescript/bin/tsc", "-p", "tsconfig.app.json", "--noEmit"], ["node_modules/vite/bin/vite.js", "build"]]) {
    const exit = await new Promise(resolve => { const child = spawn(process.execPath, args, { cwd: target, env, stdio: "inherit" }); child.once("close", resolve); child.once("error", () => resolve(1)); });
    if (exit !== 0) { process.exitCode = 1; break; }
  }
}
