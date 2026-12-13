# Hosting Sushi Go Party

The [client](https://hieu-lee.github.io/sushi-go-party/) runs on GitHub Pages. The laptop runs a loopback-only Socket.IO server under the WSL user account. The Windows HTTPS proxy shares the existing game hostname and router mapping. Keep the laptop online during play.

## Updates

Push to `main` or run **Publish Sushi Go Party** on that branch. GitHub-hosted Actions runs the checks, compiles the server and builds the Pages client. A short-lived user timer checks the current main commit every 45 seconds. It installs the matching server artifact only after the workflow's verify job succeeds. No extra Actions runner stays resident. The updater switches a symlink, restarts only the Sushi service and checks the release locally and over HTTPS. Pages waits for the same commit at the public health endpoint.

During a managed restart the server passes active rooms to the next process through a private one-use file. Regular play stays in memory. An abrupt crash or power loss can still lose rooms. The updater retains the previous release for rollback. Never serve the release directory or room files through Pages.

## Laptop setup

Use Node 24, pnpm, an authenticated GitHub CLI with repository Actions read and dispatch access and variables write access, and systemd user services with lingering enabled. Set the repository's Pages source to GitHub Actions.

On the Windows host, insert [the route](Caddyfile.snippet) inside the existing game site before the catch-all in both the live Caddyfile and its renewal template under `%LOCALAPPDATA%\SlayTheSpireServer`. Validate and reload Caddy. The updater follows the renewal task's published HTTPS origin and republishes the client when that address changes.

After merging the workflow, install the host files from WSL. Repeat this step when changing the updater or units.

```sh
root="$HOME/.local/share/sushi-go-party-server"
install -d -m 700 "$root" "$HOME/.config/systemd/user"
install -m 700 infra/update.sh "$root/update.sh"
install -m 644 infra/sushi-*.service infra/sushi-update.timer "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemctl --user enable sushi-room-server.service
systemctl --user enable --now sushi-update.timer
systemctl --user start sushi-update.service
```

Optional voice relay settings belong in `~/.config/sushi-go-party/voice.env` with mode 0600. Leave the file absent to use the default STUN server.

## Verify

```sh
systemctl --user status sushi-room-server.service sushi-update.timer
journalctl --user -u sushi-update.service -n 20
curl -fsS http://127.0.0.1:8788/healthz
curl -fsS "$(cat ~/.local/share/sushi-go-party-server/origin)/sushi-go-party/healthz"
curl -fsS https://hieu-lee.github.io/sushi-go-party/release.txt
```

Both health responses and the Pages release file should identify the deployed commit. If release health checks fail, the updater skips that run on subsequent ticks. After fixing the cause, start a new workflow with **Run workflow** on main or push a correction.
