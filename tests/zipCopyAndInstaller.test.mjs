// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const installer = readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf8');
const chat = readFileSync(new URL('../rigmatch-chat/src/App.tsx', import.meta.url), 'utf8');
const chatRust = readFileSync(new URL('../rigmatch-chat/src-tauri/src/lib.rs', import.meta.url), 'utf8');

test('a Windows zip copy is not updated in place, and is offered the new .zip', () => {
  // The installer leaves its uninstaller beside RigMatch.exe; a zip copy has none.
  assert.match(main, /return !fsSync\.existsSync\(path\.join\(path\.dirname\(process\.execPath\), 'Uninstall RigMatch\.exe'\)\);/);
  assert.match(main, /if \(!app\.isPackaged \|\| autoUpdaterWired \|\| isWindowsZipCopy\(\)\) return;/);
  assert.match(main, /if \(!app\.isPackaged \|\| isWindowsZipCopy\(\)\) return \{ phase: 'not-available' \};/);
  assert.match(main, /if \(\/\\\.zip\$\/i\.test\(name\)\) score \+= zipCopy \? 6 : 1;/);
});

test('the installer page says it chooses shortcuts, since both apps are always installed', () => {
  assert.doesNotMatch(installer, /"Choose which apps to install:"/);
  assert.match(installer, /Both apps are installed together\. Choose which ones get a desktop and Start menu shortcut:/);
});

test('Chat\'s Donate and Back to RigMatch do something, or say why not', () => {
  // window.open has no handler in Chat's window.
  assert.doesNotMatch(chat, /window\.open\("https:\/\/buymeacoffee\.com/);
  assert.match(chat, /invoke\("open_link", \{ url: "https:\/\/buymeacoffee\.com\/daveeuson" \}\)/);
  assert.match(chat, /void invoke\("open_rigmatch_ai"\)\.catch\(\(error\) => setBackNote\(String\(error\)\)\);/);
  // A Mac asks the system by bundle id; it looked only for RigMatch.exe.
  assert.match(chatRust, /\.args\(\["-b", "ai\.rigmatch\.app"\]\)/);
});
