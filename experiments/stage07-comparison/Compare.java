import java.nio.file.*;
import java.util.*;

public class Compare {
    record Sample(InvariantDslSpike.Outcome o, boolean expected) {}
    static InvariantDslSpike.Outcome o(int c,int s,int r,boolean a,boolean b) {
        return new InvariantDslSpike.Outcome(c,s,r,a,b);
    }
    // Independent explicit Java predicate, equivalent to five direct assertions.
    static boolean direct(InvariantDslSpike.Outcome v) {
        if(v.committed()!=1) return false;
        if(v.successes()!=1) return false;
        if(v.remaining()!=0) return false;
        if(!v.slotMatch()) return false;
        return v.winnerMatch();
    }
    static boolean dsl(InvariantDslSpike.Spec spec, InvariantDslSpike.Outcome v) {
        return spec.evaluate(v,InvariantDslSpike.REQUIRED)==InvariantDslSpike.Verdict.PASS;
    }
    static int errors(InvariantDslSpike.Spec s,List<Sample> set) {
        return (int)set.stream().filter(v->dsl(s,v.o)!=v.expected).count();
    }
    static int errorsDirect(List<Sample> set) {
        return (int)set.stream().filter(v->direct(v.o)!=v.expected).count();
    }
    public static void main(String[] args)throws Exception {
        var actual = new ArrayList<Sample>();
        for(String line:Files.readAllLines(Path.of("booking-outcomes.csv")).stream().skip(1).toList()) {
            var v=line.split(",");
            actual.add(new Sample(o(Integer.parseInt(v[2]),Integer.parseInt(v[3]),Integer.parseInt(v[4]),Boolean.parseBoolean(v[5]),Boolean.parseBoolean(v[6])),Boolean.parseBoolean(v[0])));
        }
        var focused=List.of(new Sample(o(1,1,0,true,true),true),
            new Sample(o(2,1,0,true,true),false), new Sample(o(1,2,0,true,true),false),
            new Sample(o(1,1,1,true,true),false), new Sample(o(1,1,0,false,true),false),
            new Sample(o(1,1,0,true,false),false), new Sample(o(0,0,1,true,true),false));
        var full=InvariantDslSpike.parse(InvariantDslSpike.HEADER+InvariantDslSpike.EXACT);
        var domain=InvariantDslSpike.domain().stream().map(v->new Sample(v,InvariantDslSpike.reference(InvariantDslSpike.Policy.EXACTLY_ONE,v))).toList();
        var lines=InvariantDslSpike.EXACT.lines().toList();
        System.out.println("Java="+Runtime.version());
        System.out.println("Observed records="+actual.size()+" distinct outcomes="+actual.stream().map(Sample::o).distinct().count());
        System.out.println("Focused synthetic="+focused.size()+", bounded synthetic="+domain.size());
        System.out.printf("Full direct errors: observed=%d focused=%d bounded=%d%n",errorsDirect(actual),errorsDirect(focused),errorsDirect(domain));
        System.out.printf("Full DSL errors: observed=%d focused=%d bounded=%d%n",errors(full,actual),errors(full,focused),errors(full,domain));
        System.out.println("variant,observed_errors,focused_errors,bounded_errors");
        int[] detected=new int[3]; int total=0;
        for(int mask=1;mask<31;mask++){
            StringBuilder body=new StringBuilder(); var missing=new ArrayList<String>();
            for(int i=0;i<5;i++){if((mask&(1<<i))!=0)body.append(lines.get(i)).append('\n'); else missing.add(lines.get(i).split(" ")[0].substring(7));}
            var candidate=InvariantDslSpike.parse(InvariantDslSpike.HEADER+body);
            int a=errors(candidate,actual), f=errors(candidate,focused), b=errors(candidate,domain);
            total++; if(a>0)detected[0]++; if(f>0)detected[1]++; if(b>0)detected[2]++;
            if(Integer.bitCount(mask)==4)System.out.printf("omit_%s,%d,%d,%d%n",String.join("+",missing),a,f,b);
            if(b==0)throw new AssertionError("unexpected equivalent omission");
        }
        System.out.printf("Nonempty proper subsets detected (of %d): observed=%d focused=%d bounded=%d%n",total,detected[0],detected[1],detected[2]);
        // Strong direct-code suite can use the same reference fixtures, too.
        // Verify the DSL comparison and an ordinary loop agree on all 30 candidates.
        int agreement=0;
        for(int mask=1;mask<31;mask++){
            final int m=mask;
            StringBuilder body=new StringBuilder(); for(int i=0;i<5;i++)if((mask&(1<<i))!=0)body.append(lines.get(i)).append('\n');
            var candidate=InvariantDslSpike.parse(InvariantDslSpike.HEADER+body);
            for(var v:domain){var x=v.o; boolean[] checks={x.committed()==1,x.successes()==1,x.remaining()==0,x.slotMatch(),x.winnerMatch()}; boolean p=true;
                for(int i=0;i<5;i++)if((m&(1<<i))!=0)p &= checks[i];
                if(p!=dsl(candidate,x))throw new AssertionError("parity"); agreement++;}
        }
        System.out.println("Direct subset predicate vs DSL parity="+agreement+"/"+agreement);
        if(errorsDirect(actual)+errorsDirect(focused)+errorsDirect(domain)+errors(full,actual)+errors(full,focused)+errors(full,domain)!=0)throw new AssertionError("full rule discrepancy");
    }
}
