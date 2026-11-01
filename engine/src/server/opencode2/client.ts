import { OpenCode, type OpenCodeClient } from "@opencode/client";
import { Service, type Endpoint } from "@opencode/client/service";

interface DiscoveryOptions {
  version?: (version: string) => boolean;
}

interface ClientOptions {
  baseUrl: string;
  headers?: RequestInit["headers"];
}

export interface ConnectOpenCode2Options<T> {
  discover: (options?: DiscoveryOptions) => Promise<Endpoint | undefined>;
  headers: (endpoint: Endpoint) => RequestInit["headers"];
  make: (options: ClientOptions) => T;
}

/** Discover only an existing V2 service. Never starts, stops or replaces a service process. */
export async function connectOpenCode2<T = OpenCodeClient>(options?: ConnectOpenCode2Options<T>): Promise<T | undefined> {
  const discover = options?.discover ?? Service.discover;
  const make = options?.make ?? ((clientOptions: ClientOptions) => OpenCode.make(clientOptions) as T);
  const headers = options?.headers ?? Service.headers;
  const endpoint = await discover({ version: version => version.startsWith("2.") });
  if (!endpoint) return undefined;
  return make({ baseUrl: endpoint.url, headers: headers(endpoint) });
}
