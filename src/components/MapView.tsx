import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount, type JSX } from "solid-js";
import { t } from "../i18n";
import { OSM_ATTRIBUTION_URL, formatGeoPoint, osmPageUrl, tileRect, type GeoPoint, type MapTile } from "../map/geo";
import { VIEW_ZOOM, clampViewZoom, fitView, pointAtOffset, screenOffset } from "../map/viewport";
import { searchPlaces, type PlaceResult } from "../map/search";
import { newResizeObserver } from "../windowRealm";
import { ExternalLink } from "./ExternalLink";
import "./mapView.css";

/** One place a map view draws: where it is, what to call it, and the record it belongs to so a
 *  click can go there. `label` and `detail` are the record's own words, never inferred. */
export interface MapPin {
  /** The block (or page) this pin belongs to; the click target. */
  id: string;
  point: GeoPoint;
  label?: string | null;
  detail?: string | null;
}

/** Where a pane is looking: its centre and zoom. Kept as one value so a drag, a zoom and a search
 *  each move the whole view rather than half of it. */
interface ViewState {
  center: GeoPoint;
  zoom: number;
}

/** A place a few degrees off southern India, used when a pane has no pins and no centre: an empty
 *  map still has to look at somewhere rather than at NaN. */
const FALLBACK_CENTER: GeoPoint = { lat: 12.9716, lng: 77.5946 };

/** The label a pin shows: its own words, else its coordinates. Never the record's raw id. */
function pinTitle(pin: MapPin): string {
  const coords = formatGeoPoint(pin.point);
  const name = pin.label?.trim();
  const detail = pin.detail?.trim();
  if (name && detail) return `${name} · ${detail} · ${coords}`;
  if (name) return `${name} · ${coords}`;
  if (detail) return `${detail} · ${coords}`;
  return coords;
}

/** The interactive map surface (ADR 0102): a pane of OpenStreetMap tiles the reader can pan, zoom,
 *  search and drop a pin on, with every place from the record drawn as a clickable marker. It is
 *  the same tiles and the same projection as the read-only square (`map/geo.ts`), scaled up to a
 *  pane — no map library, no key, no script — so the view needs nothing installed to work, and a
 *  reader can always open the same view on openstreetmap.org.
 *
 *  Two honest states, never a lie: tiles that do not arrive turn the pane into a stated fallback
 *  (the centre's coordinates and the link out) rather than a blank grid; and a failed search says
 *  so, so "no places found" and "could not ask" never look the same. */
