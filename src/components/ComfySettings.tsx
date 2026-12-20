// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { useCallback, useState } from "react";
import { AlertTriangle, Check, FolderOpen, RefreshCw, Search, X } from "lucide-react";
import { writeHuggingFaceToken } from "../lib/huggingFaceToken";
import { useHuggingFaceToken } from "../hooks/useHuggingFaceToken";
import {
  COMFY_DEFAULT_BASE_URL,
  normalizeComfyUrl,
  readComfySettings,
  writeComfySettings,
} from "../lib/comfySettings";
import { getComfyStatus, locateComfyFolder, pickAndVerifyComfyFolder } from "../lib/comfyTransport";
import { ComfyStartButton } from "./ComfyStartButton";

/**
 * What to say when the search comes back empty.
 *
 * Worded for this panel, which has a folder picker sitting next to the button.
 * The Simple Mode notice runs the same search and says something different,
 * because it has no picker to fall back to.
 */
const COMFY_LOCATE_FAILURE: Record<'not-running' | 'cannot-tell' | 'no-bridge', string> = {
  'not-running': 'Start ComfyUI first — RigMatch finds it by looking at what is running.',
  'cannot-tell': 'Could not work out where ComfyUI is from the running program. Pick the folder instead.',
  'no-bridge': 'This build cannot look for ComfyUI. Pick the folder instead.',
};

/**
 * Where ComfyUI is, and whether RigMatch may disturb it.
 *
 * The address is editable rather than the default being moved. RigMatch
 * connects to a ComfyUI the user started, and looks for it by itself on 8188
 * (portable and manual installs) and 8000 (ComfyUI Desktop). What a copy on
 * any other port needs is somewhere to point RigMatch at, which is this field.
 */
