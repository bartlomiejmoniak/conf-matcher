/** The repo's data, bundled. The extension never fetches it, so it is as fresh as the release. */
import seriesDoc from '../../data/series.json';
import taxonomyDoc from '../../data/taxonomy.json';
import venuesDoc from '../../data/venues.json';
import type { Series, Taxonomy, Venue } from '../../src/lib/types';

export const venues = venuesDoc.venues as unknown as Venue[];
export const dataUpdated = venuesDoc.updated;
export const series = seriesDoc.series as Series[];
export const taxonomy = taxonomyDoc as unknown as Taxonomy;
