/** One entry per demo. The home page and the page headers read from this list. */
export interface Demo {
  slug: string;
  name: string;
  /** What you can do on the page, in one line. */
  line: string;
  /** The repository the demo is built from. */
  repo: string;
  /** Picture on the home page, from public/cards/. */
  card: string;
  cardAlt: string;
}

export const DEMOS: Demo[] = [
  {
    slug: 'umbra',
    name: 'umbra',
    line: 'Pick an eclipse and a place on the map and get the contact times to the second.',
    repo: 'https://github.com/not0aag/umbra',
    card: 'cards/umbra.svg',
    cardAlt: 'Path of a solar eclipse across a world map',
  },
  {
    slug: 'everything-is-fine',
    name: 'everything-is-fine',
    line: 'Switch on a bug in a five-node Raft cluster, replay a seed full of crashes and partitions, and watch the checker catch it.',
    repo: 'https://github.com/not0aag/everything-is-fine',
    card: 'cards/everything-is-fine.svg',
    cardAlt: 'Five Raft nodes in a ring, n0 and n1 both leaders of term 2, with a partition between them',
  },
  {
    slug: 'missed-it',
    name: 'missed-it',
    line: 'Plan a bus trip in Chattanooga, then ride it 2,000 times through simulated late buses.',
    repo: 'https://github.com/not0aag/missed-it',
    card: 'cards/missed-it.png',
    cardAlt: 'Chattanooga bus routes with two plans for the same trip drawn on top',
  },
  {
    slug: 'caustics',
    name: 'caustics',
    line: 'Draw a picture and get the acrylic surface that focuses sunlight into it.',
    repo: 'https://github.com/not0aag/caustics',
    card: 'cards/caustics.svg',
    cardAlt: 'Curvature map of the Saturn slab map beside the picture of Saturn its light casts on a wall',
  },
  {
    slug: 'deja-view',
    name: 'deja-view',
    line: 'Give it two photos and it finds whether one is a crop or edited copy of the other.',
    repo: 'https://github.com/not0aag/deja-view',
    card: 'cards/deja-view.svg',
    cardAlt: 'A photo and its cropped copy, matching corners joined by lines',
  },
];

export function demo(slug: string): Demo {
  const d = DEMOS.find((x) => x.slug === slug);
  if (!d) throw new Error(`no demo called ${slug}`);
  return d;
}
