import { For, Show, createSignal, type JSX } from "solid-js";
import { t } from "../i18n";
import { OSM_ATTRIBUTION_URL, formatGeoPoint, osmPageUrl, tileSquare, type GeoPoint } from "../map/geo";
import { ExternalLink } from "./ExternalLink";
import "./mapSquare.css";

/** The embedded map square (ADR 0098): the tiles around one place, that place marked at
 *  the centre, and the attribution the tile server's policy asks for. It is drawn from
 *  `<img>` tiles — no map library, no key, no script — so a graph needs nothing installed
 *  to read a location, and a reader can always open the same place on openstreetmap.org.
 *
 *  Two honest states, never a lie: a tile that does not arrive (offline, a blocked
 *  network, a refusing server) turns the whole square into a stated fallback — the
 *  coordinates, a note, and the link out — rather than a blank rectangle with a marker on
 *  it. The square takes no pointer events unless it is asked to (`interactive`), so a
 *  hover card never steals the pointer from the value under it. */
export function MapSquare(props: {
  point: GeoPoint;
  /** The words the value carried (`… @ Mysuru Palace`), shown as the square's title. */
  label?: string | null;
  /** The square's edge, in px. Default 180 — a card; the macro asks for 240. */
  size?: number;
  zoom?: number;
  /** Let the square take the pointer (a macro embed); off for a preview card. */
  interactive?: boolean;
}): JSX.Element {
  const size = (): number => props.size ?? 180;
  const plan = () => tileSquare(props.point, size(), props.zoom ?? (size() <= 140 ? 14 : 15));
  /** A tile that failed says the network cannot be read — once is enough, the tiles of
   *  one square are always the same server. */
  const [offline, setOffline] = createSignal(false);
  const title = (): string => (props.label ? `${props.label} · ${formatGeoPoint(props.point)}` : formatGeoPoint(props.point));
  return (
    <div
      class="map-square"
      classList={{ "map-square-interactive": props.interactive === true, "map-square-offline": offline() }}
      style={{ "--map-size": `${size()}px` }}
      title={title()}
      data-map-square={formatGeoPoint(props.point)}
      data-map-zoom={plan().zoom}
    >
      <Show
        when={!offline()}
        fallback={
          <ExternalLink class="map-square-fallback" dest={osmPageUrl(props.point, plan().zoom)}>
            <span class="map-square-fallback-note">{t("render-map-tiles-unavailable")}</span>
            <span class="map-square-fallback-point">{title()}</span>
            <span class="map-square-fallback-open">{t("render-map-open-in-openstreetmap")}</span>
          </ExternalLink>
        }
      >
        <div class="map-square-tiles">
          <For each={plan().tiles}>
            {(tile) => (
              <img
                class="map-square-tile"
                src={tile.url}
                alt=""
                draggable={false}
                loading="lazy"
                decoding="async"
                style={{ left: `${tile.left}px`, top: `${tile.top}px` }}
                onError={() => setOffline(true)}
              />
            )}
          </For>
        </div>
        <span class="map-square-marker" aria-hidden="true" />
      </Show>
      {/* Both outbound links go through the app's ONE door for graph-authored hrefs (I-22): the
          click opens natively and a refusal is shown, while the href stays for copying. The
          attribution is wrapped — layout-neutrally — so a pointer resting on it does not leave
          the value that asked for the square and close the card. */}
      <span onPointerDown={(event) => event.stopPropagation()}>
        <ExternalLink class="map-square-attribution" dest={OSM_ATTRIBUTION_URL}>
          {t("render-map-attribution")}
        </ExternalLink>
      </span>
    </div>
  );
}
