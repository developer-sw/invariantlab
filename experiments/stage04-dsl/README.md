# InvariantLab DSL spike — stage 4

Run locally with JDK 21:

```sh
javac --release 21 InvariantDslSpike.java
java InvariantDslSpike
```

The main method uses embedded DSL samples (example.dsl is an illustrative copy, not a CLI input). No external dependencies, network, database, API, or AI calls. The restricted grammar accepts key=value metadata and one assertion per field, with EQ/LE/GE for integers and EQ for booleans. Unknown keys and unsupported types are rejected. Preconditions are supplied by the caller, not verified against a real system. Identity checks are abstract Boolean observations. The run-configuration mismatch is demonstrated separately, not enforced by a complete execution service.

The reference predicates are manually specified for a single empty capacity-one booking scenario. EXACTLY_ONE requires one successful commit, matching response and identities, and no remaining capacity under stated assumptions. AT_MOST_ONE also allows a consistent zero-result state. These policies are chosen separately from the candidate rules. The 256-state synthetic Cartesian domain includes impossible or inconsistent observations; it is not a representative sample of production failures. Equivalence in this domain is not a proof for unbounded values or other business policies. One conjunction of clauses cannot express every policy, including the conditional coupling of the zero- and one-result cases in AT_MOST_ONE. Full JSON parsing, real observation adapters, authenticated approval, and Spring/PostgreSQL integration are future work. No comparison against a real competing product has been executed.
