# Terraform

Orbit's configuration can be managed with the `orbit` Terraform provider. The provider lives in its own repository,
next to this one: [`../terraform-provider-orbit`](../../../terraform-provider-orbit/README.md). This page is a
pointer; the provider's own [docs](../../../terraform-provider-orbit/docs/index.md) are the reference.

## What it manages

| Resource | Manages |
|---|---|
| `orbit_label_key` | A label key as a custom field: name, type, icon, ordered values and colours. |
| `orbit_view` | A saved view: filter, layout, grouping, sort, fields, options, sharing. Can adopt the built-in views. |
| `orbit_person` | A webhook persona (bot): URL, `when` filter, write-only header values, secret rotation. |
| `orbit_api_token` | An API token with its grants. |
| `orbit_pulse_rule` | A Pulse rule: subject, `when`, action and field expressions. |

The `icon` of a label key, view or person is a lucide name (`flame`) or an Iconify name `set:name` such as
`tabler:plane` ([views.md](views.md#icons)); the provider checks the syntax when you plan and the server
validates it again. The server also stores an `icon_style` (colour, rotation, flips; [core-api.md](../contracts/core-api.md#icon-style)) for each of them; the provider does not manage it yet, and because an update without it keeps the current style, applying a configuration never resets a style set in the web UI.

Data sources: `orbit_label_key`, `orbit_label_keys`, `orbit_view`, `orbit_views`, `orbit_person`, `orbit_people`,
`orbit_items` and `orbit_integrations_status`.

OAuth clients (static clients for MCP apps, [mcp.md](mcp.md)) are **not**
managed yet: the provider has no `orbit_oauth_client` resource. Use `orbit admin oauth-client` or **Settings → OAuth
clients**. Orbit's client ids are stable (`ocl_…`), so a resource can manage them later.

Items, reminders, notifications and users are **not** managed. They are day-to-day records, not configuration.

## Set up

Create a token with the permissions the resources need:

```shell
orbit admin token create --username you --name terraform --grants items.read,items.write,automations.manage
export ORBIT_URL=https://orbit.example.com
export ORBIT_TOKEN=orb_...
```

| Resources | Permissions |
|---|---|
| `orbit_label_key`, `orbit_view` | `items.read`, `items.write` |
| `orbit_person`, `orbit_pulse_rule` | `automations.manage`, and `items.read` |
| `orbit_api_token` | `tokens.manage`; a root token to create root tokens |
| `orbit_integrations_status` | `settings.read` |

```terraform
terraform {
  required_providers {
    orbit = {
      source = "aurimasniekis/orbit"
    }
  }
}

provider "orbit" {} # ORBIT_URL and ORBIT_TOKEN
```

To run a local build of the provider, build it from its repository (`make build` there) and point Terraform at the
binary with a `dev_overrides` block in your CLI configuration.

## The household example

[`examples/household/main.tf`](../../../terraform-provider-orbit/examples/household/main.tf) is a complete setup:

- label keys for urgency, project and supermarket aisle;
- a Groceries view in the aisle layout, a Trip timeline and a Priorities board;
- a home-automation bot that receives items with a `room` label;
- a Pulse rule that turns GitHub review requests into Inbox items;
- a check that Pulse is connected.

The core of it:

```terraform
resource "orbit_label_key" "aisle" {
  key  = "aisle"
  type = "enum"
  icon = "shopping-basket"
  # Ordered the way the shop is walked: views group and sort by this order.
  values = [
    { value = "produce", name = "Fruit & veg", color = "location" },
    { value = "bakery", name = "Bakery" },
    { value = "dairy", name = "Dairy", color = "primary" },
    { value = "pantry", name = "Pantry" },
    { value = "frozen", name = "Frozen", color = "time" },
    { value = "household", name = "Household" },
  ]
}

resource "orbit_view" "groceries" {
  slug           = "groceries"
  name           = "Groceries"
  icon           = "shopping-cart"
  description    = "What to buy, in shop order."
  filter         = "\"groceries\" in tags && status != \"done\" && status != \"archived\""
  layout         = "aisle"
  group_by       = "labels.${orbit_label_key.aisle.key}"
  sort_by        = "title:asc"
  visible_fields = ["labels.${orbit_label_key.aisle.key}", "tags"]
  options        = jsonencode({ show_done = false })
}

# Mentioning @home-bot on an item with a room label sends it to Home Assistant.
resource "orbit_person" "home_bot" {
  handle       = "home-bot"
  display_name = "Home automation"
  icon         = "house"
  url          = "https://homeassistant.example.com/api/webhook/orbit"
  when         = "labels.room != nil"

  headers_wo         = { "X-Api-Key" = var.home_assistant_api_key }
  headers_wo_version = 1
}
```

Run it:

```shell
terraform init
terraform apply -var home_assistant_api_key=...
```

## Secrets in state

- `orbit_person.headers_wo` is write-only (Terraform 1.11 or later) and is never stored in the plan or the state.
- `orbit_person.secret` and `orbit_api_token.token` are returned by Orbit only once, so the provider keeps them in
  the state as sensitive values. Use an encrypted backend.

## Define label keys before they are used

Apply the label keys before any item uses them. An item that uses an unknown key creates it as plain text, and
creating the same key again is then refused as a duplicate. In the example the views refer to
`orbit_label_key.aisle.key`, so Terraform creates the keys first.

**Status.** The provider's acceptance tests run against a locally built `orbit` binary. See the provider's README
for its test commands.
