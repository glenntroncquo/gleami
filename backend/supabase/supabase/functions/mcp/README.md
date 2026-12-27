# Gleami MCP edge function

Signed-in staff tools for day schedule, clients, booking, and treatment fiches
(productfiches).

## Treatment fiches

| Tool | Kind | Purpose |
| --- | --- | --- |
| `search_products` | read | Match catalog products by name/brand before linking `product_id` |
| `list_client_fiches` | read | Inspect fiches already saved for a client or visit |
| `save_treatment_fiche` | write | Save immediately (append by default). Visit via `appointment_id`, or standalone via `client_id` |

Saving uses `save_client_treatment_fiche` / `save_client_fiche_without_visit` and
never changes stock. Walk-in visits without a client cannot get a visit fiche.

## Local check

From this directory (Deno required):

```sh
deno task check
deno task test
```
