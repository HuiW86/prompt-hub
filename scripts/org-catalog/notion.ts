import {
  Client,
  collectPaginatedAPI,
  isFullPage,
  LogLevel,
} from "@notionhq/client";
import {
  catalogFields,
  schemaVersion,
  sourceLibraries,
} from "../../src/org/catalog-contract.ts";
import { isReverseSchema, reverseRelationFields } from "./role-relation.ts";

/** NOTION_<LIBRARY>_DATA_SOURCE_ID, e.g. NOTION_RACI_DATA_SOURCE_ID. */
export const sourceIdVariable = (library: string) =>
  `NOTION_${library.toUpperCase()}_DATA_SOURCE_ID`;

/** Reads every library; `client` replaces the Notion client in tests. */
export async function readNotionSnapshot(
  env: NodeJS.ProcessEnv,
  client?: Client,
) {
  const missing = [
    "NOTION_TOKEN",
    ...sourceLibraries.map(sourceIdVariable),
  ].filter((name) => !env[name]);
  if (missing.length) throw Error(`Set ${missing.join(", ")}`);
  const notion =
    client ??
    new Client({
      auth: env.NOTION_TOKEN,
      logLevel: LogLevel.ERROR,
      logger: () => {},
    });
  const libraries: Record<string, unknown> = {};
  // roles.提示词 is read in full only when prompts.角色 is legacy text, so a
  // native relation never depends on the reverse field.
  // The prompts schema read here is the one used below, so both agree.
  let promptsSource: Awaited<ReturnType<typeof notion.dataSources.retrieve>>;
  try {
    promptsSource = await notion.dataSources.retrieve({
      data_source_id: env[sourceIdVariable("prompts")]!,
    });
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? error.code
        : "invalid response";
    throw Error(`prompts: Notion read failed (${code})`, { cause: error });
  }
  const reverse =
    "properties" in promptsSource && isReverseSchema(promptsSource.properties);
  for (const library of sourceLibraries) {
    try {
      const dataSource =
        library === "prompts"
          ? promptsSource
          : await notion.dataSources.retrieve({
              data_source_id: env[sourceIdVariable(library)]!,
            });
      if (!("properties" in dataSource))
        throw Error("data source schema unavailable");
      const pages = await collectPaginatedAPI(notion.dataSources.query, {
        data_source_id: dataSource.id,
      });
      const names = [
        ...Object.keys(catalogFields[library]),
        ...((reverse &&
          (reverseRelationFields as Record<string, readonly string[]>)[
            library
          ]) ||
          []),
      ];
      for (const page of pages) {
        if (!isFullPage(page))
          throw Error("data source returned a partial page");
        for (const name of names) {
          const field = page.properties[name];
          if (!field) continue;
          if (
            field.type === "relation" ||
            (field.type === "rich_text" && field.rich_text.length >= 25) ||
            (field.type === "title" && field.title.length >= 25)
          ) {
            const values = await collectPaginatedAPI(
              async (params: { start_cursor?: string }) => {
                const result = await notion.pages.properties.retrieve({
                  ...params,
                  page_id: page.id,
                  property_id: field.id,
                });
                if (result.object !== "list")
                  throw Error("expected paginated property");
                return result;
              },
              {},
            );
            switch (field.type) {
              case "relation":
                field.relation = values.map((item) => {
                  if (item.type !== "relation")
                    throw Error("expected relation item");
                  return item.relation;
                });
                Object.assign(field, { has_more: false });
                break;
              case "rich_text":
                field.rich_text = values.map((item) => {
                  if (item.type !== "rich_text")
                    throw Error("expected rich text item");
                  return item.rich_text;
                });
                break;
              case "title":
                field.title = values.map((item) => {
                  if (item.type !== "title") throw Error("expected title item");
                  return item.title;
                });
                break;
            }
          }
        }
      }
      libraries[library] = {
        id: dataSource.id,
        properties: dataSource.properties,
        pages,
      };
    } catch (error) {
      const code =
        error && typeof error === "object" && "code" in error
          ? error.code
          : "invalid response";
      throw Error(`${library}: Notion read failed (${code})`, { cause: error });
    }
  }
  return { schemaVersion, libraries };
}
