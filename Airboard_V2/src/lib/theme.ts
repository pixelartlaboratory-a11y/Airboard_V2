export const COLORS = {
  white: "#FFFFFF",
  card: "#D8D5CC",
  ink: "#171719",
  sand: "#A99A86",
  clay: "#756052",
  umber: "#474440",
  gold: "#E3D1A5",
} as const;

/** Colours handed out to connected cards (cycled). */
export const LINK_COLORS: string[] = [COLORS.gold, COLORS.sand, COLORS.clay, COLORS.umber];

const DARK = new Set<string>([COLORS.clay, COLORS.umber]);

export function isDark(color: string): boolean {
  return DARK.has(color);
}

/** Dark cards use the normal card colour for text. */
export function textColorFor(color: string): string {
  return isDark(color) ? COLORS.card : COLORS.ink;
}

export const CARD_W = 210;
export const CARD_H = 300;
export const MIN_H = 130;
export const MAX_H = 760;
export const BG_SCALE = 0.5;
export const BG_OPACITY = 0.8;
export const MIN_FONT = 11;
export const MAX_FONT = 44;
export const DEFAULT_FONT = 17;

/** the highlighter pen: green, because every card colour is warm (grey, gold, sand, clay, umber) */
export const MARK_LIGHT = "rgba(84, 184, 138, 0.5)";
/** on the dark card colours (clay, umber) the marker is a little brighter */
export const MARK_DARK = "rgba(110, 222, 168, 0.5)";
