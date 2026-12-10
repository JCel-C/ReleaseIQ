import { mergeEdges } from "./build";
import { GRAPH_VERSION, type DependencyGraph, type EdgeSource, type EdgeType, type GraphEdge, type GraphNode } from "./types";

/**
 * Demo service catalog for the sample releases (fictional Contoso Bank).
 * Shaped exactly like a graph built from GitHub, so the UI and engine paths are identical.
 */
const svc = (id: string, criticality: GraphNode["criticality"], audience: string): GraphNode => ({ id, label: id, kind: "service", connected: true, criticality, audience });
const ext = (id: string, label: string): GraphNode => ({ id, label, kind: "external", connected: false });

const nodes: GraphNode[] = [
  svc("payments-api", "high", "All payments"),
  svc("ledger-core", "high", "Finance operations"),
  svc("checkout-web", "high", "All paying customers"),
  svc("mobile-bff", "high", "iOS / Android users"),
  svc("payouts-worker", "high", "Merchants (payouts)"),
  svc("fraud-scoring", "medium", "Risk team"),
  svc("identity-svc", "high", "All signed-in users"),
  svc("admin-console", "medium", "Internal staff"),
  svc("pricing-engine", "medium", "Checkout pricing"),
  svc("search-indexer", "low", "Product search"),
  svc("notifications", "medium", "Customer emails & SMS"),
  svc("data-pipeline", "low", "Finance reporting"),
  ext("stripe", "Stripe"),
  ext("postgresql", "PostgreSQL"),
  ext("redis", "Redis"),
  ext("kafka", "Kafka"),
  ext("twilio", "Twilio"),
];

const E = (from: string, to: string, type: EdgeType, source: EdgeSource, confidence: number, ref: string, detail: string): GraphEdge => ({ from, to, type, source, confidence, evidence: [{ source, ref, detail }] });

const edges: GraphEdge[] = [
  E("checkout-web", "payments-api", "api", "catalog", 0.95, "catalog-info.yaml", "consumesApis payments-v4"),
  E("checkout-web", "identity-svc", "api", "catalog", 0.95, "catalog-info.yaml", "dependsOn component:identity-svc"),
  E("checkout-web", "pricing-engine", "api", "catalog", 0.95, "catalog-info.yaml", "consumesApis pricing-v2"),
  E("checkout-web", "search-indexer", "api", "manifest", 0.75, "package.json", "uses client package @contoso/search-client"),
  E("mobile-bff", "payments-api", "api", "catalog", 0.95, "catalog-info.yaml", "consumesApis payments-v4"),
  E("mobile-bff", "identity-svc", "api", "catalog", 0.95, "catalog-info.yaml", "dependsOn component:identity-svc"),
  E("mobile-bff", "checkout-web", "api", "pr-mention", 0.45, "PR #771", "Reuse checkout-web pricing summary endpoint"),
  E("payouts-worker", "payments-api", "event", "catalog", 0.95, ".releasesteward.yml", "declares dependsOn payments-api: event"),
  E("payouts-worker", "ledger-core", "library", "manifest", 0.9, "go.mod", "depends on package github.com/contoso/ledger-core"),
  E("fraud-scoring", "payments-api", "event", "pr-mention", 0.55, "PR #212", "Consume payments-api settlement events for scoring"),
  E("data-pipeline", "ledger-core", "data", "catalog", 0.95, "catalog-info.yaml", "dependsOn resource:ledger-db"),
  E("data-pipeline", "payments-api", "data", "pr-mention", 0.45, "PR #92", "Revenue attribution reads payments-api settlement tables"),
  E("admin-console", "identity-svc", "api", "catalog", 0.95, "catalog-info.yaml", "dependsOn component:identity-svc"),
  E("admin-console", "payments-api", "api", "pr-mention", 0.35, "PR #58", "Refund screen calls payments-api"),
  E("payments-api", "ledger-core", "api", "catalog", 0.95, ".releasesteward.yml", "declares dependsOn ledger-core: api"),
  E("payments-api", "identity-svc", "api", "catalog", 0.95, ".releasesteward.yml", "declares dependsOn identity-svc: api"),
  E("payments-api", "stripe", "api", "manifest", 0.85, "package.json", "uses stripe"),
  E("payments-api", "postgresql", "data", "manifest", 0.85, "package.json", "uses pg"),
  E("payments-api", "kafka", "event", "manifest", 0.85, "package.json", "uses kafkajs"),
  E("ledger-core", "postgresql", "data", "manifest", 0.85, "go.mod", "uses github.com/jackc/pgx/v5"),
  E("identity-svc", "redis", "data", "manifest", 0.85, "build.gradle", "uses lettuce-core"),
  E("identity-svc", "postgresql", "data", "manifest", 0.85, "build.gradle", "uses postgresql"),
  E("notifications", "twilio", "api", "manifest", 0.85, "package.json", "uses twilio"),
  E("notifications", "kafka", "event", "manifest", 0.85, "package.json", "uses kafkajs"),
  E("notifications", "identity-svc", "api", "catalog", 0.95, "catalog-info.yaml", "dependsOn component:identity-svc"),
  E("pricing-engine", "postgresql", "data", "manifest", 0.85, "pom.xml", "uses postgresql"),
  E("search-indexer", "kafka", "event", "manifest", 0.85, "requirements.txt", "uses confluent-kafka"),
];

export const demoGraph: DependencyGraph = { version: GRAPH_VERSION, origin: "demo", nodes, edges: mergeEdges(edges) };
