import java.util.List;
import java.util.function.Predicate;

/** Offline, synthetic reservation oracle experiment. No API, DB, or AI calls. */
public class OracleSpike {
    record Outcome(String id, int rows, int successfulResponses, int remaining,
                   boolean slotMatches, boolean winnerMatches, boolean expectedPass) {}
    record Rule(String name, Predicate<Outcome> check) {}

    public static void main(String[] args) {
        // Ground-truth labels manually specified for this one scenario:
        // an empty slot, capacity one, 20 valid attempts, no infrastructure fault,
        // exactly one successful response and matching committed reservation,
        // remaining capacity zero. This is not a universal booking policy.
        var cases = List.of(
            new Outcome("valid_winner_A",1,1,0,true,true,true),
            new Outcome("valid_winner_B",1,1,0,true,true,true),
            new Outcome("no_commit",0,1,1,false,false,false),
            new Outcome("all_rejected",0,0,1,false,false,false),
            new Outcome("double_booking",2,2,0,true,true,false),
            new Outcome("double_success",1,2,0,true,true,false),
            new Outcome("no_success_response",1,0,0,true,true,false),
            new Outcome("capacity_not_decremented",1,1,1,true,true,false),
            new Outcome("negative_capacity",1,1,-1,true,true,false),
            new Outcome("wrong_slot",1,1,0,false,true,false),
            new Outcome("wrong_winner",1,1,0,true,false,false),
            new Outcome("wrong_slot_and_winner",1,1,0,false,false,false)
        );
        var rules = List.of(
            new Rule("upper_bound_only", o -> o.rows() <= 1),
            new Rule("exact_rows_only", o -> o.rows() == 1),
            new Rule("rows_and_responses", o -> o.rows() == 1 && o.successfulResponses() == 1),
            new Rule("omit_identity", o -> o.rows() == 1 && o.successfulResponses() == 1 && o.remaining() == 0),
            new Rule("omit_capacity", o -> o.rows() == 1 && o.successfulResponses() == 1 && o.slotMatches() && o.winnerMatches()),
            new Rule("complete_fixture_rule", o -> o.rows() == 1 && o.successfulResponses() == 1 && o.remaining() == 0 && o.slotMatches() && o.winnerMatches()),
            new Rule("always_pass", o -> true),
            new Rule("always_fail", o -> false)
        );
        long good = cases.stream().filter(Outcome::expectedPass).count();
        System.out.printf("fixtures=%d valid=%d invalid=%d%n",cases.size(),good,cases.size()-good);
        for (Rule r : rules) {
            var missed = cases.stream().filter(o -> !o.expectedPass() && r.check().test(o)).map(Outcome::id).toList();
            var falseReject = cases.stream().filter(o -> o.expectedPass() && !r.check().test(o)).map(Outcome::id).toList();
            long detected = cases.size()-good-missed.size();
            System.out.printf("%s | detected=%d/%d | falseReject=%d/%d | missed=%s | rejectedValid=%s%n",r.name(),detected,cases.size()-good,falseReject.size(),good,missed,falseReject);
        }
    }
}
