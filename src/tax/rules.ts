import { wholeLei } from './round.ts';

/**
 * Romanian tax rules by year, for what the owner declares (Interactive Brokers, eToro). XTB isn't covered.
 * A year that isn't here is "not known yet": no year ever borrows another's. The sample data has its own
 * copy of these figures (`roTax`), and a test keeps the two the same.
 */
export interface YearRules {
  /** Gains on shares, funds, options and CFDs, on the year's net gain per country */
  gainsRate: number;
  dividendRate: number;
  cryptoRate: number;
  /** A crypto sale gaining less than `perSale` lei is free, only while the year's crypto gains stay within `perYear` */
  cryptoExempt: { perSale: number; perYear: number };
  /** Carried losses: usable for this many years, up to this share of a year's net gain, oldest first */
  lossCarry: { years: number; share: number };
  /** CASS: gross minimum wage on 1 January; the steps are these multiples of it, `rate` of the step reached */
  cass: { minimumWage: number; multiples: number[]; rate: number };
  /** The last day to file the declaration for this year */
  declareBy: string;
  /** True when no official or first-hand source has confirmed the year's figures */
  secondary: boolean;
  sources: string[];
}

const financiarul = 'https://financiarul.ro/investitii/cum-se-impoziteaza-investitiile-in-2026-si-cand-se-aplica-retinerea/';
const intelligence =
  'https://financialintelligence.ro/ce-taxe-platesc-investitorii-in-2026-si-care-sunt-cele-mai-frecvente-greseli-fiscale-romulus-badea-camera-consultantilor-fiscali/';

const common = { cryptoExempt: { perSale: 200, perYear: 600 }, lossCarry: { years: 5, share: 0.7 } };
const cass = (minimumWage: number) => ({ minimumWage, multiples: [6, 12, 24], rate: 0.1 });

export const taxRules: Record<number, YearRules> = {
  2025: { ...common, gainsRate: 0.1, dividendRate: 0.1, cryptoRate: 0.1, cass: cass(4050), declareBy: '2026-05-25', secondary: false, sources: [financiarul, intelligence] },
  2026: { ...common, gainsRate: 0.16, dividendRate: 0.16, cryptoRate: 0.16, cass: cass(4050), declareBy: '2027-05-25', secondary: false, sources: [financiarul, intelligence] },
  // From the plan's secondary sources, 31 December 2026
  2027: { ...common, gainsRate: 0.16, dividendRate: 0.16, cryptoRate: 0.16, cass: cass(4325), declareBy: '2028-05-25', secondary: true, sources: [financiarul] },
};

export const rulesFor = (year: number): YearRules | null => taxRules[year] ?? null;

/** The most a country may keep of a dividend under its treaty with Romania. */
export const treatyRates: Record<string, number> = { US: 0.1, IE: 0.03, DE: 0.15, FR: 0.1, CH: 0.1 };

export const cassSteps = (r: YearRules) =>
  r.cass.multiples.map((m) => ({ multiple: m, from: m * r.cass.minimumWage, contribution: wholeLei(m * r.cass.minimumWage * r.cass.rate) }));
