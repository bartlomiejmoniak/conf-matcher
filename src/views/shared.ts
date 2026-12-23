import type { LoadedData } from '../lib/data';
import type { PaperProfile, TrackedPaper, VenueView } from '../lib/types';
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
  papers: Record<string, TrackedPaper[]>;
  paper: PaperProfile;
  compare: string[];
  toggleFollow: (f: Follow) => void;
  toggleCompare: (id: string) => void;
  openDetail: (id: string) => void;
  openSeries: (id: string) => void;
  trackedCount: (id: string) => number;
  costs: Record<string, CostInputs>;
  setCost: (venueId: string, next: CostInputs) => void;
}

