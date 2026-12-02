import { createHash, createHmac } from "node:crypto";

/**
 * AWS Signature Version 4, for the JSON APIs of CodePipeline, CodeBuild and CodeDeploy.
 * Hand-rolled (no AWS SDK); checked against AWS's published example in tests/pipelines.test.mts.
 * https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html
 */

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const hmac = (key: Buffer | string, s: string) => createHmac("sha256", key).update(s, "utf8").digest();

export interface SignInput {
  method: string;
  url: string;
  region: string;
  service: string;
  headers: Record<string, string>; // must include host and x-amz-date
  body: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** The Authorization header value for a request. */
export function sigV4Authorization(i: SignInput): string {
  const u = new URL(i.url);
  const amzDate = i.headers["x-amz-date"];
  const date = amzDate.slice(0, 8);
  const names = Object.keys(i.headers).map((k) => k.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(i.headers).map(([k, v]) => [k.toLowerCase(), v]));
  const canonicalHeaders = names.map((k) => `${k}:${lower[k].trim().replace(/\s+/g, " ")}\n`).join("");
  const signedHeaders = names.join(";");
  const query = [...u.searchParams.entries()]
    .map(([k, v]) => [encodeURIComponent(k), encodeURIComponent(v)])
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const canonicalRequest = [i.method.toUpperCase(), u.pathname || "/", query, canonicalHeaders, signedHeaders, sha256(i.body)].join("\n");
  const scope = `${date}/${i.region}/${i.service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonicalRequest)].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${i.secretAccessKey}`, date), i.region), i.service), "aws4_request");
  const signature = createHmac("sha256", key).update(stringToSign, "utf8").digest("hex");
  return `AWS4-HMAC-SHA256 Credential=${i.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}

export const amzDate = (d = new Date()) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
