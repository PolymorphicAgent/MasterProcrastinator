// Shared by the bugs-b01 .. bugs-b11, bugs-o2 and bugs-o3 specs (the bugs1 part of v1.1.0).

import fs from 'node:fs';
import { withCurrentVersion } from '../../helpers/classic-version.js';

/** A fixture from tests/fixtures/ (data, never code): `{ local, files }` for seed(), or an export file. */
export const fixture = (name) => withCurrentVersion(JSON.parse(fs.readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), 'utf8'))); // a known user's lastLoadedVersion is classic's current VERSION

/** The raw bytes of a fixture (for setInputFiles). */
export const fixtureBuffer = (name) => fs.readFileSync(new URL(`../../fixtures/${name}`, import.meta.url));

export { tap } from './mobile-click.js'; // B26's workaround on the mobile project lives in one place

/** Let pending work, and any error it throws, arrive. */
export const settle = (page, ms = 300) => page.evaluate((t) => new Promise((r) => setTimeout(r, t)), ms);

/** A valid 1x1 PNG. */
export const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
