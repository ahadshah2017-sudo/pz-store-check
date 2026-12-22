export type Severity = "problem" | "improve" | "confirm";
export interface Evidence { url: string; detail: string }
export interface Finding {
  id: string;
  /** problem: conflicts with a published Google rule. improve: weakens the listing. confirm: only the owner can tell. */
  severity: Severity;
  title: string;
  why: string;
  fix: string;
  evidence: Evidence[];
  affected?: number;
  outOf?: number;
  basis: "google_rule" | "good_practice";
  source?: { label: string; url: string };
  deadline?: string;
}
export interface Product {
  title: string; url: string; description: string; price: number | null; compareAt: number | null;
  prices: number[]; available: boolean | null; images: { url: string; width?: number; height?: number }[];
}
export interface Page { kind: string; url: string; status: number; text: string; html: string; linked: boolean; native?: boolean }
export interface ScanResult {
  store: string; platform: "shopify" | "woocommerce" | "other"; checkedAt: string; seconds: number;
  status: "completed" | "could_not_check"; reason?: string; reasonCode?: string;
  counts: { problem: number; improve: number; confirm: number };
  findings: Finding[]; passed: string[]; notChecked: string[];
  /** True for the paid report's fuller check. */
  deep?: boolean;
  /** True when the store has products this check did not read. */
  moreProducts?: boolean;
  coverage: { pages: number; products: number; images: number };
}
