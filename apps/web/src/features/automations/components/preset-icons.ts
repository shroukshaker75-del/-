import {
  Inbox,
  Megaphone,
  Repeat2,
  Scissors,
  Search,
  TrendingUp,
  UserPlus,
  Workflow,
  type LucideIcon,
} from "lucide-react";

export const PRESET_ICONS: Record<string, LucideIcon> = {
  "grow-social": TrendingUp,
  "promote-offer": Megaphone,
  "hands-free-video": Repeat2,
  "repurpose-library": Scissors,
  "nurture-leads": UserPlus,
  "triage-inbox": Inbox,
  "research-market": Search,
};

export const PRESET_FALLBACK_ICON: LucideIcon = Workflow;
