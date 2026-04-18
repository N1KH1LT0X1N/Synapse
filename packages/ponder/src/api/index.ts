// Default GraphQL API for Ponder (>= 0.9). Ponder auto-generates resolvers
// from the schema declared in ponder.schema.ts.
//
// The `ponder:api` + `ponder:schema` virtual modules are injected by Ponder
// at build time — TS server outside of a Ponder build context may not resolve
// them, but the indexer itself does.
import { db } from "ponder:api";
import schema from "ponder:schema";
import { Hono } from "hono";
import { graphql } from "ponder";

const app = new Hono();

app.use("/", graphql({ db, schema }));
app.use("/graphql", graphql({ db, schema }));

export default app;
