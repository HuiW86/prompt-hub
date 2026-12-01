import type { Skill, PanoramaAssetKind } from "./types";

export interface RoleHubLink {
  kind: "prompt" | "skill" | "resource" | "capability";
  targetId: string;
  name: string;
  localKind?: PanoramaAssetKind | null;
  localId?: string | null;
}
export interface RoleHubRole {
  id: string;
  name: string;
  description: string;
  links: RoleHubLink[];
}
export interface RoleHubResource {
  id: string;
  name: string;
  kind: "link" | "command" | "credential" | "text";
  value: string;
  description: string;
  groupName: string;
  permissionBoundary: string;
  localWebsiteId?: string | null;
  usageCount: number;
}
export interface RoleHubCapability {
  id: string;
  name: string;
  description: string;
}
export interface OrgCommonGroup {
  id: string;
  name: string;
  items: (Pick<RoleHubLink, "localKind" | "localId"> & {
    id: string;
    name: string;
    content: string;
  })[];
}
export interface RoleHubCatalog {
  imported: boolean;
  importedAt: string | null;
  roles: RoleHubRole[];
  resources: RoleHubResource[];
  capabilities: RoleHubCapability[];
  orgCommons: OrgCommonGroup[];
  skills: Skill[];
}
