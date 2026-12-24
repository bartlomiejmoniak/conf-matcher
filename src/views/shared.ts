import type { LoadedData } from '../lib/data';
import type { PaperProfile, VenueView } from '../lib/types';
import type { Work } from '../lib/work';
import type { CostInputs } from '../lib/costing';
import type { Follow, Watched } from '../lib/follows';

/** The props every view receives from App. */
export interface ViewProps {
  data: LoadedData;
  views: VenueView[];
  byId: Map<string, VenueView>;
  follows: Follow[];
  /** `follows` resolved against the index. */
  watched: Watched;
  work: Work;
  paper: PaperProfile;
  compare: string[];
  toggleFollow: (f: Follow) => void;
  toggleCompare: (id: string) => void;
  openDetail: (id: string) => void;
  openSeries: (id: string) => void;
  /** Where follows and papers are kept, for the pages that show them. */
  storedWhere: string;
  trackedCount: (id: string) => number;
  costs: Record<string, CostInputs>;
  setCost: (venueId: string, next: CostInputs) => void;
}

