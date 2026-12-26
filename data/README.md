# Twiggy dataset

`twiggy_genie_v1/` holds the supplied files: 120 restaurants, 3,000 dishes and 40 sample intents across 6 cities. Its own [README](twiggy_genie_v1/README.md) describes the fields.

- `pnpm seed` loads the restaurants and dishes into Postgres. IDs are kept as they are, and it is safe to run again.
- `pnpm eval` and `pnpm eval:mcp` use the intents.
