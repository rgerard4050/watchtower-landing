// Staging retirement endpoint. No input processing, database connection or outbound fetch.
Deno.serve(() => new Response("Retired. Use the private Marion-only importer.", { status: 410 }));
