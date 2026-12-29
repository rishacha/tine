// A reference must REACH its record — including one the page's current view cannot draw. A sheet
// table renders a row's own cells and nothing of that row's children, so a booking's ticket is
// loaded and still undrawable in the outline. `openPageAtBlock` (what a `((id))`, a cell that shows
// a property of the record, and every "go to block" action call) used to poll for a block that could
// never appear and then give up silently — "clicking the value did nothing". It now zooms to it,
// the one way left to show a block the view does not draw, and the route remembers it.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { mainPaneRouter, resetTabsToJournals } from "../router";
import { resetStore } from "../document";
import { setDoc } from "../document/model";
import { PageView } from "./Page";

afterEach(() => {
  vi.restoreAllMocks();
  resetStore();
  resetTabsToJournals();
  document.body.replaceChildren();
});

function mountTrip(): { host: HTMLElement; dispose: () => void } {
  setDoc({
    byId: {
      trip: { id: "trip", raw: "South India\ntine.view:: table", collapsed: false, parent: null, page: "Trip", children: ["booking"] },
      booking: { id: "booking", raw: "BLR → IXE\nconfirmation:: ((ticket))", collapsed: false, parent: "trip", page: "Trip", children: ["ticket"] },
      ticket: { id: "ticket", raw: "PNR X8T2K\ntags:: ticket\nconfirmation:: PNR X8T2K", collapsed: false, parent: "booking", page: "Trip", children: [] },
    },
    pages: [{ name: "Trip", kind: "page", title: "Trip", preBlock: null, roots: ["trip"], format: "md", readOnly: false, guide: false }],
    feed: ["Trip"],
    loaded: true,
  });
  mainPaneRouter.replaceActiveRoute({ kind: "page", name: "Trip", pageKind: "page" });
  const pane = document.createElement("div");
  pane.dataset.paneId = "main";
  const host = document.createElement("div");
  host.className = "main-content";
  pane.append(host);
  document.body.append(pane);
  return { host, dispose: render(() => <PageView />, host) };
}

it("reaches a block a table row hides, by zooming to it", async () => {
  const { host, dispose } = mountTrip();
  try {
    // The table draws the booking as a row; the ticket is nowhere on the page.
    await vi.waitFor(() => expect(host.querySelector(".sheet-table")).not.toBeNull());
    expect(host.querySelector('[data-block-id="ticket"]')).toBeNull();
    mainPaneRouter.openPageAtBlock({ name: "Trip", pageKind: "page", block: "ticket" });
    // Reached: the block opens as its own view, and the route keeps it, so Back returns to the table.
    await vi.waitFor(() => expect(mainPaneRouter.route()).toMatchObject({ block: "ticket" }));
    await vi.waitFor(() => expect(host.querySelector('[data-block-id="ticket"]')).not.toBeNull());
  } finally {
    dispose();
  }
});
