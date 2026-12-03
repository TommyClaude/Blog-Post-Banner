// Locates the bundled font files and registers them with the server-side canvas.
import { createRequire } from 'node:module';
import path from 'node:path';
import { GlobalFonts } from '@napi-rs/canvas';
import { FONT_FAMILIES, FONT_WEIGHTS, fontInfo, fontPackagePath, nearestWeight, type FontFamilyInfo, type FontWeight } from '../../shared/fonts';

const require = createRequire(import.meta.url);
const packageDirs = new Map<string, string>();

function packageDir(info: FontFamilyInfo): string {
  let dir = packageDirs.get(info.pkg);
  if (!dir) {
    dir = path.dirname(require.resolve(`${info.pkg}/package.json`));
    packageDirs.set(info.pkg, dir);
  }
  return dir;
}

export function fontFilePath(info: FontFamilyInfo, weight: FontWeight): string {
  return path.join(packageDir(info), fontPackagePath(info, weight));
}

/** Resolve "/fonts/<slug>-<weight>.ttf" to a file on disk, or null for unknown names. */
export function fontFileForRoute(name: string): string | null {
  const m = /^([a-z0-9-]+)-(\d{3})\.ttf$/.exec(name);
  if (!m) return null;
  const info = FONT_FAMILIES.find((f) => f.slug === m[1]);
  const weight = Number(m[2]) as FontWeight;
  if (!info || !FONT_WEIGHTS.includes(weight)) return null;
  return fontFilePath(info, weight);
}

const aliases = new Map<string, string>();

/**
 * Canvas family alias for one weight of a family. Each weight is registered
 * under its own alias because the canvas library does not pick the right face
 * when several weights share one family name.
 */
export function canvasFontAlias(family: string, weight: number): string {
  const info = fontInfo(family);
  const w = nearestWeight(weight);
  const key = `${info.slug}-${w}`;
  let alias = aliases.get(key);
  if (!alias) {
    alias = `bb-${key}`;
    GlobalFonts.registerFromPath(fontFilePath(info, w), alias);
    aliases.set(key, alias);
  }
  return alias;
}

/** Every weight of the families named in `families` (unknown names fall back to the default family). */
export function fontFilesFor(families: Iterable<string>): string[] {
  const files = new Set<string>();
  for (const family of families) {
    const info = fontInfo(family);
    for (const w of FONT_WEIGHTS) files.add(fontFilePath(info, w));
  }
  return [...files];
}
