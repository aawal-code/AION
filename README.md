# AION

Autonomous Interactive Operations Node is an in-development, local-first Windows desktop host with a browser-based companion UI.

## Quick start (any OS, free)

```
node -v          # needs Node 22+
npm test         # full suite
npm start        # prints a one-time owner login link, open it on this machine
```

Multi-device, master failover, phone install (PWA) and the background service: see [docs/CLUSTER.md](docs/CLUSTER.md).

## Development status

This source repository is a security-focused development snapshot. It is not a production release.

| Area | Status |
|---|---|
| Desktop host and local PWA shell | Development / local-only |
| Local device telemetry and media controls | Development |
| Phase 1 containment | Implemented: loopback-only binding; remote screen control, arbitrary CLI execution, remote plaintext access, and update apply are disabled |
| Phase 2A identity foundation | Implemented in source: device keys, signed sessions, role capabilities, recovery-key rotation, and audit storage; in-app enrollment/recovery UX remains incomplete |
| Multi-host synchronization | Not implemented as a secure AION protocol |
| Automations and durable task execution | Not implemented |
| Public installer or release | Not available |

Do not expose this host to a LAN or the internet. Remote capabilities remain intentionally unavailable until encrypted transport, device enrollment UX, explicit approvals, and independent security testing are complete.

## Running from source

Requires a supported Node.js runtime. This source tree initializes runtime state under `data/` automatically; do not commit that state.

```powershell
npm test
npm start
```

For normal local desktop use, use the native shell after a clean Windows build. Browser-only source launch is a development workflow and does not replace the native desktop authentication bootstrap.

## Documentation

- [Phase 1 report](AION_PHASE_1_REPORT.md)
- [Phase 2A report](AION_PHASE_2A_REPORT.md)
- [Identity and authorization boundary](docs/SECURITY_IDENTITY.md)
- [Documentation asset manifest](docs/assets/ASSET_MANIFEST.md)

The asset manifest reserves future screenshot and demo paths. Only genuine, verified captures may be added; no synthetic product screenshots or misleading release claims belong in this repository.

## Contributing

Use focused Conventional Commits, keep runtime state and credentials out of Git, run relevant tests, and open reviewed pull requests into `main`. Do not re-enable disabled remote or execution features without their documented security gates.

## One-file install (aion.exe / aion.dmg / aion-linux.deb)

Download the installer for your system from the "exe-latest" pre-release on GitHub:
- **Windows:** `aion.exe` - double-click it.
- **Mac:** `aion.dmg` - open it, drag AION to Applications, double-click AION. First open: right-click > Open (unsigned).
- **Linux:** `aion-linux.deb` - `sudo apt install ./aion-linux.deb` (or double-click it), then run AION from the app menu or `aion`. Or run `aion-linux.AppImage` directly, nothing to install.

Bare binaries (`aion-mac`, `aion-linux`) are also on the release page if you prefer them.

The app opens in its own native window (WebView2 on Windows, WKWebView on Mac, WebKitGTK on Linux) - your browser and its tabs are never touched. If the native window can't start it falls back to the default browser.

One run does the whole setup. It:
1. copies itself to `%LOCALAPPDATA%\AION` (Windows), `~/Library/Application Support/AION` (Mac) or `~/.local/share/aion` (Linux),
2. starts the host in the background at every login (Windows: HKCU Run, no admin; Mac: LaunchAgent; Linux: systemd user service),
3. installs Tailscale if missing (Windows via winget, one admin prompt; Mac/Linux: install from tailscale.com),
4. opens the app with a one-time owner login link. Run it again any time to get a new link.

Remove: `aion --uninstall` (data stays in the folder above). The exe is unsigned, so Windows SmartScreen shows "More info > Run anyway".
Build it yourself: `npm i && npm run build:exe`, then `bash scripts/package-deb.sh` / `bash scripts/package-appimage.sh` (Linux) or `bash scripts/package-dmg.sh` (Mac). The native window sources live in `scripts/win-window`, `scripts/mac-window` and `scripts/linux-window` and are built by CI.
