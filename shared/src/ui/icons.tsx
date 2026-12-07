import React from "react";

export type IconName =
  | "shield"
  | "globe"
  | "activity"
  | "grid"
  | "calendar"
  | "chart"
  | "lock"
  | "unlock"
  | "check"
  | "x"
  | "plus"
  | "search"
  | "refresh"
  | "arrow-left"
  | "arrow-right"
  | "external"
  | "user"
  | "users"
  | "clock"
  | "alert"
  | "settings"
  | "download"
  | "upload"
  | "chevron-right"
  | "chevron-left"
  | "home"
  | "book"
  | "help"
  | "logout"
  | "trash"
  | "edit"
  | "more"
  | "wifi"
  | "volume"
  | "battery"
  | "stop"
  | "maximise"
  | "minimise"
  | "close"
  | "info"
  | "send"
  | "star"
  | "eye";

const paths: Record<IconName, React.ReactNode> = {
  shield: (
    <>
      <path d="M12 3.2 19.2 6v5.6c0 4.9-3.1 8.4-7.2 10.2-4.1-1.8-7.2-5.3-7.2-10.2V6L12 3.2Z" />
      <path d="m8.8 12.1 2.2 2.2 4.3-4.6" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M3.6 12h16.8M12 3.4c2.3 2.3 3.6 5.3 3.6 8.6s-1.3 6.3-3.6 8.6c-2.3-2.3-3.6-5.3-3.6-8.6S9.7 5.7 12 3.4Z" />
    </>
  ),
  activity: <path d="M3 12h4l2.4-6 4.2 12 2.4-6H21" />,
  grid: (
    <>
      <rect x="3.4" y="3.4" width="7" height="7" rx="1.6" />
      <rect x="13.6" y="3.4" width="7" height="7" rx="1.6" />
      <rect x="3.4" y="13.6" width="7" height="7" rx="1.6" />
      <rect x="13.6" y="13.6" width="7" height="7" rx="1.6" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.4" />
      <path d="M7.5 3v4M16.5 3v4M3.5 9.6h17" />
    </>
  ),
  chart: <path d="M4 20V10M10.7 20V4M17.3 20v-7M4 20h17" />,
  lock: (
    <>
      <rect x="4.5" y="10" width="15" height="10.5" rx="2.4" />
      <path d="M8 10V7.6a4 4 0 0 1 8 0V10M12 14.2v2.6" />
    </>
  ),
  unlock: (
    <>
      <rect x="4.5" y="10" width="15" height="10.5" rx="2.4" />
      <path d="M8 10V7.6a4 4 0 0 1 7.7-1.5M12 14.2v2.6" />
    </>
  ),
  check: <path d="m4.5 12.5 4.6 4.6L19.5 6.7" />,
  x: <path d="M5.5 5.5l13 13M18.5 5.5l-13 13" />,
  plus: <path d="M12 4.5v15M4.5 12h15" />,
  search: (
    <>
      <circle cx="10.8" cy="10.8" r="6.4" />
      <path d="m16 16 4.2 4.2" />
    </>
  ),
  refresh: <path d="M20 5.5v5h-5M4 18.5v-5h5M5.6 9a7.5 7.5 0 0 1 12.6-2.2L20 10.5M4 13.5l1.8 3.7A7.5 7.5 0 0 0 18.4 15" />,
  "arrow-left": <path d="M20 12H4M10 6l-6 6 6 6" />,
  "arrow-right": <path d="M4 12h16M14 6l6 6-6 6" />,
  external: <path d="M14 4h6v6M20 4l-8.5 8.5M18 14v5.5a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19.5V8A1.5 1.5 0 0 1 5 6.5h5.5" />,
  user: (
    <>
      <circle cx="12" cy="8.2" r="3.7" />
      <path d="M4.8 20c.6-3.6 3.6-5.6 7.2-5.6s6.6 2 7.2 5.6" />
    </>
  ),
  users: (
    <>
      <circle cx="9.2" cy="8.4" r="3.5" />
      <path d="M2.8 19.5c.5-3.3 3.2-5.2 6.4-5.2s5.9 1.9 6.4 5.2" />
      <path d="M15.8 5.3a3.3 3.3 0 0 1 0 6.3M16.4 14.5c2.6.2 4.5 1.9 4.9 4.6" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M12 7v5.3l3.4 2" />
    </>
  ),
  alert: (
    <>
      <path d="M12 3.7 21 19.5H3L12 3.7Z" />
      <path d="M12 9.3v4.2M12 17.1h.01" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 14.5a7.9 7.9 0 0 0 0-5l1.7-1.3-2-3.4-2 .8a7.9 7.9 0 0 0-4.3-2.5L12.5 1h-4l-.3 2.1a7.9 7.9 0 0 0-4.3 2.5l-2-.8-2 3.4 1.7 1.3a7.9 7.9 0 0 0 0 5l-1.7 1.3 2 3.4 2-.8a7.9 7.9 0 0 0 4.3 2.5l.3 2.1h4l.3-2.1a7.9 7.9 0 0 0 4.3-2.5l2 .8 2-3.4-1.7-1.3Z" />
    </>
  ),
  download: <path d="M12 3.5v12M7 11l5 5 5-5M4.5 20.5h15" />,
  upload: <path d="M12 16.5v-12M7 9l5-5 5 5M4.5 20.5h15" />,
  "chevron-right": <path d="m9 5 7 7-7 7" />,
  "chevron-left": <path d="m15 5-7 7 7 7" />,
  home: <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1v-9.5Z" />,
  book: <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5v-13ZM20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5v-13Z" />,
  help: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M9.4 9.3a2.7 2.7 0 1 1 4 2.5c-.9.5-1.4 1-1.4 2M12 17.2h.01" />
    </>
  ),
  logout: <path d="M9 4.5H5A1.5 1.5 0 0 0 3.5 6v12A1.5 1.5 0 0 0 5 19.5h4M14 8l4 4-4 4M8 12h10" />,
  trash: <path d="M4.5 6.5h15M9 6.5V4.2h6v2.3M6.4 6.5l.9 13.3h9.4l.9-13.3M10 10v6.5M14 10v6.5" />,
  edit: <path d="M4 20h4.2L19 9.2a2.2 2.2 0 0 0-3.1-3.1L5 17V20ZM13.8 7.2l3 3" />,
  more: (
    <>
      <circle cx="5.2" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="18.8" cy="12" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  wifi: (
    <>
      <path d="M2.8 9a14 14 0 0 1 18.4 0M6 12.4a9.3 9.3 0 0 1 12 0M9.2 15.8a4.6 4.6 0 0 1 5.6 0" />
      <circle cx="12" cy="19.2" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  volume: <path d="M4 9.5h3.4L12 5.5v13l-4.6-4H4v-5ZM16 9.2a4 4 0 0 1 0 5.6M18.7 6.7a7.6 7.6 0 0 1 0 10.6" />,
  battery: (
    <>
      <rect x="3" y="7.5" width="16" height="9" rx="2" />
      <path d="M21 10.2v3.6M5.5 10v4" />
    </>
  ),
  stop: <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />,
  maximise: <path d="M8 3.5H3.5V8M16 3.5h4.5V8M8 20.5H3.5V16M16 20.5h4.5V16" />,
  minimise: <path d="M5 12h14" />,
  close: <path d="M5.5 5.5l13 13M18.5 5.5l-13 13" />,
  info: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M12 10.8v5.4M12 7.8h.01" />
    </>
  ),
  send: <path d="M4 11.5 20.5 4l-7.2 16.5-2.1-6.7L4 11.5ZM11.2 13.8 20.5 4" />,
  star: <path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1.1 5.8-5.3-2.9-5.3 2.9 1.1-5.8L3.5 9.7l5.9-.8L12 3.5Z" />,
  eye: (
    <>
      <path d="M2.5 12s3.4-6.2 9.5-6.2S21.5 12 21.5 12s-3.4 6.2-9.5 6.2S2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
};

export interface IconProps extends React.SVGProps<SVGSVGElement> {
  name: IconName;
  size?: number;
}

export function Icon({ name, size = 20, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {paths[name]}
    </svg>
  );
}
