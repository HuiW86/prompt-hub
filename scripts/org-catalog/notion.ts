import {
  Client,
  collectPaginatedAPI,
  isFullPage,
  LogLevel,
} from "@notionhq/client";
import {
  catalogFields,
  catalogLibraries,
  localIdField,
  schemaVersion,
} from "../../src/org/catalog-contract.ts";

export async function readNotionSnapshot(env: NodeJS.ProcessEnv) {
  const sourceIds = {
    roles: env.NOTION_ROLES_DATA_SOURCE_ID,
    prompts: env.NOTION_PROMPTS_DATA_SOURCE_ID,
  };
  if (!env.NOTION_TOKEN || !sourceIds.roles || !sourceIds.prompts)
    throw Error(
      "Set NOTION_TOKEN, NOTION_ROLES_DATA_SOURCE_ID and NOTION_PROMPTS_DATA_SOURCE_ID",
    );
  const notion = new Client({
    auth: env.NOTION_TOKEN,
    logLevel: LogLevel.ERROR,
    logger: () => {},
  });
  const libraries: Record<string, unknown> = {};
  for (const library of catalogLibraries) {
    try {
      const dataSource = await notion.dataSources.retrieve({
        data_source_id: sourceIds[library]!,
      });
      if (!("properties" in dataSource))
        throw Error("data source schema unavailable");
      const pages = await collectPaginatedAPI(notion.dataSources.query, {
        data_source_id: dataSource.id,
      });
      const names = Object.keys(catalogFields[library]);
      if (library === "prompts" && dataSource.properties[localIdField])
        names.push(localIdField);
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
