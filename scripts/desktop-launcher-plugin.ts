// Dev-server endpoints behind the "Add to desktop" button on the start page.
//
//   GET  /__scalesync/health    -> {"app":"scalesync"}  (launchers use this to
//                                   tell our server apart from anything else on the port)
//   GET  /__scalesync/launcher  -> whether this OS is supported and the icon exists
//   POST /__scalesync/launcher  -> builds the desktop icon (macOS .app / Windows .lnk)
//
// The icon is a real launcher: double-clicking it starts this dev server if it
// isn't running and opens the app in its own window, so it works after a reboot.
// Building it runs a script on this machine, so the POST only answers requests
// from this computer (loopback), never from a phone on the LAN, and needs a
// custom header so a web page on another site can't trigger it.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PluginOption } from 'vite';

type LauncherPlatform = 'macos' | 'windows' | 'other';

// Repo root (this file lives in scripts/). Works on Node 18, unlike import.meta.dirname.
const ROOT = fileURLToPath(new URL('..', import.meta.url));

function currentPlatform(): LauncherPlatform {
  if (process.platform === 'darwin') return 'macos';
  if (process.platform === 'win32') return 'windows';
  return 'other';
}

function iconPaths(platform: LauncherPlatform): string[] {
  const home = homedir();
  if (platform === 'macos') return [join(home, 'Desktop', 'ScaleSync.app', 'Contents', 'Info.plist')];
  if (platform === 'windows') {
    const paths = [join(home, 'Desktop', 'ScaleSync.lnk')];
    if (process.env.OneDrive) paths.push(join(process.env.OneDrive, 'Desktop', 'ScaleSync.lnk'));
    return paths;
  }
  return [];
}

function isLoopback(req: IncomingMessage): boolean {
  const ip = req.socket.remoteAddress ?? '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function runBuilder(platform: LauncherPlatform): Promise<{ ok: true } | { ok: false; error: string }> {
  const [cmd, args] =
    platform === 'macos'
      ? ['/bin/bash', [join(ROOT, 'scripts', 'build-app.sh')]]
      : ['powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(ROOT, 'scripts', 'windows', 'install.ps1')]];
  return new Promise((done) => {
    execFile(cmd, args, { cwd: ROOT, timeout: 60_000, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        const detail = (stderr || stdout || err.message).trim().split('\n').pop() ?? err.message;
        done({ ok: false, error: detail });
      } else {
        done({ ok: true });
      }
    });
  });
}

export function desktopLauncherPlugin(): PluginOption {
  let building = false;
  return {
    name: 'scalesync-desktop-launcher',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__scalesync', async (req, res, next) => {
        const path = (req.url ?? '').split('?')[0];

        if (path === '/health' && req.method === 'GET') {
          sendJson(res, 200, { app: 'scalesync' });
          return;
        }

        if (path !== '/launcher') return next();

        const platform = currentPlatform();
        const local = isLoopback(req);
        const status = () => ({
          platform,
          // Only offer the button on the computer running the server: a phone
          // on the LAN can't get an icon on this machine's desktop.
          supported: platform !== 'other' && local,
          installed: iconPaths(platform).some((p) => existsSync(p)),
        });

        if (req.method === 'GET') {
          sendJson(res, 200, status());
          return;
        }

        if (req.method === 'POST') {
          if (!local) return sendJson(res, 403, { error: 'Only available on the computer running ScaleSync.' });
          if (req.headers['x-scalesync-request'] !== '1') return sendJson(res, 403, { error: 'Missing request header.' });
          if (platform === 'other') return sendJson(res, 400, { error: 'Desktop icons are supported on macOS and Windows.' });
          if (building) return sendJson(res, 409, { error: 'Already creating the icon.' });
          building = true;
          try {
            const result = await runBuilder(platform);
            if (!result.ok) return sendJson(res, 500, { error: result.error });
            sendJson(res, 200, status());
          } finally {
            building = false;
          }
          return;
        }

        res.statusCode = 405;
        res.end();
      });
    },
  };
}
