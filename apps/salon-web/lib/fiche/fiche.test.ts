import {
  cleanQuantityInput,
  draftLineFromProduct,
  groupProductsByLine,
  parseQuantity,
  type FicheContentLine,
  type FicheDraftLine,
} from "./draft";
import {
  describeLooseFiche,
  describeVisit,
  lastUseOfLine,
  mergeVisitPage,
  visitAge,
} from "./history";

import {
  createFicheSession,
  ficheCount,
  type FicheVisitPage,
  type OpenVisit,
} from "./session";

function assertEqual(actual: unknown, expected: unknown, message: string) {
  const actualText = JSON.stringify(actual);
  const expectedText = JSON.stringify(expected);
  if (actualText !== expectedText) {
    throw new Error(
      `${message}\n  expected: ${expectedText}\n  actual:   ${actualText}`,
    );
  }
}

const draft = (
  productId: string | null,
  extra: Partial<FicheDraftLine> = {},
): FicheDraftLine => ({
  productId,
  productName: productId ?? "Gone",
  productLine: null,
  specification: "",
  quantity: "",
  unit: "",
  note: "",
  ...extra,
});

const stored = (
  product_id: string | null,
  extra: Partial<FicheContentLine> = {},
): FicheContentLine => ({
  product_id,
  product_name: product_id ?? "Gone",
  specification: null,
  quantity: null,
  unit: null,
  note: null,
  sort_order: 0,
  ...extra,
});

{
  const visits = ["2026-12-20", "2026-12-10", "2026-12-01"].map((start) =>
    describeVisit({ id: start, start }),
  );
  const loose = [describeLooseFiche("card", "2026-12-15", null)];
  const page = (offset: number) => {
    const { visits: rows, hasMore } = mergeVisitPage(visits, loose, { offset, limit: 2 });
    return [rows.map((row) => row.id), hasMore];
  };
  assertEqual(page(0), [["2026-12-20", "card"], true], "first page mixes both, newest first");
  assertEqual(page(2), [["2026-12-10", "2026-12-01"], false], "next page repeats nothing");
}

const openVisit = (extra: Partial<OpenVisit> = {}): OpenVisit => ({
  ...describeVisit({ id: "visit", start: "2026-12-22T10:00:00" }),
  clientId: "client",
  companyId: "company",
  locationId: "location",
  ...extra,
});

type Deps = Parameters<typeof createFicheSession>[0];

function setup(deps: Partial<Deps> = {}) {
  const saves: { notes: string; lines: FicheDraftLine[] }[] = [];
  const session = createFicheSession({
    load: async () => openVisit(),
    loadVisits: async () => ({ visits: [], hasMore: false }),
    countEarlierFiches: async () => 0,
    loadCatalog: async () => [],
    save: async (value) => {
      saves.push(structuredClone(value));
    },
    saveDelay: 5,
    ...deps,
  });
  return { session, saves };
}

function testDraft() {
  const line = (id: string, name: string) => ({ id, name });
  const product = (id: string, name: string, product_line: ReturnType<typeof line> | null) => ({
    id,
    name,
    product_line,
    unit_of_measure: "piece",
  });
  const products = [
    product("1", "Loose", null),
    product("2", "7/1", line("w", "Wella")),
    product("3", "Oil", line("k", "Keune")),
    product("4", "8/0", line("w", "Wella")),
  ];
  const shape = (query: string) =>
    groupProductsByLine(products, query).map((group) => [
      group.name,
      group.products.map(({ id }) => id),
    ]);
  assertEqual(
    shape(""),
    [["Keune", ["3"]], ["Wella", ["2", "4"]], [null, ["1"]]],
    "groups by line, products without a line last",
  );
  assertEqual(shape(" WELLA 7 "), [["Wella", ["2"]]], "searches line and product together");
  assertEqual(draftLineFromProduct(products[1], "?").unit, "", "piece is not a dose");
  assertEqual(draftLineFromProduct(products[1], "?").productLine, "Wella", "keeps the line");
  assertEqual(parseQuantity("7,5"), 7.5, "accepts a comma");
  assertEqual(parseQuantity("."), null, "never saves NaN");
  assertEqual(cleanQuantityInput("-1a2.5.6"), "12.56", "keeps one decimal separator");
}

