/**
 * Manifest parsers: pure functions, no dependencies.
 * They turn repository files into declared identity (names this repo publishes)
 * and declared dependencies.
 */

import type { EdgeType } from "./types";

/** Files the importer fetches from each repository's default branch. */
export const MANIFEST_PATHS = [".releasesteward.yml", ".releaseiq.yml", "catalog-info.yaml", "package.json", "go.mod", "requirements.txt", "pom.xml"] as const;
export type ManifestPath = (typeof MANIFEST_PATHS)[number];

export interface DeclaredDependency {
  name: string;
  type: EdgeType;
  external: boolean;
}

export interface ParsedManifests {
  serviceName: string | null; // name declared in catalog / .releaseiq.yml
  publishes: string[]; // package / module names this repo publishes
  declared: (DeclaredDependency & { file: string })[]; // from catalog / .releaseiq.yml
  packages: { name: string; file: string }[]; // runtime package dependencies from manifests
  providesApis: string[];
  consumesApis: string[];
  criticality?: "high" | "medium" | "low";
  audience?: string;
}

export const normalizeName = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^(component|resource|api|system|group|user):/, "")
    .replace(/^[\w-]+\//, (m) => (m === "default/" ? "" : m)) // backstage namespace "default/"
    .replace(/\s+/g, "-");

/**
 * Minimal YAML reader for the few keys we need: `key: value` and `key:` followed by `- item` lists,
 * at any depth. Values are keyed by the last key segment. Not a general YAML parser.
 */
export function readYamlKeys(text: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  let listKey: string | null = null;
  let listIndent = -1;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, "");
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const indent = line.length - line.trimStart().length;
    const item = line.match(/^\s*-\s+(.+)$/);
    if (item && listKey && indent >= listIndent) {
      (out[listKey] as string[]).push(unquote(item[1]));
      continue;
    }
    const kv = line.match(/^\s*([A-Za-z_][\w.-]*)\s*:\s*(.*)$/);
    if (!kv) continue;
    const [, key, value] = kv;
    if (value === "" || value === "|" || value === ">") {
      listKey = key;
      listIndent = indent;
      out[key] = [];
    } else {
      listKey = null;
      const inline = value.match(/^\[(.*)\]$/);
      out[key] = inline ? inline[1].split(",").map((v) => unquote(v)).filter(Boolean) : unquote(value);
    }
  }
  return out;
}

const unquote = (s: string) => s.trim().replace(/^["']|["']$/g, "");
const asList = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);
const asCrit = (v: unknown) => (typeof v === "string" && ["high", "medium", "low"].includes(v.toLowerCase()) ? (v.toLowerCase() as "high" | "medium" | "low") : undefined);

/** Backstage catalog-info.yaml */
export function parseCatalog(text: string) {
  const y = readYamlKeys(text);
  return {
    name: typeof y.name === "string" ? normalizeName(y.name) : null,
    dependsOn: asList(y.dependsOn).map((d) => ({ name: normalizeName(d), resource: /^resource:/i.test(d.trim()) })),
    providesApis: asList(y.providesApis).map(normalizeName),
    consumesApis: asList(y.consumesApis).map(normalizeName),
    criticality: asCrit(y.criticality ?? y.tier),
  };
}

/**
 * Release Steward's own optional declaration file, `.releaseiq.yml`:
 *
 *   service: payments-api
 *   criticality: high
 *   audience: All paying customers
 *   dependsOn:
 *     - ledger-core: api
 *     - stripe (external): api
 *     - postgres (external): data
 */
export function parseReleaseiqYml(text: string) {
  const y = readYamlKeys(text);
  const deps = asList(y.dependsOn)
    .map((d) => d.match(/^([\w.@/-]+)\s*(\((external)\))?\s*(?::\s*(api|runtime|library|event|data))?\s*$/i))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ name: normalizeName(m[1]), external: !!m[3], type: ((m[4] ?? "runtime").toLowerCase() as EdgeType) }));
  return {
    service: typeof y.service === "string" ? normalizeName(y.service) : null,
    dependsOn: deps,
    criticality: asCrit(y.criticality),
    audience: typeof y.audience === "string" ? y.audience : undefined,
  };
}

export function parsePackageJson(text: string) {
  try {
    const j = JSON.parse(text) as { name?: string; dependencies?: Record<string, string>; optionalDependencies?: Record<string, string>; peerDependencies?: Record<string, string> };
    // devDependencies are build-time only: not runtime dependencies.
    return { name: j.name ?? null, deps: Object.keys({ ...j.dependencies, ...j.optionalDependencies, ...j.peerDependencies }).sort() };
  } catch {
    return { name: null, deps: [] };
  }
}

export function parseGoMod(text: string) {
  const name = text.match(/^\s*module\s+(\S+)/m)?.[1] ?? null;
  const deps = new Set<string>();
  const block = text.match(/require\s*\(([\s\S]*?)\)/g) ?? [];
  for (const b of block) for (const l of b.split("\n").slice(1)) {
    const m = l.trim().match(/^([\w.\-/]+)\s+v/);
    if (m && !l.includes("// indirect")) deps.add(m[1]);
  }
  for (const m of text.matchAll(/^\s*require\s+([\w.\-/]+)\s+v/gm)) deps.add(m[1]);
  return { name, deps: [...deps].sort() };
}

