import { For, Match, Show, Suspense, Switch, lazy, type JSX } from "solid-js";
import { t, type MessageId } from "../i18n";
import { BlockList } from "./BlockList";
import { SeenRemoved, SeenRows } from "../seen/SeenHeader";
import { FailureBoundary } from "./FailureBoundary";
import type { PageSeen } from "../seen/pageSeen";
import type { FeedPage } from "../document";
import { journalFace, setJournalFace, type JournalFace } from "../calendar/journalView";

// The calendar faces are their own lazy chunks (ADR 0091): loaded only when one is chosen,
// so an ordinary Outline view pulls in no calendar code. All three calendar faces read the
// graph-wide events — the Day face so it can draw the day's projections too (a due ⚑, a
// span, a record homed elsewhere), Week/Month for the whole period — so a day never
// disagrees with the week it sits in.
const JournalDayCalendar = lazy(() => import("../calendar/JournalDayCalendar").then((m) => ({ default: m.JournalDayCalendar })));
const JournalCalendar = lazy(() => import("../calendar/JournalCalendar").then((m) => ({ default: m.JournalCalendar })));

/** The faces a journal day page offers, in order. One place, so the toggle cannot disagree
 *  with the switch below about which faces exist. (The key is `message`, not `label`: a
 *  `label` property is a UI sink the localization ratchet reads as literal English.) */
const FACES: readonly { face: JournalFace; message: MessageId }[] = [
  { face: "outline", message: "journal-face-outline" },
  { face: "day", message: "journal-face-day" },
  { face: "week", message: "journal-face-week" },
  { face: "month", message: "journal-face-month" },
];

/** A page's body — its blocks — with the journal day faces (ADR 0091). For a single
 *  journal page the Outline (the file) and the calendars are faces of ONE block list: the
 *  toggle flips a session signal, and the calendar chunk loads only in a calendar face. A
 *  non-journal page, or a day in the journals feed, always renders the Outline — the faces
 *  are a single-day editing surface, not a feed. */
export function PageBody(props: { page: FeedPage; seen: PageSeen; isSingle: boolean; roots: () => readonly string[] }): JSX.Element {
  const canToggle = () => props.isSingle && props.page.kind === "journal";
  const face = (): JournalFace => (canToggle() ? journalFace() : "outline");
  return (
    <>
      <Show when={canToggle()}>
        <div class="journal-face" role="group" aria-label={t("journal-face-label")}>
          <For each={FACES}>
            {(item) => (
              <button
                type="button"
                class="journal-face-btn"
                classList={{ "journal-face-active": face() === item.face }}
                aria-pressed={face() === item.face}
                data-journal-face={item.face}
                onClick={() => setJournalFace(item.face)}
              >
                {t(item.message)}
              </button>
            )}
          </For>
        </div>
      </Show>
      <Switch fallback={<SeenRows seen={props.seen}><SeenRemoved first={null} /><BlockList ids={props.roots()} /></SeenRows>}>
        <Match when={face() === "day"}>
          <FailureBoundary region="The day calendar">
            <Suspense fallback={<div class="calendar-loading" />}>
              <JournalDayCalendar page={props.page} roots={props.roots} />
            </Suspense>
          </FailureBoundary>
        </Match>
        <Match when={face() !== "outline"}>
          <FailureBoundary region="The calendar">
            <Suspense fallback={<div class="calendar-loading" />}>
              <JournalCalendar page={props.page} face={() => (face() === "month" ? "month" : "week")} />
            </Suspense>
          </FailureBoundary>
        </Match>
      </Switch>
    </>
  );
}
