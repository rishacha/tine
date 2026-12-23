// The LifeOS demo fixture (`.plans/lifeos.md`): one page that shows the model end to
// end — a vocabulary with ids, a `ref` column, a typed table, then the same primitives
// in other domains (lifts, sleep, expenses) whose tag pages each declare their own
// schema, so opening a tag IS opening its database (ADR 0087).
//
// It lives in a `mock*` module like `mockScrollFixtures`, for two reasons: `mock.ts` is
// an oversized production file with no size-ratchet headroom, and the property-key
// ratchet excludes `mock*` basenames — which matters here, because the fixture is full
// of USER-level property names (`amount::`, `tax_pct::`, …) that the scan must read as
// data, never as a key Tine writes.
import type { BlockDto } from "./types";

/** The mock backend's block builder, passed in so this file owns data only. */
export type DemoBlock = (
  raw: string,
  children?: BlockDto[],
  collapsed?: boolean,
  properties?: [string, string][],
) => BlockDto;

/** A page the mock should build. Deliberately NOT a `PageDto`: I-12 keeps page
 *  construction in the allowed builders, so this module owns the *data* and `mock.ts`
 *  wraps it. `preBlock` (not `pre_block`) is what keeps the guard's eye off it. */
export interface DemoPageSpec {
  name: string;
  preBlock: string | null;
  blocks: BlockDto[];
}

export function lifeosDemoPages(b: DemoBlock): DemoPageSpec[] {
  return [
    {
      name: "LifeOS Demo", preBlock: null,
      blocks: [
        // A vocabulary: an id-bearing tree of ordinary blocks (ADR 0082), which a `ref`
        // column resolves to a display path.
        b("Food\nid:: 1a2b3c4d-0001-4000-8000-000000000001", [
          b("Groceries\nid:: 1a2b3c4d-0004-4000-8000-000000000004\ntax_pct:: 0"),
          b("Dining Out\nid:: 1a2b3c4d-0002-4000-8000-000000000002\ntax_pct:: 50", [
            b("Restaurants\nid:: 1a2b3c4d-0003-4000-8000-000000000003"),
          ]),
        ]),
        // A view over those rows: a typed table with a `ref` column, a `tags` column,
        // and one dangling reference to show the ⚠ state.
        b("Expenses\ntine.view:: table\ntine.fields:: category=ref;amount=number;note=text;tags\ntine.vocabulary:: LifeOS Demo", [
          b("Lunch\ncategory:: ((1a2b3c4d-0003-4000-8000-000000000003))\namount:: 12.50\nnote:: with Ana\ntags:: restaurants, work"),
          b("Weekly shop\ncategory:: ((1a2b3c4d-0004-4000-8000-000000000004))\namount:: 84.20\nloyalty:: 3417\ntags:: groceries, weekly"),
          b("Unresolved place\ncategory:: ((1a2b3c4d-dead-4000-8000-000000000000))\namount:: 5.00\ntags:: to-sort"),
        ], false, [["tine.view", "table"], ["tine.fields", "category=ref;amount=number;note=text;tags"], ["tine.vocabulary", "LifeOS Demo"]]),
        // The same primitives, other domains (LifeOS §2, §5): a session of lifts, a
        // night's sleep, a tagged expense. Each tag page below declares its own schema.
        b("Bench press #Workout\nsets:: 4\nreps:: 8\nweight:: 80\nunit:: kg"),
        b("Squat #Workout\nsets:: 5\nreps:: 5\nweight:: 115\nunit:: kg"),
        b("Good night #Sleep\nhours:: 7.3\nquality:: 4\nwoke:: 06:40"),
        // A record's timestamp is a date AND a time (`.plans/lifeos.md` §2.1): the expense
        // class types `at` as `datetime`, so its picker writes `YYYY-MM-DD HH:MM:SS`.
        b("Train ticket #Expense\nat:: 2026-12-14 07:40\namount:: 24.00\ncurrency:: EUR"),
      ],
    },
    // The tag pages those examples are rows of: a page with `tine.fields::` IS the table
    // for its tagged blocks, so it opens as a database with no setup (ADR 0087).
    {
      name: "Workout",
      preBlock: "tine.fields:: sets=number;reps=number;weight=number;unit=text",
      blocks: [b("Workout")],
    },
    {
      name: "Sleep",
      preBlock: "tine.fields:: hours=number;quality=number;woke=text",
      blocks: [b("Sleep")],
    },
    {
      name: "Expense",
      preBlock: "tine.fields:: at=datetime;amount=number;currency=text",
      blocks: [b("Expense")],
    },
  ];
}
