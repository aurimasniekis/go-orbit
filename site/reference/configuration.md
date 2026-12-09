# Configuration keys

Every configuration key, as the two example files that are generated from the code (`make gen-config`) and checked
by a test. They are included here as they are in the repository, so this page cannot drift from the code.

- [Configuration](/operators/configuration) explains where values come from, the rule for secrets, and each key in
  tables grouped by section.
- `orbit config env` prints every environment variable with its default and description.
- `orbit config check` validates a configuration and exits.
- `orbit config example` prints the YAML file below; `orbit config example --env` prints the `.env` file.

## `orbit.example.yaml`

Keys in the YAML file. A secret (the OIDC client secret, `secrets.key`, the Telegram bot token and webhook secret,
the Google client secret) is never written here: it comes from its environment variable or from the file named by
its `*_file` key.

<<< ../../orbit.example.yaml

## `.env.example`

The same keys as `ORBIT_*` environment variables.

<<< ../../.env.example{sh}
