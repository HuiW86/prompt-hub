import {
  DoorOpen,
  Layers,
  Link2,
  MessageSquareText,
  Package,
  ShieldCheck,
  Users,
  Workflow,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { Entry, Kind } from "./catalog";

export const kindIcons: Record<Kind, LucideIcon> = {
  roles: Users,
  stages: Layers,
  prompts: MessageSquareText,
  skills: Wrench,
  resources: Link2,
  standards: ShieldCheck,
  gates: DoorOpen,
  deliverables: Package,
  flows: Workflow,
};

/** Kinds whose primary action opens the library instead of copying the body. */
const openKinds: Kind[] = ["roles", "stages", "gates", "flows", "deliverables"];
export const copiesBody = (entry: Entry) =>
  !!entry.body && !openKinds.includes(entry.kind);

/** Role titles for an entry, in catalog order, for meta chips. */
export function roleTitles(entry: Entry, roles: Map<string, string>) {
  return entry.roleIds
    .map((id) => roles.get(id))
    .filter((title): title is string => !!title);
}
