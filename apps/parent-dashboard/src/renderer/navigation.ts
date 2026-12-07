import type { IconName } from "@shared/ui";

export type PageId =
  | "overview"
  | "websites"
  | "activity"
  | "applications"
  | "schedule"
  | "reports"
  | "requests"
  | "security";

export interface PageMeta {
  id: PageId;
  navLabel: string;
  topbarTitle: string;
  title: string;
  description: string;
  icon: IconName;
}

export const PAGES: PageMeta[] = [
  {
    id: "overview",
    navLabel: "Overview",
    topbarTitle: "Overview",
    title: "Computer overview",
    description: "A clear summary of protection, access and activity on this computer.",
    icon: "home",
  },
  {
    id: "websites",
    navLabel: "Websites",
    topbarTitle: "Websites",
    title: "Approved websites",
    description: "Every destination is checked separately. Only websites on this list — and their approved subdomains — can open.",
    icon: "globe",
  },
  {
    id: "activity",
    navLabel: "Activity",
    topbarTitle: "Activity",
    title: "Website activity",
    description: "A transparent, local record of allowed and blocked hostnames. Page contents are never recorded.",
    icon: "activity",
  },
  {
    id: "applications",
    navLabel: "Applications",
    topbarTitle: "Applications",
    title: "Approved applications",
    description: "Choose which installed applications the child profile can launch. The policy service enforces this at launch.",
    icon: "grid",
  },
  {
    id: "schedule",
    navLabel: "Schedule",
    topbarTitle: "Schedule",
    title: "Time and schedules",
    description: "Allowed usage windows and daily limits, enforced by the operating system even outside the browser.",
    icon: "calendar",
  },
  {
    id: "reports",
    navLabel: "Reports",
    topbarTitle: "Reports",
    title: "Usage reports",
    description: "Local summaries of computer use, approved access and blocked attempts. Nothing is sent to a cloud service.",
    icon: "chart",
  },
  {
    id: "requests",
    navLabel: "Requests",
    topbarTitle: "Requests",
    title: "Access requests",
    description: "Websites your child asked to visit. Requests never grant access automatically.",
    icon: "send",
  },
  {
    id: "security",
    navLabel: "Security",
    topbarTitle: "Security",
    title: "Security and recovery",
    description: "Lock the computer, change your password, protect policy backups and review security events.",
    icon: "lock",
  },
];

export const PAGE_BY_ID = new Map<PageId, PageMeta>(PAGES.map((page) => [page.id, page]));
