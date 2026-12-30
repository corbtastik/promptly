/*
 * The S3 browser extension: a read-only S3 proxy for the Eleventy dev server.
 *
 * The browser never sees the credentials. It asks this proxy, which signs
 * each request as the user in .env, so the S3 server's own policies decide
 * what that user can list and read. Only requests from this machine are
 * served, and nothing here can write or delete.
 *
 *   GET /api/s3/status                     is the extension on, and as whom
 *   GET /api/s3/ls?path=                   the buckets the user can list
 *   GET /api/s3/ls?path=bucket/prefix/     one level of a bucket
 *   GET /api/s3/get?path=bucket/key        an object (&max=N for the first N
 *                                          bytes, &download=1 to save it).
 *                                          A Range header passes through, so
 *                                          videos stream and seek.
 */
import { GetObjectCommand, ListBucketsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";

export interface S3Config {
  endpoint: string;
  username: string;
  password: string;
  region: string;
}

type Next = (err?: unknown) => void;

/** The extension's settings from the environment, or null when they're missing. */
export function s3Config(env: NodeJS.ProcessEnv = process.env): S3Config | null {
  const endpoint = env.S3_ENDPOINT?.trim();
  const username = env.S3_USERNAME?.trim();
  const password = env.S3_PASSWORD?.trim();
  if (!endpoint || !username || !password) return null;
  return { endpoint: endpoint.replace(/\/+$/, ""), username, password, region: env.S3_REGION?.trim() || "us-east-1" };
}

const MAX_LIST = 1000;
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function send(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

/** "bucket/some/prefix/" -> ["bucket", "some/prefix/"] */
function split(path: string): [string, string] {
  const clean = path.replace(/^\/+/, "");
  const i = clean.indexOf("/");
  return i < 0 ? [clean, ""] : [clean.slice(0, i), clean.slice(i + 1)];
}

/** S3 errors as an HTTP status and a short code the shell can print. */
function failure(err: unknown): [number, { error: string; message: string }] {
  const e = err as { name?: string; Code?: string; message?: string; $metadata?: { httpStatusCode?: number } };
  const code = e.Code || e.name || "Error";
  const status = e.$metadata?.httpStatusCode;
  if (code === "AccessDenied" || status === 403) return [403, { error: "AccessDenied", message: "Permission denied" }];
  if (code === "InvalidRange" || status === 416) return [416, { error: "InvalidRange", message: "Range not satisfiable" }];
  if (code === "NoSuchBucket" || code === "NoSuchKey" || code === "NotFound" || status === 404)
    return [404, { error: code, message: "No such file or directory" }];
  return [502, { error: code, message: e.message || "The S3 request failed" }];
}

export function s3Middleware(cfg: S3Config) {
  const client = new S3Client({
    endpoint: cfg.endpoint,
    region: cfg.region,
    forcePathStyle: true,
    credentials: { accessKeyId: cfg.username, secretAccessKey: cfg.password },
  });
  const host = new URL(cfg.endpoint).host;

  async function list(path: string) {
    if (!path) {
      const out = await client.send(new ListBucketsCommand({}));
      const dirs = (out.Buckets || []).map((b) => ({ name: b.Name || "", date: b.CreationDate?.toISOString() }));
      return { dirs, files: [], truncated: false };
    }
    const [Bucket, raw] = split(path);
    const Prefix = raw && !raw.endsWith("/") ? raw + "/" : raw;
    const dirs: { name: string }[] = [];
    const files: { name: string; size: number; date?: string }[] = [];
    let ContinuationToken: string | undefined;
    let truncated = false;
    do {
      const out = await client.send(new ListObjectsV2Command({ Bucket, Prefix, Delimiter: "/", ContinuationToken, MaxKeys: MAX_LIST }));
      for (const p of out.CommonPrefixes || []) if (p.Prefix) dirs.push({ name: p.Prefix.slice(Prefix.length).replace(/\/$/, "") });
      for (const o of out.Contents || []) {
        if (!o.Key || o.Key === Prefix) continue; // the folder marker itself
        files.push({ name: o.Key.slice(Prefix.length), size: o.Size ?? 0, date: o.LastModified?.toISOString() });
      }
      ContinuationToken = out.IsTruncated ? out.NextContinuationToken : undefined;
      truncated = Boolean(ContinuationToken) && dirs.length + files.length >= MAX_LIST;
    } while (ContinuationToken && !truncated);
    return { dirs, files, truncated };
  }

  async function get(res: ServerResponse, path: string, max: number, download: boolean, range?: string): Promise<void> {
    const [Bucket, Key] = split(path);
    if (!Bucket || !Key) return send(res, 400, { error: "BadPath", message: "Name an object: bucket/key" });
    const Range = max > 0 ? `bytes=0-${max - 1}` : /^bytes=\d*-\d*$/.test(range || "") ? range : undefined;
    const out = await client.send(new GetObjectCommand({ Bucket, Key, Range }));
    res.statusCode = out.ContentRange ? 206 : 200;
    res.setHeader("Accept-Ranges", "bytes");
    if (out.ContentRange) res.setHeader("Content-Range", out.ContentRange);
    res.setHeader("Content-Type", out.ContentType || "application/octet-stream");
    if (out.ContentLength != null) res.setHeader("Content-Length", String(out.ContentLength));
    res.setHeader("Cache-Control", "no-store");
    if (download) res.setHeader("Content-Disposition", `attachment; filename="${Key.split("/").pop()!.replace(/"/g, "")}"`);
    const body = out.Body as Readable | undefined;
    if (!body) {
      res.end();
      return;
    }
    body.on("error", () => res.destroy());
    body.pipe(res);
  }

  return async function s3(req: IncomingMessage, res: ServerResponse, next: Next): Promise<void> {
    const url = new URL(req.url || "/", "http://localhost");
    if (!url.pathname.startsWith("/api/s3/")) return next();
    if (!LOOPBACK.has(req.socket.remoteAddress || "")) return send(res, 403, { error: "Forbidden", message: "The S3 browser only answers this machine" });
    if (req.method !== "GET") return send(res, 405, { error: "MethodNotAllowed", message: "The S3 browser is read-only" });
    const path = url.searchParams.get("path") || "";
    try {
      switch (url.pathname) {
        case "/api/s3/status":
          return send(res, 200, { ok: true, endpoint: host, user: cfg.username });
        case "/api/s3/ls":
          return send(res, 200, await list(path));
        case "/api/s3/get":
          return await get(res, path, Number(url.searchParams.get("max")) || 0, url.searchParams.has("download"), req.headers.range);
        default:
          return send(res, 404, { error: "NotFound", message: "No such endpoint" });
      }
    } catch (err) {
      const [status, body] = failure(err);
      if (!res.headersSent) send(res, status, body);
      else res.destroy();
    }
  };
}
