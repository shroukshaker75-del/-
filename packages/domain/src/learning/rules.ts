// ─── Feature 59: AI marketing rules ──────────────────────────────────────────
// Owner-defined rules that every AI agent inherits. Pure text/label checks the
// pipelines (creative generation, strategy evolution, experiment formulation)
// run their outputs through before persisting, plus a prompt-injection helper so
// the rules are visible to any LLM call.

export type RuleType = "FORBID" | "REQUIRE";

export interface MarketingRuleInput {
  type: RuleType;
  category: string;
  value: string;
  description?: string | null;
}

export interface RuleViolation {
  rule: MarketingRuleInput;
  type: RuleType;
  /** FORBID: the forbidden text found. REQUIRE: the required text missing. */
  detail: string;
}

const asWords = (value: string) => value.trim().split(/\s+/);

/** Case-insensitive, word-boundary-aware occurrence of every value token. */
function textHasValue(text: string, value: string): boolean {
  const t = text.toLowerCase();
  return asWords(value.toLowerCase()).every((word) => {
    const w = word.replace(/[^\w-]/g, "");
    if (!w) return true;
    return new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(t);
  });
}

/** FORBID any mention (phrase or label); REQUIRE an exact-phrase presence. */
export function checkTextAgainstRules(text: string, rules: MarketingRuleInput[]): RuleViolation[] {
  const violations: RuleViolation[] = [];
  const seen = new Set<string>();
  for (const rule of rules) {
    if (!rule.value) continue;
    const key = `${rule.type}:${rule.category}:${rule.value.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (rule.type === "FORBID") {
      if (textHasValue(text, rule.value)) {
        violations.push({ rule, type: rule.type, detail: `Forbidden "${rule.value}" appears in the output.` });
      }
    } else {
      if (!textHasValue(text, rule.value)) {
        violations.push({ rule, type: rule.type, detail: `Required "${rule.value}" is missing from the output.` });
      }
    }
  }
  return violations;
}

/** Convenience: does the full pipeline comply? */
export function compliesWithRules(text: string, rules: MarketingRuleInput[]): boolean {
  return checkTextAgainstRules(text, rules).length === 0;
}

/** Compact prompt block so rules shape any LLM call, not just the checker. */
export function renderRulesForPrompt(rules: MarketingRuleInput[], heading = "MARKETING RULES (must obey)"): string {
  const enabled = rules.filter((r) => r.value);
  if (enabled.length === 0) return "";
  const lines: string[] = [`## ${heading}`];
  for (const r of enabled) {
    const verb = r.type === "FORBID" ? "Never use/include" : "Always include/require";
    lines.push(`- ${verb} "${r.value}" (${r.category})${r.description ? ` — ${r.description}` : ""}`);
  }
  return lines.join("\n");
}