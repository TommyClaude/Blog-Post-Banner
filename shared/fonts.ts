// Fonts that banners can use. The same TrueType files (from the @expo-google-fonts
// packages) are loaded by the browser and by the server renderer, so text measures
// identically on both sides.

export interface FontFamilyInfo {
  /** CSS family name stored in banner documents. */
  family: string;
  /** URL-safe key used by the /fonts route. */
  slug: string;
  /** npm package that ships the .ttf files. */
  pkg: string;
  /** File name prefix inside the package, e.g. "Poppins" in Poppins_600SemiBold.ttf. */
  prefix: string;
  /** hhea ascent / descent in em units; they place the baseline inside a line box. */
  ascent: number;
  descent: number;
  /** Whether the family covers Vietnamese diacritics. */
  vietnamese: boolean;
}

export const FONT_WEIGHTS = [400, 500, 600, 700, 800] as const;
export type FontWeight = (typeof FONT_WEIGHTS)[number];

const WEIGHT_DIRS: Record<FontWeight, string> = {
  400: '400Regular',
  500: '500Medium',
  600: '600SemiBold',
  700: '700Bold',
  800: '800ExtraBold',
};

export const WEIGHT_LABELS: Record<FontWeight, string> = {
  400: 'Thường (400)',
  500: 'Vừa (500)',
  600: 'Hơi đậm (600)',
  700: 'Đậm (700)',
  800: 'Rất đậm (800)',
};

export const FONT_FAMILIES: FontFamilyInfo[] = [
  { family: 'Poppins', slug: 'poppins', pkg: '@expo-google-fonts/poppins', prefix: 'Poppins', ascent: 1.05, descent: 0.35, vietnamese: false },
  { family: 'Inter', slug: 'inter', pkg: '@expo-google-fonts/inter', prefix: 'Inter', ascent: 0.96875, descent: 0.2412, vietnamese: true },
  { family: 'Montserrat', slug: 'montserrat', pkg: '@expo-google-fonts/montserrat', prefix: 'Montserrat', ascent: 0.968, descent: 0.251, vietnamese: true },
  { family: 'Be Vietnam Pro', slug: 'be-vietnam-pro', pkg: '@expo-google-fonts/be-vietnam-pro', prefix: 'BeVietnamPro', ascent: 1.0, descent: 0.265, vietnamese: true },
  { family: 'Playfair Display', slug: 'playfair-display', pkg: '@expo-google-fonts/playfair-display', prefix: 'PlayfairDisplay', ascent: 1.082, descent: 0.251, vietnamese: true },
];

export const DEFAULT_FONT_FAMILY = 'Poppins';

export function fontInfo(family: string): FontFamilyInfo {
  return FONT_FAMILIES.find((f) => f.family === family) ?? FONT_FAMILIES[0];
}

export function isKnownFont(family: string): boolean {
  return FONT_FAMILIES.some((f) => f.family === family);
}

/** Snap any numeric weight to the closest weight we ship. */
export function nearestWeight(weight: number): FontWeight {
  let best: FontWeight = 400;
  for (const w of FONT_WEIGHTS) {
    if (Math.abs(w - weight) < Math.abs(best - weight)) best = w;
  }
  return best;
}

/** Path of a font file relative to its package root. */
export function fontPackagePath(info: FontFamilyInfo, weight: FontWeight): string {
  const dir = WEIGHT_DIRS[weight];
  return `${dir}/${info.prefix}_${dir}.ttf`;
}

/** URL the browser loads a font from (served by the API server). */
export function fontUrl(family: string, weight: number): string {
  return `/fonts/${fontInfo(family).slug}-${nearestWeight(weight)}.ttf`;
}