function testHistory() {
  const age = (day: string) => visitAge(day, "2026-12-22");
  assertEqual(age("2026-12-22")?.unit, "today", "today");
  assertEqual(age("2026-12-08"), { unit: "weeks", count: 2 }, "weeks from two weeks on");
  assertEqual(age("2026-12-23"), null, "a later visit has no age");

  const row = { id: "1", start: "2026-11-01T10:00:00" };
  assertEqual(
    describeVisit(row, { lines: [], notes: " " }).fiche,
    null,
    "a cleared fiche counts as not filled in",
  );

  const visit = (id: string, lines: FicheContentLine[]) =>
    describeVisit({ id, start: "" }, { lines, notes: null });
  const visits = [
    visit("new", [stored("b")]),
    visit("mid", [
      stored("a", { specification: "7/1" }),
      stored("a", { specification: "8/0" }),
    ]),
  ];
  const lines = ["1", "2", "3"].map((key) => ({ ...draft("a"), key }));
  const specification = (key: string) =>
    lastUseOfLine(visits, lines, key)?.line.specification ?? null;
  assertEqual(
    [specification("1"), specification("2"), specification("3")],
    ["7/1", "8/0", null],
    "a second shade is matched by its position",
  );
}

async function testSession() {
  {
    const { session, saves } = setup({
      load: async () =>
        openVisit({ fiche: { lines: [stored(null), stored("a")], notes: null } }),
    });
    session.addLine(draft("too early"));
    await session.reload();
    session.addLine(draft("b"));
    session.setNotes("35 min");
    assertEqual(await session.flush(), true, "saves");
    assertEqual(saves.length, 1, "edits save together");
    assertEqual(
      saves[0].lines.map((line) => line.productId),
      [null, "a", "b"],
      "lines of deleted products stay, edits before loading are ignored",
    );
  }
  {
    const saves: string[] = [];
    let release = () => {};
    const { session } = setup({
      save: ({ notes }) => {
        saves.push(notes);
        return saves.length === 1
          ? new Promise<void>((resolve) => {
              release = resolve;
            })
          : Promise.resolve();
      },
    });
    await session.reload();
    session.setNotes("one");
    const done = session.flush();
    session.setNotes("two");
    release();
    await done;
    assertEqual(saves, ["one", "two"], "an edit during a save is saved after it");
  }
  {
    let online = false;
    const { session } = setup({
      save: async () => {
        if (!online) throw new Error("offline (expected in this test)");
      },
    });
    await session.reload();
    session.setNotes("keep me");
    assertEqual(await session.flush(), false, "reports a failed save");
    await session.reload();
    assertEqual(session.getSnapshot().notes, "keep me", "a reload keeps the unsaved draft");
    online = true;
    assertEqual(await session.flush(), true, "can be retried");
  }
  {
    const { session } = setup();
    await session.reload();
    session.addLine(draft("a", { specification: "7/1", quantity: "45" }));
    const earlier = {
      lines: [
        stored("a", { specification: "7/1", quantity: 30 }),
        stored("b", { quantity: 10 }),
      ],
      notes: "Foils",
    };
    session.copyFiche(earlier);
    session.copyFiche(earlier);
    assertEqual(
      session.getSnapshot().lines.map((line) => [line.productId, line.quantity]),
      [["a", "45"], ["b", "10"]],
      "copying adds what is missing and changes nothing else",
    );
    await session.flush();
  }
  {
    const all = Array.from({ length: 23 }, (_, index) =>
      describeVisit({ id: String(index), start: "" }),
    );
    const requests: number[][] = [];
    const { session } = setup({
      countEarlierFiches: async () => 14,
      loadVisits: async (_, { offset, limit }): Promise<FicheVisitPage> => {
        requests.push([offset, limit]);
        return {
          visits: all.slice(offset, offset + limit),
          hasMore: all.length > offset + limit,
        };
      },
    });
    assertEqual(ficheCount(session.getSnapshot()), null, "no count before loading");
    await session.reload();
    assertEqual(requests, [], "history waits until the fiche tab is opened");
    assertEqual(ficheCount(session.getSnapshot()), 14, "counts earlier fiches");
    session.addLine(draft("a"));
    assertEqual(ficheCount(session.getSnapshot()), 15, "and this one once filled in");
    await session.reloadVisits();
    await session.loadMoreVisits();
    await session.loadMoreVisits();
    await session.reloadVisits();
    assertEqual(requests, [[0, 10], [10, 10], [20, 10], [0, 23]], "pages, then refreshes all");
    assertEqual(session.getSnapshot().visits.length, 23, "keeps every loaded visit");
    await session.flush();
  }
}

async function run() {
  testDraft();
  testHistory();
  await testSession();
  console.log("fiche tests passed");
}

void run();
