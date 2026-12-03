// The built-in YayCommerce style and its files, without a database.
import fs from 'node:fs';
import path from 'node:path';
import type { FileSource } from '../../server/src/render';
import { YAY_ASSETS, YAY_REFERENCES, yayCommerceConfig } from '../../server/src/seed/yaycommerce';

export const SEED_DIR = path.resolve('server/seed/yaycommerce');

export const yayConfig = yayCommerceConfig();

export const yayFiles: FileSource = {
  read(id) {
    const file = [...YAY_ASSETS, ...YAY_REFERENCES].find((f) => f.id === id);
    return file ? { data: fs.readFileSync(path.join(SEED_DIR, file.path)), mime: 'image/png' } : null;
  },
};

/** Artwork the size of a typical AI answer: a white card with a few details on a 480 x 460 board. */
export const SAMPLE_SVG =
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 480 460'>" +
  "<defs><filter id='s' x='-20%' y='-20%' width='140%' height='140%'><feDropShadow dx='0' dy='8' stdDeviation='10' flood-color='#0a2a66' flood-opacity='0.2'/></filter></defs>" +
  "<rect x='80' y='60' width='320' height='340' rx='20' fill='#ffffff' filter='url(#s)'/>" +
  "<rect x='110' y='100' width='160' height='16' rx='8' fill='#33415c'/>" +
  "<rect x='110' y='150' width='260' height='70' rx='12' fill='#f1f5ff' stroke='#0769fc' stroke-width='3'/>" +
  "<circle cx='60' cy='380' r='36' fill='#ffc233'/>" +
  "<text x='240' y='330' font-size='28' font-weight='700' text-anchor='middle' fill='#172b4d'>$79.99</text>" +
  '</svg>';
