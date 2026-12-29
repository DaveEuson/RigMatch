// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { isDesktopRuntime } from '../api';
import type { NetworkHost, OllamaInstallProgress, OllamaStatus, SystemProfile } from '../types';
import { MachineAvatar } from './Avatars';
import { OllamaPrep } from './OllamaPrep';
import { RigDetailsPanel } from './RigDetailsPanel';
import { SetupDoctor } from './SetupDoctor';
import { ThirdPartyModelNotice } from './ThirdPartyModelNotice';
import { UpgradeRig } from './UpgradeRig';
import { formatLocale } from '../lib/formatLocale';

export function LanBrowser({
  active,
  system,
  ollama,
  lmStudio,
  hosts,
  selectedHostId,
  isScanning,
  onScan,
  enginePorts,
  onEnginePorts,
  onSelect,
  onInstallOllama,
  ollamaInstallProgress,
  onStartOllamaInstall,
  onCancelOllamaInstall,
  onLaunchOllamaInstaller,
  onScanRig,
  onOpenSetupGuide,
  comfy,
  onOpenComfySettings,
  focusComfy = false,
  onComfyFocused,
}: {
  active: boolean;
  system: SystemProfile;
  ollama: OllamaStatus;
  lmStudio: OllamaStatus;
  hosts: NetworkHost[];
  selectedHostId: string;
  isScanning: boolean;
  onScan: () => void;
  /** Ports besides 8080 to look on for a running engine, as typed. */
  enginePorts: string;
  onEnginePorts: (text: string) => void;
  onSelect: (id: string) => void;
  onInstallOllama: () => void;
  ollamaInstallProgress: OllamaInstallProgress;
  onStartOllamaInstall: () => void;
  onCancelOllamaInstall: () => void;
  onLaunchOllamaInstaller: (path: string) => void;
  onScanRig: () => void;
  onOpenSetupGuide: () => void;
  comfy: ComponentProps<typeof SetupDoctor>['comfy'];
  onOpenComfySettings: () => void;
  /** The top bar's services pill was clicked: bring the ComfyUI row into view. */
  focusComfy?: boolean;
  /** Called once it is in view, so a later visit opens at the top. */
  onComfyFocused?: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  // Only the one box that scrolls moves: scrollIntoView also scrolls every
  // ancestor and pushed the top bar off the window. That box is this panel in
  // a tall window and the document in a short one (shell.css). Nearest edge
  // only, so the Ollama setup above stays on screen when it fits.
  useEffect(() => {
    const row = panelRef.current?.querySelector<HTMLElement>('[data-doctor-row="ComfyUI"]');
    if (!focusComfy || !row) return;
    let scroller = document.scrollingElement as HTMLElement | null;
    for (let node = row.parentElement; node; node = node.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) { scroller = node; break; }
    }
    if (scroller) {
      const view = scroller === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
      const box = row.getBoundingClientRect();
      const margin = 16;
      if (box.bottom > view.bottom) scroller.scrollBy({ top: box.bottom - view.bottom + margin });
      else if (box.top < view.top) scroller.scrollBy({ top: box.top - view.top - margin });
    }
    onComfyFocused?.();
  }, [focusComfy, onComfyFocused]);
  const hostMeta = ollama.ready || lmStudio.ready ? 'Local AI ready' : 'Local AI offline';
  // Check Local has to show that it ran: on a fast machine with nothing
  // changed, a rescan returned a screen identical to the one before. The
  // receipt is stamped when the scan finishes (a clock read in render would be
  // impure and go stale), with seconds so two presses differ, and it says what
  // the check found. It moved here with the button when the stats deck went.
  const localModelCount = ollama.models.length + lmStudio.models.length;
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const [foundAtCheck, setFoundAtCheck] = useState<number | null>(null);
  const wasScanning = useRef(false);
  useEffect(() => {
    if (wasScanning.current && !isScanning) {
      setLastChecked(new Date().toLocaleTimeString(formatLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      setFoundAtCheck(localModelCount);
    }
    wasScanning.current = isScanning;
  }, [isScanning, localModelCount]);
  const receipt = lastChecked && !isScanning
    ? `Checked ${lastChecked} — ${foundAtCheck === 0 ? 'no local models found' : `${foundAtCheck} model${foundAtCheck === 1 ? '' : 's'} found`}`
    : null;
  const localFallbackHost: NetworkHost = {
    id: 'localhost-preview',
    hostname: `${system.hostname} (This Machine)`,
    ip: system.networks[0]?.address ?? '127.0.0.1',
    provider: 'Ollama',
    version: ollama.version ?? undefined,
    models: ollama.models.length,
    status: ollama.ready ? 'Ready' : 'Offline',
    pingMs: ollama.pingMs,
    baseUrl: ollama.baseUrl,
    isLocal: true,
    isDemo: !isDesktopRuntime,
  };
  const selectedHost = hosts.find((host) => host.id === selectedHostId) ?? hosts[0] ?? localFallbackHost;
  const singleHost = hosts.length <= 1;
  const panelClassName = [
    'panel',
    'lan-panel',
    active ? 'panel-focused' : '',
    singleHost ? 'single-host' : '',
  ].filter(Boolean).join(' ');

  return (
    <section className={panelClassName} ref={panelRef}>
      <header className="page-head">
        <div>
          <h2>My PC</h2>
          <p>{receipt ? `${hostMeta} · ${receipt}` : hostMeta}</p>
        </div>
        <div className="page-head-actions">
          <div className="engine-ports">
            <label htmlFor="engine-ports">Other engine ports</label>
            <input
              id="engine-ports"
              type="text"
              inputMode="numeric"
              placeholder="e.g. 18097"
              title="RigMatch looks on port 8080 for a running Basalt, Strata or llama.cpp server. Add other ports here, then press Check again."
              value={enginePorts}
              onChange={(event) => onEnginePorts(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') onScan(); }}
            />
          </div>
          <button type="button" className="btn btn-line" onClick={onScan} disabled={isScanning}>
            {isScanning ? 'Checking…' : 'Check again'}
          </button>
        </div>
      </header>
      <OllamaPrep
        system={system}
        ollama={ollama}
        onInstallOllama={onInstallOllama}
        ollamaInstallProgress={ollamaInstallProgress}
        onStartOllamaInstall={onStartOllamaInstall}
        onCancelOllamaInstall={onCancelOllamaInstall}
        onLaunchOllamaInstaller={onLaunchOllamaInstaller}
        onScanRig={onScanRig}
        onOpenSetupGuide={onOpenSetupGuide}
      />
      <SetupDoctor
        ollama={ollama}
        lmStudio={lmStudio}
        hosts={hosts}
        system={system}
        comfy={comfy}
        onCheckComputer={onScanRig}
        onOpenSetupGuide={onOpenSetupGuide}
        onOpenComfySettings={onOpenComfySettings}
      />
      {/* Every row is this computer: one for Ollama, one for LM Studio when its
          server is running. The heading used to promise other computers. */}
      <h3 className="mypc-heading">This computer</h3>
      <div className="table-wrap mypc-hosts">
        <table>
          <thead>
            <tr>
              <th>Computer</th>
              <th>Address</th>
              <th>Provider</th>
              <th>Models</th>
              <th>Status</th>
              <th>Ping</th>
            </tr>
          </thead>
          <tbody>
            {hosts.map((host) => (
              <tr
                key={host.id}
                className={`${host.id === selectedHostId ? 'selected' : ''}${host.isDemo ? ' sample-row' : ''}${host.discovery === 'computer' ? ' computer-row' : ''}`}
                onClick={() => onSelect(host.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onSelect(host.id);
                  }
                }}
                tabIndex={0}
              >
                <td>
                  <div className="host-name-cell">
                    <MachineAvatar host={host} size="tiny" />
                    <span>{host.hostname}</span>
                    {host.isDemo && <em>Sample</em>}
                  </div>
                </td>
                <td>{host.ip}</td>
                <td>{host.isDemo ? 'Preview' : host.provider}</td>
                <td>{host.discovery === 'computer' ? '--' : host.models}</td>
                <td className={host.isDemo || host.discovery === 'computer' ? 'status-gold' : host.status === 'Offline' ? 'status-bad' : 'status-good'}>
                  {host.isDemo ? 'Sample' : host.status}
                </td>
                <td>{host.isDemo ? 'demo' : `${host.pingMs ?? '?'} ms`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <RigDetailsPanel
        host={selectedHost}
        system={system}
        ollama={ollama}
      />
      <div className="utility-stat">
        <span>Provider support</span>
        <strong>Ollama downloads; LM Studio tests</strong>
        {/* A server that wants a token answers, so it is running but RigMatch
            cannot use it; that is the one LM Studio error worth showing. Not
            running is the normal state for most people and says nothing. */}
        <em>{!lmStudio.ready && lmStudio.error && /API token/.test(lmStudio.error)
          ? lmStudio.error
          : "RigMatch detects LM Studio's local server for testing and chat. Catalog downloads still go through Ollama."}</em>
      </div>
      <ThirdPartyModelNotice compact />
      <UpgradeRig system={system} />
    </section>
  );
}