export function parseRequirements(text: string) {
  return {
    name: null,
    deps: text
      .split(/\r?\n/)
      .map((l) => l.replace(/#.*/, "").trim())
      .filter((l) => l && !l.startsWith("-"))
      .map((l) => l.split(/[\s<>=~!;[]/)[0].toLowerCase())
      .filter(Boolean)
      .sort(),
  };
}

export function parsePom(text: string) {
  const withoutDeps = text.replace(/<dependencies>[\s\S]*?<\/dependencies>/g, "").replace(/<parent>[\s\S]*?<\/parent>/g, "");
  const name = withoutDeps.match(/<artifactId>\s*([^<\s]+)\s*<\/artifactId>/)?.[1] ?? null;
  const deps = [...(text.match(/<dependencies>([\s\S]*?)<\/dependencies>/)?.[1] ?? "").matchAll(/<dependency>[\s\S]*?<artifactId>\s*([^<\s]+)\s*<\/artifactId>[\s\S]*?<\/dependency>/g)]
    .filter((m) => !/<scope>\s*test\s*<\/scope>/.test(m[0]))
    .map((m) => m[1])
    .sort();
  return { name, deps };
}

/** The repository's own config file: `.releasesteward.yml`, else the older `.releaseiq.yml`, else null. */
export function configFileOf(files: Partial<Record<string, string>>): ".releasesteward.yml" | ".releaseiq.yml" | null {
  if (files[".releasesteward.yml"]) return ".releasesteward.yml";
  if (files[".releaseiq.yml"]) return ".releaseiq.yml";
  return null;
}

export function parseManifests(files: Partial<Record<string, string>>): ParsedManifests {
  const out: ParsedManifests = { serviceName: null, publishes: [], declared: [], packages: [], providesApis: [], consumesApis: [] };

  // .releasesteward.yml, or the older .releaseiq.yml when a repository still has only that one.
  const own = configFileOf(files);
  if (own) {
    const r = parseReleaseiqYml(files[own]!);
    out.serviceName = r.service;
    out.criticality = r.criticality;
    out.audience = r.audience;
    out.declared.push(...r.dependsOn.map((d) => ({ ...d, file: own })));
  }
  if (files["catalog-info.yaml"]) {
    const c = parseCatalog(files["catalog-info.yaml"]);
    out.serviceName ??= c.name;
    out.criticality ??= c.criticality;
    out.declared.push(...c.dependsOn.map((d) => ({ name: d.name, type: (d.resource ? "data" : "runtime") as EdgeType, external: d.resource, file: "catalog-info.yaml" })));
    out.providesApis.push(...c.providesApis);
    out.consumesApis.push(...c.consumesApis);
  }
  const pkgFiles: [string, (t: string) => { name: string | null; deps: string[] }][] = [
    ["package.json", parsePackageJson],
    ["go.mod", parseGoMod],
    ["requirements.txt", parseRequirements],
    ["pom.xml", parsePom],
  ];
  for (const [file, parse] of pkgFiles) {
    const text = files[file];
    if (!text) continue;
    const p = parse(text);
    if (p.name) out.publishes.push(p.name);
    out.packages.push(...p.deps.map((name) => ({ name, file })));
  }
  return out;
}

/** Well-known third-party services, recognised from package names. */
export const KNOWN_EXTERNALS: { id: string; label: string; type: EdgeType; pattern: RegExp }[] = [
  { id: "stripe", label: "Stripe", type: "api", pattern: /^(stripe|@stripe\/.+|stripe-go|github\.com\/stripe\/stripe-go.*|com\.stripe)$/ },
  { id: "postgresql", label: "PostgreSQL", type: "data", pattern: /^(pg|postgres|pg-promise|psycopg2(-binary)?|asyncpg|github\.com\/jackc\/pgx.*|github\.com\/lib\/pq|postgresql)$/ },
  { id: "redis", label: "Redis", type: "data", pattern: /^(redis|ioredis|github\.com\/(redis|go-redis)\/.+|jedis|lettuce-core)$/ },
  { id: "kafka", label: "Kafka", type: "event", pattern: /^(kafkajs|confluent-kafka|github\.com\/segmentio\/kafka-go|github\.com\/confluentinc\/.+|kafka-clients|spring-kafka)$/ },
  { id: "rabbitmq", label: "RabbitMQ", type: "event", pattern: /^(amqplib|pika|spring-boot-starter-amqp)$/ },
  { id: "mongodb", label: "MongoDB", type: "data", pattern: /^(mongodb|mongoose|pymongo|go\.mongodb\.org\/mongo-driver)$/ },
  { id: "elasticsearch", label: "Elasticsearch", type: "data", pattern: /^(@elastic\/elasticsearch|elasticsearch)$/ },
  { id: "twilio", label: "Twilio", type: "api", pattern: /^twilio$/ },
  { id: "sendgrid", label: "SendGrid", type: "api", pattern: /^@sendgrid\/.+$/ },
  { id: "aws", label: "AWS", type: "runtime", pattern: /^(@aws-sdk\/.+|aws-sdk|boto3|github\.com\/aws\/aws-sdk-go.*)$/ },
  { id: "azure", label: "Azure", type: "runtime", pattern: /^(@azure\/.+|azure-.+)$/ },
];
