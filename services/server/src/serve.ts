import http from "node:http";

export function need(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

// A failure the caller can fix: 400 for a malformed request, 403 for a refused letter, 413 for a
// body over MAX_BODY. Any other error answers 500, which a retry can get past
export class Refusal extends Error {
  readonly status: 400 | 403 | 413;

  constructor(status: 400 | 403 | 413, message: string) {
    super(message);
    this.status = status;
  }
}

type Body = Record<string, unknown>;
type Route = (body: Body) => Promise<unknown>;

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

export function serve(routes: Record<string, Route>, port: number) {
  return http
    .createServer(async (req, res) => {
      // The page is served from another origin
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Headers", "content-type");
      if (req.method === "OPTIONS") return res.writeHead(204).end();

      const route = req.url && routes[req.url];
      if (!route) return res.writeHead(404).end();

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
    })
    .listen(port, () => console.log(`server on http://127.0.0.1:${port}`));
}
