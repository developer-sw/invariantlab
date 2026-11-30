import { selectMode } from './core.mjs';

export const cases={
 exact:{text:'Twenty valid users request the same initially empty capacity-one booking slot at once. No external failures. Exactly one reservation must commit, exactly one response must report success, remaining capacity must be zero, the committed slot must match the requested slot, and the committed user must match the successful user.',expected:'READY'},
 ambiguous:{text:'Twenty users try to reserve the same slot at once. Only one may successfully reserve it.',expected:'NEEDS_CLARIFICATION'},
 unsupported:{text:'For payment retries verify exactly one ledger debit.',expected:'UNSUPPORTED'}
};
cases.exact_document = cases.exact;
Object.freeze(cases);
for (const fixture of Object.values(cases)) Object.freeze(fixture);
const instruction=`Convert the following requirement into a candidate JSON test specification. Only support initially empty capacity-one booking with exactly one successful commit. If exactly one is not explicitly required, return NEEDS_CLARIFICATION. Other business domains: UNSUPPORTED. For blocked status use parallelRequests 0 and empty assertions. For READY extract only explicit requirements; do not invent conditions. Fields: COMMITTED, SUCCESSES, REMAINING, SLOT_MATCH, WINNER_MATCH. Operators: EQ, LE, GE. Values are strings containing integers or true/false. Do not emit SQL or code. Requirement:\n`;
export function prepareCase(id, requested, consent) {
  if (!Object.hasOwn(cases, id)) throw new Error('Select a supported synthetic case.');
  if (id === 'exact_document' && requested !== 'HYBRID') {
    throw new Error('Select Hybrid for the document capability test.');
  }
  const mode = selectMode({ classification:'PUBLIC_SYNTHETIC', consent, requested });
  const sample = cases[id].text;
  if (id === 'exact_document') {
    const content = [{ text:instruction }, { inlineData:{ mimeType:'text/plain', data:btoa(sample) } }];
    return { mode, content };
  }
  return { mode, content: instruction + sample };
}
