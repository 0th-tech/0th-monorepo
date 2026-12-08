import http from "node:http";

// A failure the caller can fix: 400 for a malformed request, 403 for a refused letter, 413 for a
// body over MAX_BODY. Any other error answers 500, which a retry can get past
export class Refusal extends Error {
  readonly status: 400 | 403 | 413;

  constructor(status: 400 | 403 | 413, message: string) {
    super(message);
    this.status = status;
  }
}

export type Body = Record<string, unknown>;
export type Route = (body: Body) => Promise<unknown>;

// A request holds one letter of about 1.2 KB and three numbers
const MAX_BODY = 16 * 1024;

async function readBody(req: http.IncomingMessage): Promise<Body> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Refusal(413, `body over ${MAX_BODY} bytes`);
    chunks.push(chunk);
  }

  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new Refusal(400, "body is not JSON");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body))
    throw new Refusal(400, "body is not a JSON object");
  return body as Body;
}

/** Serves each route as a POST that takes and returns a JSON object */
export function serve(
  routes: Record<string, Route>,
  port: number,
): Promise<http.Server> {
  const server = http.createServer(async (req, res) => {
    const route = req.url ? routes[req.url] : undefined;
    if (!route) return res.writeHead(404).end();
    if (req.method !== "POST") return res.writeHead(405).end();

    const json = (status: number, value: unknown) =>
      res
        .writeHead(status, { "content-type": "application/json" })
        .end(JSON.stringify(value));
    try {
      json(200, await route(await readBody(req)));
      console.log(`ok   ${req.url}`);
    } catch (e) {
      const status = e instanceof Refusal ? e.status : 500;
      console.log(`fail ${req.url}: ${status} ${e}`);
      json(status, {
        error: e instanceof Refusal ? e.message : "server failed",
      });
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
