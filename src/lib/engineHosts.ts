// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import type { EngineServer, NetworkHost, OllamaModel } from '../types.ts';

const ENGINE_HOST_PREFIX = 'engine-';

export const ENGINE_PORTS_STORAGE_KEY = 'rigmatch.enginePorts';

/** Ports typed on My PC ("18097, 9000"), in the order typed, without repeats or junk. */
export function parseEnginePorts(text: string): number[] {
  const ports: number[] = [];
  for (const word of text.split(/[\s,;]+/)) {
    const port = /^\d+$/.test(word) ? Number(word) : 0;
    if (port >= 1 && port <= 65535 && !ports.includes(port)) ports.push(port);
  }
  return ports;
}

/**
 * An attached engine's row in My PC's host table. `discovery` stays
 * 'lm-studio': the app treats it as the OpenAI-style route, and the engine's
 * own name is what the person reads.
 */
export function engineHostFor(server: EngineServer, hostname: string, isDemo: boolean): NetworkHost {
  return {
    id: `${ENGINE_HOST_PREFIX}${server.baseUrl}`,
    hostname: `${hostname} (${server.engine.label})`,
    ip: '127.0.0.1',
    provider: server.engine.label,
    discovery: 'lm-studio',
    models: server.models.length,
    status: 'Ready',
    pingMs: server.pingMs,
    baseUrl: server.baseUrl,
    isLocal: true,
    isDemo,
  };
}

/** The host list with exactly the engines running now: stopped ones leave, new ones join at the end. */
export function mergeEngineHosts(hosts: NetworkHost[], servers: EngineServer[], hostname: string, isDemo: boolean): NetworkHost[] {
  return [
    ...hosts.filter((host) => !host.id.startsWith(ENGINE_HOST_PREFIX)),
    ...servers.filter((server) => server.ready).map((server) => engineHostFor(server, hostname, isDemo)),
  ];
}

export function engineModelsOf(servers: EngineServer[]): OllamaModel[] {
  return servers.flatMap((server) => server.models.map((model) => ({
    ...model,
    provider: 'lm-studio' as const,
    providerLabel: model.providerLabel ?? server.engine.label,
    baseUrl: model.baseUrl ?? server.baseUrl,
  })));
}
