# Deploy

- `server-setup.sh`: one-time VPS setup (Ubuntu 24.04, as root).
- `push.sh`: deploy from your machine: `bash deploy/push.sh deploy@129.121.170.189 [ssh-key]`.
- `backup.sh`, `Caddyfile`: see the comments in each file.

## Releases and rollback

Every `push.sh` run records a release in `/opt/boonbaby/releases/releases.json` on the server (newest first, the last
10): full and short git sha, commit subject, the commits since the previous release, deploy time (UTC and IST), who
deployed, whether the working tree had uncommitted changes, and the migration folders in that code. It also tags the
images `boonbaby-api:<sha>` and `boonbaby-web:<sha>` and removes the tags of releases that fall off the list.
`/opt/boonbaby/releases/current` holds the sha that is live.

The api container mounts `/opt/boonbaby/releases` read-only. It has no Docker access. The ops page
Developer > Releases (DEVELOPER only) shows the history. "Roll back to this" needs your password and a tick box, and it
only inserts a PENDING row in the `ReleaseRollback` table (audited, owners notified). The host-side
`rollback-watcher.sh` runs every minute and:

1. fails requests nobody picked up within 30 minutes, and runs stuck for over 20 minutes;
2. claims the oldest PENDING request (status RUNNING);
3. checks that the sha is in `releases.json` and that both image tags still exist;
4. re-tags both images to `latest` and runs `docker compose up -d --no-build api web`;
5. waits until `/api/version` inside the api container answers with the target sha, then marks the request DONE. If
   the target does not come up, it puts the previous images back and marks the request FAILED.

Each outcome is appended to `/opt/boonbaby/releases/rollbacks.log`.

**The database is never rolled back.** Migrations added after the target release stay applied. The ops page lists them
before you confirm. Do not roll back across a migration that drops or renames a column the older code still uses. To go
forward again, deploy with `push.sh` (or roll back to the newer release, if it is still in the list).

Releases deployed before this feature are not in the list. A rollback to a release older than the
`20261122200000_releases` migration is not possible, because every listed release already includes it.

### One-time install of the watcher (on the server, as root)

```sh
install -m 0644 /opt/boonbaby/deploy/boonbaby-rollback.service /opt/boonbaby/deploy/boonbaby-rollback.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now boonbaby-rollback.timer
systemctl list-timers boonbaby-rollback.timer
```

Check a run by hand with `systemctl start boonbaby-rollback.service`, then `journalctl -u boonbaby-rollback.service -n 50`
and `tail /opt/boonbaby/releases/rollbacks.log`. Without systemd, a cron line for the `deploy` user does the same:
`* * * * * /bin/bash /opt/boonbaby/deploy/rollback-watcher.sh`.

The watcher needs `python3` (part of Ubuntu 24.04) and `flock` (util-linux).
