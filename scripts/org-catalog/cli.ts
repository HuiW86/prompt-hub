import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { writeCatalog } from "./generate.ts";
import { readNotionSnapshot } from "./notion.ts";

try {
  const { values } = parseArgs({
    options: {
      snapshot: { type: "string" },
      "org-repo": { type: "string" },
      "commit-message": { type: "string" },
      "withdrawal-plan": { type: "string" },
    },
  });
  if (!values["org-repo"])
    throw Error(
      "Usage: pnpm org:catalog --org-repo <path> [--snapshot <path>] [--commit-message <path>] [--withdrawal-plan <path outside the org repo>]",
    );
  const snapshot = values.snapshot
    ? JSON.parse(await readFile(values.snapshot, "utf8"))
    : await readNotionSnapshot(process.env);
  await writeCatalog(
    snapshot,
    values["org-repo"],
    values["commit-message"],
    values["withdrawal-plan"],
  );
} catch (error) {
  const message =
    error instanceof SyntaxError
      ? "Invalid JSON input"
      : (error as Error).message;
  console.error(`Catalog generation failed: ${message}`);
  process.exitCode = 1;
}
