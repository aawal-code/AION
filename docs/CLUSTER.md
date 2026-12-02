# AION multi-device cluster (master + standby)

AION runs on every device you own. Devices link over Tailscale. One device is the **master** and
hosts the data and the API. The others are **standbys**: they serve the app shell, stay in sync,
and one of them takes over automatically if the master goes offline.

## How it works

| Piece | Behavior |
| --- | --- |
| Transport | Tailscale (WireGuard). AION binds loopback plus the machine's Tailscale address (`AION_BIND_HOST=tailscale`). It never binds `0.0.0.0` unless you set that yourself. |
| Peer trust | A shared cluster key, handed over once in a join token. Every peer call is HMAC signed and rejected if the signature or timestamp is off. |
| Heartbeat | Every 3 s. A node counts as offline after 9 s of silence. |
| Election | Master claim = (term, priority, lowest id). If the master is silent, the online node with the highest priority starts a new term and becomes master. Every node reaches the same answer. |
| Failback | When an old master returns it sees the higher term and becomes a standby. No flapping. Use "Make this device master" in the Devices panel to move it back. |
| Replication | Standbys pull the master's config, push subscriptions, paired devices (security database) and assistant chats whenever they change. The API key vault is not replicated (its key comes from the machine). |
| Standby API | A standby answers API calls with `421` and the master URL. The web app follows it automatically and hands your device login over in the URL fragment (never sent to a server). |
| Phone failover | The installed web app remembers the other nodes. If the host stops answering, it finds a reachable node and reconnects. Your phone stays signed in because paired devices are replicated. |

Limits you should know about:

- Two nodes can both elect themselves if the network between them splits. When it heals, the higher term and priority wins and the loser overwrites its data with the winner's. Changes made on the losing side during the split are lost. Use 3 or more always-on nodes to make this rare.
- If the master dies between two syncs, changes in the last few seconds can be missing on the new master.
- Failover changes the address your phone talks to. The browser keeps a copy of the device token to sign in again on the new node, so keep devices you do not trust out of the cluster.

## Set up

1. Install Tailscale on every device and sign in to the same tailnet.
2. On each computer that should be able to host, install the background service (see below). Give your most reliable machine the highest `--priority` (0 to 100).
3. On the first computer open the owner login link it prints (also saved in `data/owner-login-url.txt`). It works once, for 10 minutes, from that machine only.
4. Open the app, tap **Devices**, then **Create cluster**, then **Add a device** to get a join token.
5. On the next computer open its owner login link, tap **Devices**, paste the token, tap **Join**.
6. Phones: open the master's address in Safari (iOS) or Chrome (Android), enter the 4-digit pairing PIN shown in Settings on the owner computer, then Share > Add to Home Screen.

### HTTPS for iPhone and Android install

iOS only installs a full web app, with offline support and notifications, over HTTPS. The simplest free way is Tailscale Serve, which gives each machine a trusted `https://name.tailnet.ts.net` address:

```
tailscale serve --bg 5050
```

(Enable HTTPS certificates once in the Tailscale admin console under DNS.) Then install the service with `--public-url https://name.tailnet.ts.net` so other nodes and phones use that address.

## Background service (runs when nobody is logged in)

| OS | Install | Remove |
| --- | --- | --- |
| Windows (admin PowerShell) | `powershell -ExecutionPolicy Bypass -File scripts\service\install-windows.ps1 -Priority 80 -Name "Home PC"` | `scripts\service\uninstall-windows.ps1` |
| Linux | `sudo ./scripts/service/install-linux.sh --priority 80` | `sudo ./scripts/service/uninstall-linux.sh` |
| macOS | `sudo ./scripts/service/install-macos.sh --priority 80` | `sudo ./scripts/service/uninstall-macos.sh` |

Windows uses a boot-time task running as SYSTEM, Linux a systemd unit, macOS a launch daemon. The host,
API, cluster, failover, device status and Wake-on-LAN keep working with no one logged in or on another account.

**Not possible from a background service:** viewing or controlling the screen. A Windows service runs in
Session 0 with no desktop (screen capture returns black or fails). macOS needs the Screen Recording
permission and a logged-in graphical session. Linux needs the user's X11/Wayland session. Remote screen
view is also still switched off in this build. A kernel driver is not used: it would need paid signing
and adds attack surface.

## API

| Endpoint | Who | What |
| --- | --- | --- |
| `GET /api/cluster/status` | any paired device | Role, term, nodes |
| `POST /api/cluster/init` | owner | Create a cluster, returns the join token |
| `GET /api/cluster/join-token` | owner | Show the join token |
| `POST /api/cluster/join` `{joinToken}` | owner | Join |
| `POST /api/cluster/promote` | owner | Make this node master |
| `POST /api/cluster/settings` `{name, priority}` | owner | Edit this node |
| `POST /api/cluster/leave` | owner | Leave |
| `GET /api/cluster/where` | open (tailnet/loopback) | Role and master URL |
| `POST /api/cluster/heartbeat`, `GET /api/cluster/snapshot` | signed peers | Internal |
