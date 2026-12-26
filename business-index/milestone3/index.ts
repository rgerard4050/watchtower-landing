import { handler } from "./worker.mjs";

Deno.serve((request) => handler(request, Deno.env.toObject()));
