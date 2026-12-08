// Gets a real Google letter whose nonce names this run's device key, through one browser login
import { createServer } from "node:http";
import { type GoogleKey, rsaModulus } from "@0th/protocol";

const KEYS_URL = "https://www.googleapis.com/oauth2/v3/certs";
// Google shows a bad client id or redirect URI on its own error page and never sends the browser
// back, so the login gives up after this long
const LOGIN_TIMEOUT_MIN = 5;

/** Google's current signing keys, by key id */
export async function googleKeys(): Promise<Map<string, bigint>> {
  const res = await fetch(KEYS_URL);
  if (!res.ok) throw new Error(`Google keys: HTTP ${res.status}`);
  const { keys } = (await res.json()) as {
    keys: (GoogleKey & { kid: string })[];
  };
  return new Map(keys.map((key) => [key.kid, rsaModulus(key)]));
}

/** The key id in the letter's header */
export function keyId(jwt: string): string {
  const [header] = jwt.split(".");
  const { kid } = JSON.parse(
    Buffer.from(header ?? "", "base64url").toString("utf8"),
  ) as { kid?: unknown };
  if (typeof kid !== "string") throw new Error("the letter has no kid");
  return kid;
}

/**
 * Serves a localhost page that sends the browser to Google with this nonce, then receives the
 * letter. The Google client must list http://localhost:<port>/ as a redirect URI
 */
export function googleLetter(
  clientId: string,
  nonce: string,
  port: number,
): Promise<string> {
  const redirectUri = `http://localhost:${port}/`;
  const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams(
    {
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: "openid",
      response_type: "id_token",
      nonce,
      prompt: "select_account",
    },
  )}`;
  // Google puts the letter in the URL fragment, which only the page sees; the page posts it back
  const page = `<!doctype html><meta charset="utf-8"><title>0th test login</title><pre id="o">…</pre><script>
const f = new URLSearchParams(location.hash.slice(1));
const o = document.getElementById("o");
if (f.get("id_token")) {
  fetch("/letter", { method: "POST", body: f.get("id_token") }).then(() => {
    o.textContent = "Done, you can close this tab.";
    history.replaceState(null, "", "/");
  });
} else if (f.get("error")) {
  o.textContent = "Google error: " + f.get("error");
  fetch("/error", { method: "POST", body: f.get("error") });
} else {
  location.assign(${JSON.stringify(url)});
}
</script>`;
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      if (
        (req.url === "/letter" || req.url === "/error") &&
        req.method === "POST"
      ) {
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
          res.end();
          stop();
          if (req.url === "/letter") resolve(body.trim());
          else reject(new Error(`Google error: ${body.trim()}`));
        });
      } else {
        res.setHeader("content-type", "text/html");
        res.end(page);
      }
    });
    const timer = setTimeout(() => {
      stop();
      reject(
        new Error(
          `no Google login after ${LOGIN_TIMEOUT_MIN} min: check that the client id is right and lists ${redirectUri} as a redirect URI`,
        ),
      );
    }, LOGIN_TIMEOUT_MIN * 60_000);
    const stop = () => {
      clearTimeout(timer);
      server.close();
    };
    server.listen(port, "localhost", () =>
      console.log(`  open ${redirectUri} and log in with Google`),
    );
  });
}
