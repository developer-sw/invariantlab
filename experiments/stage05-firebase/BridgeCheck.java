import java.nio.file.*;
public class BridgeCheck {
 public static void main(String[] args) throws Exception {
  var spec=InvariantDslSpike.parse(Files.readString(Path.of(args[0])));
  var cmp=InvariantDslSpike.compare(spec,InvariantDslSpike.Policy.EXACTLY_ONE,InvariantDslSpike.domain());
  System.out.println(cmp);
  if (!cmp.equivalentInDomain() || spec.parallelRequests()!=20) throw new AssertionError("bridge mismatch");
 }
}
