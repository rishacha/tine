// A tag's colour, set on the tag's page (ADR 0087): `color:: <value>` on the page
// named like the tag. ONE reader for every surface a tag appears on — the inline
// `#tag` (render/inline.tsx), the sheet chip and the tags editor — so a tag can
// never disagree with itself, and there is no second colour source (no config
// file, no theme package, no per-view setting).
//
// The value is the vocabulary the block colour property already uses
// (blockColors.ts): a built-in name (`red`, `yellow`, …) or any CSS colour.
// A tag page that is not loaded, that has no file, or that carries no `color::`
// answers `undefined`: the tag renders in the default `--tag-color`, never an
// invented colour (honest degradation, ADR 0086/0087).
import { readPageProperty } from "./document";
import { navigationName } from "./pageIndex";
import { BLOCK_COLOR_SWATCH } from "./blockColors";

/** The tag's own page — the file's display name when the graph has one (this is
 *  where case folds and aliases resolve), else the tag text unchanged, which is
 *  the page the tag link itself opens. */
export function tagPageName(name: string): string {
  return navigationName(name.trim());
}

/** The CSS colour this tag renders in, or `undefined` when its page declares none. */
export function tagColor(name: string): string | undefined {
  const value = readPageProperty(tagPageName(name), "color")?.trim();
  if (!value) return undefined;
  return BLOCK_COLOR_SWATCH[value.toLowerCase()] ?? value;
}

/** The inline style that puts {@link tagColor} on a rendered tag. `.tag` and
 *  `.sheet-tag-chip` already read `--tine-tag-color` (app.css), so setting the
 *  variable is the whole mechanism. */
export function tagColorStyle(name: string): { "--tine-tag-color": string } | undefined {
  const color = tagColor(name);
  return color ? { "--tine-tag-color": color } : undefined;
}
