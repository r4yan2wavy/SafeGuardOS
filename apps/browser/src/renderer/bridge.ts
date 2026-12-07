import type { BrowserBridge } from "../common/types";

/**
 * The preload exposes additional browser methods alongside the shared
 * `window.safeguard` contract. The cast is local to the trusted renderer;
 * page content never has this preload.
 */
export const bridge: BrowserBridge = window.safeguard as unknown as BrowserBridge;