export function ComfySettings() {
  const initial = readComfySettings();
  const [url, setUrl] = useState(initial.baseUrl);
  const [dedicated, setDedicated] = useState(initial.dedicated);
  const [autoStart, setAutoStart] = useState(initial.autoStart);
  const [probe, setProbe] = useState<{ phase: 'idle' | 'checking' | 'ok' | 'bad'; message: string }>({
    phase: 'idle', message: '',
  });
  const [folder, setFolder] = useState(initial.folder);
  const [folderNote, setFolderNote] = useState<{ tone: 'ok' | 'bad' | 'warn'; message: string } | null>(null);
  // Read from the encrypted store after the first render, so the field
  // follows the saved token until someone types in it.
  const savedToken = useHuggingFaceToken();
  const [typedToken, setToken] = useState<string | null>(null);
  const token = typedToken ?? savedToken;


  const chooseFolder = useCallback(async () => {
    const result = await pickAndVerifyComfyFolder();
    if (result.canceled) return;
    if (!result.ok || !result.root) {
      // Not saved. A folder that failed verification is worse than none: it
      // would silently take a multi-gigabyte download somewhere unused.
      setFolderNote({ tone: 'bad', message: result.reason ?? 'That folder could not be verified.' });
      return;
    }
    setFolder(result.root);
    writeComfySettings({ folder: result.root });
    setFolderNote(result.warning
      ? { tone: 'warn', message: result.warning }
      : { tone: 'ok', message: 'Verified against the ComfyUI that is running. Downloads will land here.' });
  }, []);

  /**
   * Find ComfyUI rather than asking where it is.
   *
   * Its API never reports its own location, but it is a running process and a
   * process has a path — so whatever is serving the port can be traced back to
   * its folder. The result is still put through the same verification a
   * hand-picked folder gets, because two ComfyUI installs on one machine is
   * normal and a wrong guess writes gigabytes into the unused one.
   */
  const findFolder = useCallback(async () => {
    setFolderNote({ tone: 'ok', message: 'Looking for ComfyUI…' });
    const outcome = await locateComfyFolder(normalizeComfyUrl(url) ?? undefined);
    if (!outcome.found) {
      setFolderNote({ tone: 'bad', message: COMFY_LOCATE_FAILURE[outcome.reason] });
      return;
    }
    setFolder(outcome.folder);
    setFolderNote({
      tone: 'ok',
      message: 'Found it, and checked it against the ComfyUI that is running. '
        + `Downloads will land in ${outcome.folder}.`,
    });
  }, [url]);

  const normalized = normalizeComfyUrl(url);
  const urlValid = normalized !== null;

  const save = useCallback((next: { baseUrl?: string; dedicated?: boolean; autoStart?: boolean }) => {
    writeComfySettings(next);
    if (next.dedicated !== undefined) setDedicated(next.dedicated);
    if (next.autoStart !== undefined) setAutoStart(next.autoStart);
  }, []);

  const testConnection = useCallback(async () => {
    if (!normalized) return;
    setProbe({ phase: 'checking', message: '' });
    if (normalized !== initial.baseUrl) writeComfySettings({ baseUrl: normalized });
    const status = await getComfyStatus(normalized);
    if (!status.reachable) {
      setProbe({ phase: 'bad', message: 'Nothing answered there. Is ComfyUI running?' });
      return;
    }
    const models = status.checkpoints?.length ?? 0;
    const encoders = status.textEncoders?.length ?? 0;
    setProbe({
      phase: 'ok',
      message: `Connected — ${models} checkpoint${models === 1 ? '' : 's'}, ${encoders} text encoder${encoders === 1 ? '' : 's'}.`,
    });
  }, [normalized, initial.baseUrl]);

  const saveToken = useCallback(() => {
    void writeHuggingFaceToken(token);
    setToken(null);
  }, [token]);

  const removeToken = useCallback(() => {
    void writeHuggingFaceToken('');
    setToken(null);
  }, []);

  // Hugging Face tokens are hf_ and about 34 more characters. Another shape is
  // worth a warning, not a refusal: the format is theirs to change.
  const tokenLooksWrong = token.trim() !== '' && !/^hf_[A-Za-z0-9]{30,}$/.test(token.trim());

  return (
    <>
      <div className="utility-stat">
        <span>ComfyUI address</span>
        <strong>Image and video generation run here, not on Ollama</strong>
        <em>
          ComfyUI is a separate free program RigMatch does not install or bundle. RigMatch looks for it
          on 8188 (the portable and manual installs) and 8000 (ComfyUI Desktop) by itself, so change
          this only if yours runs somewhere else.
        </em>
      </div>

      <label className="settings-field">
        <span>Address</span>
        <input
          type="text"
          value={url}
          spellCheck={false}
          onChange={(event) => setUrl(event.target.value)}
          // Saved only when changed: saving the address RigMatch found would pin it
          // there, and it could no longer look on 8188 and 8000 by itself.
          onBlur={() => { if (normalized && normalized !== initial.baseUrl) save({ baseUrl: normalized }); }}
          placeholder={COMFY_DEFAULT_BASE_URL}
          aria-label="ComfyUI address"
          aria-invalid={!urlValid}
        />
      </label>
      {!urlValid && url.trim() !== '' && (
        <div className="advanced-lab-warning">
          <AlertTriangle aria-hidden="true" />
          <span>
            That has to be a local address — localhost, 127.0.0.1, or just a port number. ComfyUI has
            no password, so RigMatch will not point a benchmark at another machine.
          </span>
        </div>
      )}

      <div className="advanced-lab-actions">
        <button type="button" className="mini-button outline" onClick={() => void testConnection()} disabled={!urlValid || probe.phase === 'checking'}>
          <RefreshCw className={probe.phase === 'checking' ? 'spin' : ''} aria-hidden="true" />
          Test connection
        </button>
        {probe.phase === 'ok' && (
          <span className="settings-probe ok"><Check aria-hidden="true" /> {probe.message}</span>
        )}
        {probe.phase === 'bad' && (
          <span className="settings-probe bad"><AlertTriangle aria-hidden="true" /> {probe.message}</span>
        )}
        {/*
          Offered only when a launcher genuinely exists beside the verified
          folder. ComfyUI is a separate program the user starts themselves, and
          until now that meant leaving RigMatch to go and find a .bat file — but
          RigMatch already knows where the install is, so the trip was pointless.

          It does not appear when ComfyUI is already answering, and it never
          claims ComfyUI is ready: loading torch and a checkpoint takes tens of
          seconds, and the status probe says Ready when it truly is.
        */}
        {probe.phase !== 'ok' && <ComfyStartButton folder={folder} />}
      </div>

      <div className="utility-stat">
        <span>Models folder</span>
        <strong>{folder || 'Not set — image and video models cannot be downloaded yet'}</strong>
        <em>
          ComfyUI never reports its own location, but RigMatch can work it out from the running
          program. Either way the folder is checked against the models that ComfyUI actually
          lists, and only accepted if they match — two installs on one machine is normal, and a
          multi-gigabyte download landing in the unused one is not.
        </em>
      </div>
      <div className="advanced-lab-actions">
        <button type="button" className="mini-button" onClick={() => void findFolder()}>
          <Search aria-hidden="true" />
          Find ComfyUI for me
        </button>
        <button type="button" className="mini-button outline" onClick={() => void chooseFolder()}>
          <FolderOpen aria-hidden="true" />
          {folder ? 'Change folder' : 'Pick it myself'}
        </button>
        {folderNote && (
          <span className={`settings-probe ${folderNote.tone === 'ok' ? 'ok' : 'bad'}`}>
            {folderNote.tone === 'ok' ? <Check aria-hidden="true" /> : <AlertTriangle aria-hidden="true" />}
            {folderNote.message}
          </span>
        )}
      </div>

      <label className="advanced-lab-consent">
        <input
          type="checkbox"
          checked={autoStart}
          onChange={(event) => save({ autoStart: event.target.checked })}
        />
        <span>
          Start ComfyUI for me when an image or video test needs it. RigMatch runs the launcher it
          found beside this folder, the same file you would double-click, and leaves ComfyUI running
          afterwards. Turn this off to start it yourself.
        </span>
      </label>

      <label className="advanced-lab-consent">
        <input
          type="checkbox"
          checked={dedicated}
          onChange={(event) => save({ dedicated: event.target.checked })}
        />
        <span>
          This ComfyUI is only for RigMatch. Lets a run unload models first, which makes the memory
          reading exact. Leave it off if you use ComfyUI for your own work — otherwise every
          benchmark would evict whatever you had loaded.
        </span>
      </label>

      <div className="utility-stat">
        <span>Hugging Face token</span>
        <strong>{savedToken ? 'Saved — gated models can download' : 'Only needed for gated models'}</strong>
        <em>
          Most models download without one. A few publishers gate theirs — LTX-2.5 today — and ask you
          to accept their terms on Hugging Face first, after which the download needs your own access
          token. A read-only token from huggingface.co/settings/tokens is enough. RigMatch keeps it on
          this computer, encrypted by the system like the OpenRouter key, and sends it only to
          huggingface.co for a gated file — never to the download mirror Hugging Face redirects to.
        </em>
      </div>
      <label className="settings-field">
        <span>Token</span>
        <input
          type="password"
          value={token}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setToken(event.target.value)}
          placeholder="hf_…"
          aria-label="Hugging Face access token"
          aria-invalid={tokenLooksWrong}
        />
      </label>
      {tokenLooksWrong && (
        <div className="advanced-lab-warning">
          <AlertTriangle aria-hidden="true" />
          <span>Hugging Face tokens start with hf_ and run to about 37 characters. This one may not work.</span>
        </div>
      )}
      <div className="advanced-lab-actions">
        <button
          type="button"
          className="mini-button outline"
          onClick={saveToken}
          disabled={!token.trim() || token.trim() === savedToken}
        >
          <Check aria-hidden="true" />
          Save token
        </button>
        {savedToken && (
          <button type="button" className="mini-button outline" onClick={removeToken}>
            <X aria-hidden="true" />
            Remove it
          </button>
        )}
      </div>
    </>
  );
}
