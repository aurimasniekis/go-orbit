# Upgrading

An upgrade replaces the binary or the container image with a newer version ([install.md](install.md)). The steps
are the same for both.

## Upgrade

1. Read the [release notes](../../CHANGELOG.md) of the version you move to.
2. Take a backup while the server runs: `orbit backup <file>` ([backup.md](backup.md)). It contains the database,
   the generated secret key and the attachment files.
3. Stop the server.
4. Replace the binary, or the image.
5. Start it. `orbit serve` applies pending database migrations before it listens. Check `/readyz` on the management
   listener, or run `orbit healthcheck`.

To apply migrations as a separate step, for example in a deployment job, run `orbit migrate`. It applies what is
pending and exits. It takes the same configuration as `serve` (`--config`, `--set`, `ORBIT_*`). Stop the server
first: `orbit migrate` refuses while one is running on the database.

## What migrations do

- Migrations are append-only SQL files embedded in the binary. Each runs once and is recorded in the database.
- Before the first pending migration is applied to an existing database, Orbit writes a copy of the database to
  `<database.path>.pre-<version>.bak`, where `<version>` is that migration's number. Set
  `database.backup_before_migrate: false` to switch this off. The copy holds the database only, not the secret key
  or the attachment files, so it does not replace step 2.
- An existing copy with the same name is kept, not overwritten. Remove old `.pre-*.bak` files once the new
  version works.

## Going back

An older binary refuses to start on a database that a newer version has migrated: it finds a migration it does not
know and stops with an error instead of running against a newer schema. To go back to the older version:

1. Stop the server.
2. Put the older binary or image back.
3. Restore the backup from step 2 with `orbit restore <file>` ([backup.md](backup.md#restore)). The restore moves the
   current files aside; it does not delete them.
4. Start the server.

Changes made after that backup are lost, so take it immediately before the upgrade.

## After the upgrade

- The web app does not replace itself in the middle of your work. When the new version has been downloaded, it
  offers to reload ([pwa-ios.md](pwa-ios.md#updates)).
- If the release notes name new configuration keys, `orbit config check` validates your configuration against the
  new version, and `orbit config env` lists every variable with its default.
