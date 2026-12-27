# Gleami MCP edge function

Signed-in staff tools for day schedule, clients, booking, treatment fiches
(productfiches), and catalog / stock.

## Treatment fiches

| Tool | Kind | Purpose |
| --- | --- | --- |
| `search_products` | read | Match catalog products by name/brand/SKU/barcode before linking `product_id` |
| `list_client_fiches` | read | Inspect fiches already saved for a client or visit |
| `save_treatment_fiche` | write | Save immediately (append by default). Visit via `appointment_id`, or standalone via `client_id` |

Saving uses `save_client_treatment_fiche` / `save_client_fiche_without_visit` and
never changes stock. Walk-in visits without a client cannot get a visit fiche.

## Catalog & stock

| Tool | Kind | Purpose |
| --- | --- | --- |
| `list_products` | read | Browse active products + shop stock (optional line / kind / low stock); no search query needed |
| `list_product_lines` | read | List product lines (and categories) so the assistant reuses existing brands |
| `list_suppliers` | read | List suppliers before booking a receipt |
| `search_products` | read | Apostrophe-safe search; returns line, sku, barcode, kind, price, and shop stock |
| `create_products` | write | Bulk-create 1–50 products (shared `product_line_name`, optional prices/stock) |
| `receive_stock` | write | Book a supplier invoice / receipt via `record_purchase_receipt` |

### Assistant behaviour

- **Browse / stock**: “which products do we have?” / “what is the stock?” → `list_products`
  (optionally filter by product line). Named product → `search_products`. Both include
  current location stock from `inventory_level`.
- **`create_products`**: always confirm product line, names/codes, kind, and prices
  before calling (including single adds like “add 8.0”). If quantities were not
  mentioned, ask whether to add stock too.
- **`receive_stock`**: match invoice lines with `search_products` first, offer
  `create_products` for unmatched items, confirm matched list + quantities before calling.
- **`save_treatment_fiche`**: still save immediately (no confirmation).

`create_products` finds or creates a `product_line` (case/apostrophe-insensitive),
skips active duplicates with the same name under that line, and relies on the
`product_ensure_default_variant` trigger. Optional `initial_stock` uses
`record_opening_balance`, or `record_purchase_receipt` when a supplier is set.

## Local check

From this directory (Deno required):

```sh
deno task check
deno task test
```
