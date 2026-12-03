// English translations, keyed by the Vietnamese text. Each part of the interface keeps its own list.
import { ADMIN } from './admin';
import { COMMON } from './common';
import { EDITOR } from './editor';
import { STYLES } from './styles';

export const EN: Record<string, string> = { ...COMMON, ...EDITOR, ...STYLES, ...ADMIN };
