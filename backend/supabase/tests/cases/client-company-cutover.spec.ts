import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const searchSql = readFileSync(
  "supabase/functions/client-search/sql/search_clients_by_company.sql",
  "utf8",
);
const clientRepo = readFileSync(
  "supabase/functions/_shared/client/repository.ts",
  "utf8",
);
const optiosImport = readFileSync(
  "scripts/optios/import-clients.ts",
  "utf8",
);
const orderCreate = readFileSync(
  "supabase/functions/_shared/order/commands/create-with-payment/handler.ts",
  "utf8",
);

describe("client_company cutover (shared TS + snapshots)", () => {
  it("search snapshot scopes on the client's own salon", () => {
    expect(searchSql).toContain("c.company_id = p_company_id");
    expect(searchSql).not.toContain("client_company");
    expect(searchSql).not.toContain("is_active");
  });

  it("belongsToCompany checks client.company_id, not client_company", () => {
    expect(clientRepo).toContain("belongsToCompany");
    expect(clientRepo).toContain('.eq("company_id", companyId)');
    expect(clientRepo).not.toContain('from("client_company")');
  });

  it("POS order-create gates walk-in clients through belongsToCompany", () => {
    expect(orderCreate).toContain("belongsToCompany(requestClientId, company_id)");
  });

  it("optios import script upserts client_location and stops writing client_company", () => {
    expect(optiosImport).toContain('from("client_location")');
    expect(optiosImport).toContain("is_primary");
    expect(optiosImport).not.toContain('from("client_company")');
  });
});
