import java.nio.file.*;
public class DbBridge {
    public static void main(String[] args) throws Exception {
        var spec=InvariantDslSpike.parse(InvariantDslSpike.HEADER+InvariantDslSpike.EXACT);
        int good=0,bad=0;
        for(String line:Files.readAllLines(Path.of(args[0])).stream().skip(1).toList()) {
            var s=line.split(","); boolean fixed=Boolean.parseBoolean(s[0]);
            var o=new InvariantDslSpike.Outcome(Integer.parseInt(s[2]),Integer.parseInt(s[3]),Integer.parseInt(s[4]),Boolean.parseBoolean(s[5]),Boolean.parseBoolean(s[6]));
            var verdict=spec.evaluate(o,InvariantDslSpike.REQUIRED);
            if(fixed && verdict==InvariantDslSpike.Verdict.PASS)good++;
            else if(!fixed && verdict==InvariantDslSpike.Verdict.FAIL)bad++;
            else throw new AssertionError(line+" -> "+verdict);
        }
        System.out.printf("Java DSL observed booking outcomes: fixed PASS=%d, broken FAIL=%d%n",good,bad);
    }
}