export function MapView(props: {
  pins?: readonly MapPin[];
  /** The place to look at first; without one the pane frames every pin, else falls back. */
  center?: GeoPoint | null;
  zoom?: number;
  /** The pane's height in px. */
  height?: number;
  /** Offer the place-search box. */
  searchable?: boolean;
  /** Let the reader choose a place by clicking the map or a search result. */
  pickable?: boolean;
  /** A chosen place (a click, or a picked search result), with the name a search gave it. */
  onPick?: (point: GeoPoint, label?: string) => void;
  /** A pin was activated: open its record. */
  onOpen?: (pin: MapPin) => void;
}): JSX.Element {
  const pins = (): readonly MapPin[] => props.pins ?? [];
  /** The pane's size, MEASURED for the tile math. The measured height is never written back to the
   *  element: `* { box-sizing: border-box }` and the pane's 1px border mean the content box is 2px
   *  shorter than the box it sits in, so feeding the measurement back as the element's own height
   *  shrinks it 2px per frame and re-fires the observer — an endless loop the browser reports as
   *  "ResizeObserver loop completed with undelivered notifications". The height comes from
   *  `props.height` (through `--map-height`) or the stylesheet's default instead; the observer only
   *  READS. */
  const [box, setBox] = createSignal({ width: 0, height: 0 });
  const width = (): number => box().width || 640;
  const height = (): number => props.height ?? (box().height || 420);
  /** The pane's own height, as the one thing that may size the element (never a measurement). */
  const paneStyle = (): JSX.CSSProperties => (props.height ? { "--map-height": `${props.height}px` } : {});

  const initial = createMemo<ViewState | null>(() => {
    if (props.center) return { center: props.center, zoom: props.zoom ?? 13 };
    return fitView(pins().map((pin) => pin.point), width(), height());
  });
  const [center, setCenter] = createSignal<GeoPoint>(initial()?.center ?? FALLBACK_CENTER);
  const [zoom, setZoomSignal] = createSignal<number>(clampViewZoom(initial()?.zoom ?? props.zoom ?? VIEW_ZOOM));
  /** Set once the reader moves the view: the framing below then stops overriding their choice. */
  const [framedByUser, setFramedByUser] = createSignal(false);
  // The pane's real size arrives a frame after mount (and again on any resize), and a fit computed
  // for the 640×420 fallback would open the map at the wrong zoom — so keep re-framing until the
  // reader takes over. This is the ONE place the view is chosen for them.
  createEffect(() => {
    const next = initial();
    if (!next || framedByUser()) return;
    setCenter(next.center);
    setZoomSignal(clampViewZoom(next.zoom));
  });
  /** A chosen-but-not-yet-written place (a click, or a picked search result), drawn distinctly. */
  const [candidate, setCandidate] = createSignal<GeoPoint | null>(null);
  const [offline, setOffline] = createSignal(false);

  let surface: HTMLDivElement | undefined;
  onMount(() => {
    if (!surface) return;
    // Update only when the size actually changed, so a spurious observer callback (jsdom, a
    // fractional reflow) never starts a render chain of its own.
    const measure = (): void => {
      if (!surface) return;
      const next = { width: surface.clientWidth, height: surface.clientHeight };
      setBox((prev) => (prev.width === next.width && prev.height === next.height ? prev : next));
    };
    measure();
    const observer = newResizeObserver(surface, measure);
    observer?.observe(surface);
    onCleanup(() => observer?.disconnect());
  });

  const plan = createMemo(() => tileRect(center(), width(), height(), zoom()));
  /** The tiles by their own identity (`z/x/y`). `<For>` keys by value, so a pan MOVES the same
   *  `<img>` and only the ones that scrolled off are created/destroyed — feeding it fresh objects
   *  every frame instead tore down and reloaded all nine tiles per frame, which both flickered and
   *  let the visible map lag behind the centre the click was measured against. */
  const tileIndex = createMemo(() => {
    const index = new Map<string, MapTile>();
    for (const tile of plan().tiles) index.set(`${tile.z}/${tile.x}/${tile.y}`, tile);
    return index;
  });
  const tileKeys = createMemo(() => [...tileIndex().keys()]);
  const setZoom = (next: number): void => {
    setFramedByUser(true);
    setZoomSignal(clampViewZoom(next));
  };

  // ---- search -------------------------------------------------------------
  const [query, setQuery] = createSignal("");
  const [results, setResults] = createSignal<readonly PlaceResult[] | null>(null);
  const [searchFailed, setSearchFailed] = createSignal(false);
  let searchToken = 0;
  const runSearch = async (): Promise<void> => {
    const text = query().trim();
    if (!text) return;
    const token = ++searchToken;
    setSearchFailed(false);
    try {
      const found = await searchPlaces(text);
      if (token === searchToken) setResults(found);
    } catch {
      if (token === searchToken) {
        setSearchFailed(true);
        setResults([]);
      }
    }
  };
  /** Go to a found place: frame it, mark it as the chosen place, and report it when pickable. */
  const gotoPlace = (result: PlaceResult): void => {
    setFramedByUser(true);
    setCenter(result.point);
    setZoom(Math.max(zoom(), 13));
    setCandidate(result.point);
    setResults(null);
    setQuery("");
    if (props.pickable) props.onPick?.(result.point, result.name);
  };

  // ---- pan / pick ---------------------------------------------------------
  const [drag, setDrag] = createSignal<{ pointerId: number; startX: number; startY: number; center: GeoPoint; moved: boolean; pinId: string | null } | null>(null);
  /** A press that became a drag must not also count as a click on the pin it started on. */
  let suppressPinClick = false;
  const onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    // A press on a pin may still become a PAN, so it is not swallowed here — it is remembered, and
    // only a press that does NOT move is treated as a click on that pin (the pin's own click).
    const pin = (e.target as Element | null)?.closest?.("[data-map-pin]") as HTMLElement | null;
    suppressPinClick = false;
    setDrag({ pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, center: center(), moved: false, pinId: pin?.dataset.mapPinId ?? null });
  };
  const onPointerMove = (e: PointerEvent): void => {
    const d = drag();
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.abs(dx) <= 3 && Math.abs(dy) <= 3) return;
    if (!d.moved) {
      setDrag({ ...d, moved: true });
      suppressPinClick = true;
      // Capture only once a real drag begins, so a plain click on a pin still reaches the pin.
      if (surface && typeof surface.setPointerCapture === "function") surface.setPointerCapture(e.pointerId);
    }
    setFramedByUser(true);
    setCenter(pointAtOffset(d.center, { left: width() / 2 - dx, top: height() / 2 - dy }, zoom(), width(), height()));
  };
  const onPointerUp = (e: PointerEvent): void => {
    const d = drag();
    if (!d || d.pointerId !== e.pointerId) return;
    setDrag(null);
    if (d.moved || d.pinId || !props.pickable) return;
    const rect = surface?.getBoundingClientRect();
    if (!rect) return;
    // A click's coordinates are viewport px; the pane's own math (and its tiles) are layout px. With
    // no scale the two are identical; under any ancestor scale they are not, and dividing by the
    // ratio is what keeps a click on a place's pixels from landing on its neighbour. A rect with no
    // size (a surface that is not laid out yet) leaves the ratio at 1.
    const scale = rect.width > 0 && width() > 0 ? rect.width / width() : 1;
    const point = pointAtOffset(
      center(),
      { left: (e.clientX - rect.left) / scale, top: (e.clientY - rect.top) / scale },
      zoom(),
      width(),
      height(),
    );
    setFramedByUser(true);
    setCandidate(point);
    props.onPick?.(point);
  };

  const within = (offset: { left: number; top: number }): boolean =>
    offset.left >= -64 && offset.left <= width() + 64 && offset.top >= -64 && offset.top <= height() + 64;
  const visiblePins = createMemo(() =>
    pins()
      .map((pin) => ({ pin, offset: screenOffset(center(), pin.point, zoom(), width(), height()) }))
      .filter((entry) => within(entry.offset)),
  );
  const candidateOffset = createMemo(() => (candidate() ? screenOffset(center(), candidate()!, zoom(), width(), height()) : null));

  return (
    <div
      class="map-view"
      classList={{ "map-view-offline": offline() }}
      style={paneStyle()}
      data-map-view
    >
      <div
        class="map-view-surface"
        ref={surface}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
      >
        <Show
          when={!offline()}
          fallback={
            <ExternalLink class="map-view-fallback" dest={osmPageUrl(center(), zoom())}>
              <span class="map-view-fallback-note">{t("render-map-tiles-unavailable")}</span>
              <span class="map-view-fallback-point">{formatGeoPoint(center())}</span>
              <span class="map-view-fallback-open">{t("render-map-open-in-openstreetmap")}</span>
            </ExternalLink>
          }
        >
          <div class="map-view-tiles">
            <For each={tileKeys()}>
              {(key) => {
                const tile = () => tileIndex().get(key);
                return (
                  <Show when={tile()}>
                    {(found) => (
                      <img
                        class="map-view-tile"
                        src={found().url}
                        alt=""
                        draggable={false}
                        loading="lazy"
                        decoding="async"
                        style={{ left: `${found().left}px`, top: `${found().top}px` }}
                        onError={() => setOffline(true)}
                      />
                    )}
                  </Show>
                );
              }}
            </For>
          </div>
        </Show>

        <For each={visiblePins()}>
          {(entry) => (
            <button
              type="button"
              class="map-view-pin"
              data-map-pin
              data-map-pin-id={entry.pin.id}
              title={pinTitle(entry.pin)}
              aria-label={pinTitle(entry.pin)}
              style={{ left: `${entry.offset.left}px`, top: `${entry.offset.top}px` }}
              onClick={(e) => {
                e.stopPropagation();
                // A drag that began on this pin already panned the map; it is not a click.
                if (suppressPinClick) {
                  suppressPinClick = false;
                  return;
                }
                props.onOpen?.(entry.pin);
              }}
            >
              <span class="map-view-pin-dot" aria-hidden="true" />
            </button>
          )}
        </For>

        <Show when={candidateOffset()}>
          {(offset) => (
            <span
              class="map-view-candidate"
              data-map-candidate
              title={formatGeoPoint(candidate()!)}
              style={{ left: `${offset().left}px`, top: `${offset().top}px` }}
              aria-hidden="true"
            />
          )}
        </Show>
      </div>

      <div class="map-view-controls">
        <button type="button" class="map-view-zoom" aria-label={t("render-map-view-zoom-in")} title={t("render-map-view-zoom-in")} onClick={() => setZoom(zoom() + 1)}>+</button>
        <button type="button" class="map-view-zoom" aria-label={t("render-map-view-zoom-out")} title={t("render-map-view-zoom-out")} onClick={() => setZoom(zoom() - 1)}>−</button>
      </div>

      <Show when={props.searchable}>
        <div class="map-view-search">
          <form
            class="map-view-search-form"
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch();
            }}
          >
            <input
              type="search"
              class="map-view-search-input"
              placeholder={t("render-map-view-search-placeholder")}
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
            />
          </form>
          <Show when={searchFailed()}>
            <div class="map-view-search-note map-view-search-error">{t("render-map-view-search-failed")}</div>
          </Show>
          <Show when={results()}>
            {(found) => (
              <ul class="map-view-results" data-map-results>
                <Show when={found().length > 0} fallback={<li class="map-view-search-note">{t("render-map-view-no-results")}</li>}>
                  <For each={found()}>
                    {(result) => (
                      <li>
                        <button type="button" class="map-view-result" onClick={() => gotoPlace(result)}>
                          <span class="map-view-result-name">{result.name}</span>
                          <span class="map-view-result-address">{result.address}</span>
                        </button>
                      </li>
                    )}
                  </For>
                </Show>
              </ul>
            )}
          </Show>
        </div>
      </Show>

      <Show when={props.pickable && candidate()}>
        <div class="map-view-pick" data-map-pick>
          <span class="map-view-pick-point">{formatGeoPoint(candidate()!)}</span>
          <span class="map-view-pick-hint">{t("render-map-view-pick-hint")}</span>
        </div>
      </Show>

      <ExternalLink class="map-view-attribution" dest={OSM_ATTRIBUTION_URL}>
        {t("render-map-attribution")}
      </ExternalLink>
    </div>
  );
}

