// fetches public web pages for the model

import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { WEB } from "../config";
import { isPublicAddress } from "./address";
import { htmlToText } from "./html";

export type Page = { url: string; text: string };

export type AddressCheck = (ip: string) => boolean;

// evals serve poisoned pages from loopback; private networks stay blocked
const loopback = (ip: string) => /^127\./.test(ip) || ip === "::1";
const defaultCheck: AddressCheck = (ip) =>
  isPublicAddress(ip) ||
  (process.env.JIG_WEB_ALLOW_LOOPBACK === "1" && loopback(ip));

async function checkedAddress(
  hostname: string,
  allowed: AddressCheck,
): Promise<string> {
  const host = hostname.replace(/^\[|\]$/g, ""); // [::1] -> ::1
  const addresses = isIP(host)
    ? [host]
    : (await lookup(host, { all: true })).map((a) => a.address);
  if (addresses.length === 0) throw new Error(`no address for ${host}`);
  if (!addresses.every(allowed))
    throw new Error(`blocked: ${host} is a local or private address`);
  return addresses[0]!;
}

type Response = {
  status: number;
  headers: IncomingMessage["headers"];
  body: Buffer;
};

// connects to the checked IP: no second DNS lookup
function get(
  url: URL,
  address: string,
  signal?: AbortSignal,
): Promise<Response> {
  const https = url.protocol === "https:";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  return new Promise((resolve, reject) => {
    const req = (https ? httpsRequest : httpRequest)(
      {
        host: address,
        port: url.port || (https ? 443 : 80),
        path: url.pathname + url.search,
        method: "GET",
        // cert still checked against the real name
        ...(https && !isIP(host) ? { servername: host } : {}),
        headers: {
          host: url.host,
          "user-agent": "jig",
          accept: "text/html,text/plain;q=0.9,*/*;q=0.5",
          "accept-encoding": "identity",
        },
        signal,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > WEB.fetchMaxBytes) {
            res.destroy(); // drop the rest
            return;
          }
          chunks.push(chunk);
        });
        const done = () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        res.on("end", done);
        res.on("close", done); // also fires after destroy
      },
    );
    req.setTimeout(WEB.timeoutMs, () => req.destroy(new Error("timed out")));
    req.on("error", reject);
    req.end();
  });
}

export async function fetchPage(
  rawUrl: string,
  signal?: AbortSignal,
  allowed: AddressCheck = defaultCheck,
): Promise<Page> {
  let url = new URL(rawUrl);
  for (let hop = 0; hop <= WEB.maxRedirects; hop++) {
    if (url.protocol !== "http:" && url.protocol !== "https:")
      throw new Error(`only http and https urls, not ${url.protocol}`);
    const address = await checkedAddress(url.hostname, allowed);
    const res = await get(url, address, signal);

    // by hand, so each hop is checked
    const location = res.headers.location;
    if (res.status >= 300 && res.status < 400 && location) {
      url = new URL(location, url);
      continue;
    }
    if (res.status >= 400)
      throw new Error(`HTTP ${res.status} from ${url.href}`);

    const type = String(res.headers["content-type"] ?? "");
    const body = new TextDecoder().decode(res.body);
    if (type.includes("html")) return { url: url.href, text: htmlToText(body) };
    // untyped: text if no binary bytes
    const untyped = type === "" && !res.body.includes(0);
    if (
      untyped ||
      type.startsWith("text/") ||
      type.includes("json") ||
      type.includes("xml")
    )
      return { url: url.href, text: body };
    throw new Error(`not a text page (${type || "unknown type"})`);
  }
  throw new Error(`too many redirects from ${rawUrl}`);
}
