# Stage 6 transaction fixtures

The public PostgreSQL 17 regression suite runs in disposable Testcontainers databases. Twenty synthetic workers contend for one guarded booking and replay one idempotency key. Ten rounds check booking identities, remaining capacity, persisted receipts, balances and conflicting payloads. A separate test rolls back the first write and retries successfully.

Run from the repository root with Docker, JDK 21, Maven and PowerShell:

```powershell
./scripts/Test-Stage6.ps1
```

The script checks the SHA-256 of the original rollback method and confirms that both the single-case pass and the three-case protected suite completed. See [PostgreSQL verification](../../docs/POSTGRES.md).

The offline results and CSVs are historical **synthetic SQLite observations**. Full intake materials and historical reproduction sources are retained in the local archive. The original PostgreSQL test source SHA-256 is `7b146b60daec4be5563d7cd5710e0e968283c07d666a01baf229e1a847f7d25d`, and the original offline Python source SHA-256 is `43be56ea66e9b9bd7039109322db9917fd2b49bc2686ebfd3e71273365d4640e`.
