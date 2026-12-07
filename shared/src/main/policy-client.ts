/**
 * Node-side client for the SafeguardOS policy service.
 *
 * The service is reachable only over root-owned Unix domain sockets with
 * SO_PEERCRED checks; there is intentionally no TCP listener. This client is
 * used exclusively from Electron main processes and test tooling.
 */
import net from "node:net";
import type { LoginResult, MethodName, MethodParams, MethodResult, WireResponse } from "../types";

export type SocketKind = "policy" | "admin" | "setup" | "internal";

export interface PolicyClientOptions {
  socketDir?: string;
  socket?: SocketKind;
  timeoutMs?: number;
}

export class PolicyError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "PolicyError";
    this.code = code;
  }
}

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

export function socketDirFromEnv(): string {
  return process.env.SAFEGUARD_SOCKET_DIR?.trim() || "/run/safeguard";
}

export class PolicyClient {
  private readonly socketPath: string;
  private readonly timeoutMs: number;
  private token: string | null = null;
  private sequence = 0;

  constructor(options: PolicyClientOptions = {}) {
    const dir = options.socketDir ?? socketDirFromEnv();
    const kind = options.socket ?? "policy";
    this.socketPath = `${dir}/${kind}.sock`;
    this.timeoutMs = options.timeoutMs ?? 8000;
  }

  get authenticated(): boolean {
    return this.token !== null;
  }

  setToken(token: string | null): void {
    this.token = token;
  }

  async request<M extends MethodName>(method: M, params?: MethodParams<M>): Promise<MethodResult<M>> {
    const id = `${process.pid}-${++this.sequence}-${Date.now().toString(36)}`;
    const payload = JSON.stringify({
      id,
      method,
      params: params ?? {},
      ...(this.token ? { token: this.token } : {}),
    });

    if (Buffer.byteLength(payload, "utf8") > 1024 * 1024) {
      throw new PolicyError("too_large", "Request exceeds the 1 MiB limit");
    }

    const response = await new Promise<WireResponse>((resolve, reject) => {
      const socket = net.createConnection(this.socketPath);
      let buffer = "";
      let settled = false;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        fn();
      };

      const timer = setTimeout(() => {
        finish(() => reject(new PolicyError("timeout", "The policy service did not respond")));
      }, this.timeoutMs);

      socket.setEncoding("utf8");
      socket.on("connect", () => {
        socket.write(`${payload}\n`);
      });
      socket.on("data", (chunk: string) => {
        buffer += chunk;
        if (buffer.length > MAX_RESPONSE_BYTES) {
          clearTimeout(timer);
          finish(() => reject(new PolicyError("too_large", "Response exceeds the 4 MiB limit")));
          return;
        }
        const newline = buffer.indexOf("\n");
        if (newline < 0) return;
        clearTimeout(timer);
        const line = buffer.slice(0, newline);
        finish(() => {
          try {
            resolve(JSON.parse(line) as WireResponse);
          } catch {
            reject(new PolicyError("protocol", "Malformed response from the policy service"));
          }
        });
      });
      socket.on("error", (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        finish(() =>
          reject(
            new PolicyError(
              "unavailable",
              error.code === "ENOENT"
                ? "The SafeguardOS policy service is not running"
                : `Cannot reach the policy service: ${error.message}`,
            ),
          ),
        );
      });
      socket.on("close", () => {
        if (!settled) {
          clearTimeout(timer);
          finish(() => reject(new PolicyError("unavailable", "The policy service closed the connection")));
        }
      });
    });

    if (!response.ok) {
      throw new PolicyError(response.error?.code ?? "unknown", response.error?.message ?? "Policy request failed");
    }
    return response.result as MethodResult<M>;
  }

  async login(username: string, password: string): Promise<LoginResult> {
    const result = await this.request("auth.login", { username, password });
    this.token = result.token;
    return result;
  }

  async logout(): Promise<void> {
    try {
      await this.request("auth.logout", {});
    } finally {
      this.token = null;
    }
  }
}
