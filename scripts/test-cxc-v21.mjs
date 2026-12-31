import { spawn } from "node:child_process";
import fs from "node:fs/promises";
const tests = [
  "active-current-gps",
  "gps-only-record", "partial-route-record", "partial-route-ui", "morning-session", "evening-session",
  "sunday-next", "full-portfolio-db",
  "sunday-reservations-db", "sunday-reservations-ui",
  "reservation-recovery",
  "collector-session-recovery",
  "reload-cleanup-db", "reload-cleanup-ui",
  "reload-pending-work", "reload-pending-contact-notes", "reload-review-date", "reload-retry-advance",
  "automatic-draft-model", "automatic-draft-recovery-safety",
  "cross-device-management-sync", "cross-device-contact-sync",
  "contact-refresh-race", "management-read-failure-preserves-checks", "clear-trigger-investigation",
  "autosave-reload-values", "autosave-backup-reconnect",
  "sunday-access", "sunday-access-db",
  "contact-save-data", "contact-save-recovery",
  "management-drafts-optional", "management-drafts-autobackup",
  "management-drafts-unavailable",
  "management-drafts-model", "management-drafts-db", "management-drafts-reopen", "management-drafts-contact", "management-drafts-conflict",
  "morning-pending",
  "management-activity-db",
  "management-activity-data",
  "clear-idle-session", "clear-yomira-feedback",
  "daily-start-db", "daily-start-ui",
  "route-single-attempt", "route-sync-reservation", "save-failure-retry-advance",
  "management-activity-ui",
  "navigation-completion-db", "navigation-live-state", "navigation-cloud-db", "cross-device-navigation", "unit-attention", "unit-attention-ui", "search-review-advance", "resume-navigation", "reopen-navigation", "contacted-advance", "complete-traversal", "shift-traversal", "period-commitment", "period-management", "unpaid-balance",
  "payments-today", "parallel-payments", "payment-snapshot", "payment-snapshot-db", "payment-snapshot-ui", "startup", "contact-copy", "contact-copy-refresh", "daily-contact", "morning-advance", "shift-access", "contact-filters",
  "portfolios", "portfolios-cloud", "portfolios-db", "clear-management-db", "clear-management-ui", "clear-portfolio-db", "clear-portfolio-ui", "production-contacts", "next-action", "operational-review",
  "unit-status", "payment-history", "weekly-rent", "no-inner-scroll", "aging-access",
  "route-payment-review-db", "route-payment-review-ui", "route-payment-resume", "route-payment-review-local", "route-payment-amounts", "route-card-compatibility", "route-publication-fast", "route-publication-confirmation-db"
].map(name => `tests/receivables-v21-${name}.mjs`).concat("tests/receivables-aging-report.mjs");
const queue = [...tests], results = [];
await fs.mkdir("artifacts", { recursive: true });
await Promise.all(Array.from({ length: 2 }, async () => {
  while (queue.length) {
    const file = queue.shift(), started = Date.now();
    const result = await new Promise(resolve => {
      const child = spawn(process.execPath, [file], { stdio: ["ignore", "pipe", "pipe"] });
      let output = ""; child.stdout.on("data", data => output += data); child.stderr.on("data", data => output += data);
      const timer = setTimeout(() => child.kill(), 180_000);
      child.once("error", error => { clearTimeout(timer); resolve({ file, passed: false, output: String(error) }); });
      child.once("close", code => { clearTimeout(timer); resolve({ file, passed: code === 0, output, ms: Date.now() - started }); });
    });
    results.push(result); console.log(`${result.passed ? "PASS" : "FAIL"} ${file}`);
    if (!result.passed) console.error(result.output.slice(-5000));
  }
}));
const report = { date: new Date().toISOString(), scope: "Cuentas por cobrar 2.1; fixtures y SQL aislados; sin escrituras remotas", passed: results.every(r => r.passed), results };
await fs.writeFile("artifacts/cxc-v21-test-report.json", JSON.stringify(report, null, 2));
console.log(`${results.filter(r => r.passed).length}/${results.length} comprobaciones correctas. Informe: artifacts/cxc-v21-test-report.json`);
if (!report.passed) process.exitCode = 1;
