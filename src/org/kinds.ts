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
import { labels, type Entry, type Kind } from "./catalog";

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

/** One quiet line of context: kind, roles, phase, usage. */
export function metaLine(
  entry: Entry,
  roles: Map<string, string>,
  count?: number,
  withKind = false,
) {
  return [
    withKind && labels[entry.kind],
    ...entry.roleIds.map((id) => roles.get(id)),
    entry.phase,
    count && `已使用 ${count} 次`,
  ]
    .filter(Boolean)
    .join(" · ");
}
