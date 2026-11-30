package lab.invariant;
import java.util.*;

/** Offline bounded DSL prototype. No HTTP, DB, or AI calls. */
public class InvariantDslSpike {
    enum Field { COMMITTED, SUCCESSES, REMAINING, SLOT_MATCH, WINNER_MATCH;
        boolean bool() { return this == SLOT_MATCH || this == WINNER_MATCH; }
    }
    enum Op { EQ, LE, GE }
    enum Fact { EMPTY_SLOT, ALL_REQUESTS_VALID, NO_EXTERNAL_FAILURE }
    enum Verdict { PASS, FAIL, NOT_APPLICABLE }
    enum Policy { EXACTLY_ONE, AT_MOST_ONE }
    static final Set<Fact> REQUIRED = Set.of(Fact.values());
    record Outcome(int committed, int successes, int remaining, boolean slotMatch, boolean winnerMatch) {
        int value(Field f) { return switch(f) {
            case COMMITTED -> committed; case SUCCESSES -> successes; case REMAINING -> remaining;
            case SLOT_MATCH -> slotMatch ? 1 : 0; case WINNER_MATCH -> winnerMatch ? 1 : 0;
        }; }
    }
    record Clause(Field field, Op op, int value) {
        boolean matches(Outcome o) { int actual = o.value(field); return switch(op) {
            case EQ -> actual == value; case LE -> actual <= value; case GE -> actual >= value;
        }; }
    }
    record Spec(int parallelRequests, Set<Fact> requires, List<Clause> clauses) {
        Spec { requires = Set.copyOf(requires); clauses = List.copyOf(clauses); }
        Verdict evaluate(Outcome outcome, Set<Fact> observedFacts) {
            if (!observedFacts.containsAll(requires)) return Verdict.NOT_APPLICABLE;
            return clauses.stream().allMatch(c -> c.matches(outcome)) ? Verdict.PASS : Verdict.FAIL;
        }
    }
    static void require(boolean condition, String error) { if (!condition) throw new IllegalArgumentException(error); }
    static int integer(String s) { require(s.matches("0|[1-9][0-9]{0,2}"), "invalid unsigned integer: " + s); return Integer.parseInt(s); }
    static Spec parse(String raw) {
        require(raw != null && raw.length() <= 4096, "input too large or missing");
        Map<String, String> metadata = new HashMap<>();
        List<Clause> clauses = new ArrayList<>(); Set<Field> fields = EnumSet.noneOf(Field.class);
        for (String line : raw.lines().toList()) {
            if (line.isBlank()) continue;
            String[] kv = line.split("=", 2); require(kv.length == 2, "expected key=value");
            String key = kv[0].strip(), val = kv[1].strip();
            if (key.equals("assert")) {
                String[] tokens = val.split(" +"); require(tokens.length == 3, "expected FIELD OP VALUE");
                Field f = Field.valueOf(tokens[0]); Op op = Op.valueOf(tokens[1]);
                require(fields.add(f), "duplicate assertion: " + f);
                int v;
                if (f.bool()) {
                    require(op == Op.EQ && (tokens[2].equals("true") || tokens[2].equals("false")), "invalid boolean assertion");
                    v = tokens[2].equals("true") ? 1 : 0;
                } else {
                    v = integer(tokens[2]); require(v <= 100, "threshold out of range");
                }
                clauses.add(new Clause(f, op, v));
            } else {
                require(Set.of("version", "scenario", "parallelRequests", "requires").contains(key), "unknown key: " + key);
                require(metadata.putIfAbsent(key, val) == null, "duplicate key: " + key);
            }
        }
        require(metadata.keySet().equals(Set.of("version", "scenario", "parallelRequests", "requires")), "required metadata missing");
        require("1".equals(metadata.get("version")), "unsupported version");
        require("BOOKING".equals(metadata.get("scenario")), "unsupported scenario");
        int parallel = integer(metadata.get("parallelRequests")); require(parallel >= 2 && parallel <= 100, "parallel requests out of range");
        Set<Fact> facts = EnumSet.noneOf(Fact.class);
        for (String token : metadata.get("requires").split(",", -1)) require(facts.add(Fact.valueOf(token.strip())), "duplicate fact");
        require(facts.equals(REQUIRED), "required scenario facts missing");
        require(!clauses.isEmpty(), "empty assertions");
        return new Spec(parallel, facts, clauses);
    }
    // Reference is separately defined by a human, not by the candidate DSL or AI.
    // EXACTLY_ONE requires one committed row and one success, capacity consumed, matching identities.
    // AT_MOST_ONE permits zero committed rows iff no success and capacity remains; identity flags
    // are vacuously true in our zero-row abstraction. It is a different approved business policy.
    static boolean reference(Policy p, Outcome o) {
        if (o.committed == 1) return o.successes == 1 && o.remaining == 0 && o.slotMatch && o.winnerMatch;
        return p == Policy.AT_MOST_ONE && o.committed == 0 && o.successes == 0 && o.remaining == 1 && o.slotMatch && o.winnerMatch;
    }
    static List<Outcome> domain() {
        List<Outcome> out = new ArrayList<>();
        for(int c=0;c<=3;c++) for(int s=0;s<=3;s++) for(int r=-1;r<=2;r++)
            for(boolean slot : new boolean[]{false,true}) for(boolean winner : new boolean[]{false,true})
                out.add(new Outcome(c,s,r,slot,winner));
        return List.copyOf(out);
    }
    record Comparison(int expectedValid, int expectedInvalid, int falseAccept, int falseReject, Outcome firstFalseAccept, Outcome firstFalseReject) {
        boolean equivalentInDomain() { return falseAccept == 0 && falseReject == 0; }
    }
    static Comparison compare(Spec spec, Policy approvedPolicy, List<Outcome> domain) {
        int valid=0, invalid=0, fa=0, fr=0; Outcome firstFA=null, firstFR=null;
        for (Outcome o : domain) {
            boolean expected = reference(approvedPolicy,o), actual = spec.evaluate(o, REQUIRED) == Verdict.PASS;
            if(expected) { valid++; if(!actual) { fr++; if(firstFR==null) firstFR=o; } }
            else { invalid++; if(actual) { fa++; if(firstFA==null) firstFA=o; } }
        }
        return new Comparison(valid,invalid,fa,fr,firstFA,firstFR);
    }
    static final String HEADER = "version=1\nscenario=BOOKING\nparallelRequests=20\nrequires=EMPTY_SLOT,ALL_REQUESTS_VALID,NO_EXTERNAL_FAILURE\n";
    static final String EXACT = "assert=COMMITTED EQ 1\nassert=SUCCESSES EQ 1\nassert=REMAINING EQ 0\nassert=SLOT_MATCH EQ true\nassert=WINNER_MATCH EQ true\n";
    static void verify(boolean ok, String label) { if(!ok) throw new AssertionError(label); }
    public static void main(String[] args) {
        var d = domain(); System.out.println("Java=" + Runtime.version());
        System.out.println("Offline synthetic domain: committed=0..3, successes=0..3, remaining=-1..2, two boolean flags; states="+d.size());
        var candidates = new LinkedHashMap<String,String>();
        candidates.put("upper_bound_only", "assert=COMMITTED LE 1\n");
        candidates.put("exact_count_only", "assert=COMMITTED EQ 1\n");
        candidates.put("omit_winner", EXACT.replace("assert=WINNER_MATCH EQ true\n", ""));
        candidates.put("omit_capacity", EXACT.replace("assert=REMAINING EQ 0\n", ""));
        candidates.put("incorrect_zero", EXACT.replace("COMMITTED EQ 1", "COMMITTED EQ 0"));
        candidates.put("complete_exact", EXACT);
        for(var e:candidates.entrySet()) {
            var c=compare(parse(HEADER+e.getValue()),Policy.EXACTLY_ONE,d);
            System.out.printf("%s | falseAccept=%d/%d | falseReject=%d/%d | equivalentInDomain=%s%n",e.getKey(),c.falseAccept,c.expectedInvalid,c.falseReject,c.expectedValid,c.equivalentInDomain());
            if(c.firstFalseAccept!=null) System.out.println("  false-accept witness: "+c.firstFalseAccept);
            if(c.firstFalseReject!=null) System.out.println("  false-reject witness: "+c.firstFalseReject);
            verify(c.equivalentInDomain()==e.getKey().equals("complete_exact"),e.getKey());
        }
        var exact=parse(HEADER+EXACT);
        var alternative=compare(exact,Policy.AT_MOST_ONE,d);
        verify(alternative.falseReject==1 && alternative.falseAccept==0,"policy distinction");
        System.out.println("exact candidate under AT_MOST_ONE policy: "+alternative);
        var malformed = new LinkedHashMap<String,String>();
        malformed.put("unknown_key",HEADER+EXACT+"sql=SELECT 1\n");
        malformed.put("unknown_field",HEADER+"assert=UNKNOWN EQ 1\n");
        malformed.put("unknown_operator",HEADER+"assert=COMMITTED NE 1\n");
        malformed.put("invalid_boolean",HEADER+"assert=SLOT_MATCH EQ 1\n");
        malformed.put("boolean_ordering",HEADER+"assert=SLOT_MATCH LE true\n");
        malformed.put("duplicate_assertion",HEADER+EXACT+"assert=COMMITTED EQ 0\n");
        malformed.put("duplicate_metadata",HEADER+EXACT+"version=1\n");
        malformed.put("missing_precondition",HEADER.replace(",NO_EXTERNAL_FAILURE", "")+EXACT);
        malformed.put("missing_metadata",HEADER.replace("version=1\n", "")+EXACT);
        malformed.put("out_of_range_requests",HEADER.replace("=20", "=101")+EXACT);
        malformed.put("negative_value",HEADER+"assert=COMMITTED EQ -1\n");
        malformed.put("empty_assertions",HEADER);
        malformed.put("unsupported_version",HEADER.replace("version=1", "version=2")+EXACT);
        malformed.put("unsupported_scenario",HEADER.replace("BOOKING", "PAYMENT")+EXACT);
        malformed.put("oversize",HEADER+EXACT+" ".repeat(4096));
        int rejected=0;
        for(var e:malformed.entrySet()) {
            try { parse(e.getValue()); throw new AssertionError("accepted invalid: "+e.getKey()); }
            catch(IllegalArgumentException ex) { rejected++; System.out.println("REJECT "+e.getKey()+": "+ex.getMessage()); }
        }
        var good = new Outcome(1,1,0,true,true);
        verify(exact.evaluate(good, REQUIRED)==Verdict.PASS,"good outcome");
        for(Fact absent:REQUIRED) {
            Set<Fact> facts=EnumSet.allOf(Fact.class); facts.remove(absent);
            verify(exact.evaluate(good,facts)==Verdict.NOT_APPLICABLE,"missing fact "+absent);
            System.out.println("NOT_APPLICABLE missing "+absent);
        }
        // Execution settings must also match a human-approved run; semantic oracle equality is not enough.
        var altered=parse(HEADER.replace("=20", "=5")+EXACT);
        verify(compare(altered,Policy.EXACTLY_ONE,d).equivalentInDomain(),"oracle separate from run configuration");
        verify(altered.parallelRequests()!=20,"run mismatch detected by separate check");
        System.out.println("RUN_CONFIG_MISMATCH candidate=5 approved=20 (separate from semantic comparison)");
        System.out.println("PASS: candidates="+candidates.size()+", malformedRejected="+rejected+"/"+malformed.size()+", missingFacts=3/3, policy and run-configuration distinction checks passed");
    }
}
