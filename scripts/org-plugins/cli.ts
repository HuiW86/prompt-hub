import { join, resolve } from "node:path";
import {
  buildOrgPlugins,
  loadOrgCatalog,
  writeOrgPlugins,
} from "./generate.ts";

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

const orgRepo = arg("--org-repo");
const catalogDir =
  arg("--catalog") ?? (orgRepo ? join(orgRepo, "catalog") : undefined);
const outDir = arg("--out") ?? orgRepo;
const rolesArg = arg("--roles");
const includePlaceholders = hasFlag("--include-placeholders");
const dryRun = hasFlag("--dry-run");

if (!catalogDir || (!dryRun && !outDir)) {
  console.error(
    "Usage: pnpm org:plugins --org-repo <dir> [--roles name1,name2] [--include-placeholders] [--dry-run]\n" +
      "   or: pnpm org:plugins --catalog <catalog-dir> --out <output-dir> [--roles ...]",
  );
  process.exit(1);
}

const options = {
  roles: rolesArg
    ? rolesArg
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined,
  includePlaceholders,
};

const result = dryRun
  ? buildOrgPlugins(await loadOrgCatalog(resolve(catalogDir)), options)
  : await writeOrgPlugins(resolve(catalogDir), resolve(outDir!), options);

console.log(
  `Generated ${result.plugins.length} role plugin(s) (${result.files.length} files, generation=${result.generation.slice(0, 12)})${dryRun ? " [dry-run]" : ""}:`,
);
for (const p of result.plugins) {
  console.log(
    `  ✓ ${p.slug} (${p.roleName}) — 1 agent, ${p.skillCount} skills, ${p.promptCount} commands, ${p.stageCount} RACI stages, ${p.deliverableCount} deliverables`,
  );
}
if (result.skipped.length > 0) {
  console.log(`Skipped ${result.skipped.length} role(s):`);
  for (const s of result.skipped) {
    console.log(`  - ${s.roleName} [${s.reason}]`);
  }
}
if (result.fallbackNames.length > 0) {
  console.log(
    `${result.fallbackNames.length} prompt(s)/skill(s) have no 英文名 and use a fallback name; fill 英文名 in Notion:`,
  );
  for (const f of result.fallbackNames) {
    console.log(`  - [${f.kind}] ${f.title} → ${f.slug}`);
  }
}
if (result.withheld.length > 0) {
  console.log(
    `Withheld ${result.withheld.length} skill(s) that may not be distributed (ADR-044):`,
  );
  for (const s of result.withheld) {
    console.log(`  - ${s.title} [${s.reasons.join(", ")}]`);
  }
}
