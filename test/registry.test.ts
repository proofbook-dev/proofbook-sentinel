import { describe, expect, it } from "vitest";
import { classify, normalizePath, setExtraHosts } from "../src/registry.js";

describe("classify", () => {
  it("matches known providers on host and path", () => {
    expect(classify("api.openai.com", "/v1/chat/completions")).toEqual({
      provider: "openai",
      knownProvider: true,
    });
    expect(classify("api.anthropic.com", "/v1/messages")).toEqual({
      provider: "anthropic",
      knownProvider: true,
    });
  });

  it("requires the path to look like a model API call", () => {
    expect(classify("openrouter.ai", "/")).toBeNull();
    expect(classify("openrouter.ai", "/pricing")).toBeNull();
    expect(classify("openrouter.ai", "/api/v1/chat/completions")).toEqual({
      provider: "openrouter",
      knownProvider: true,
    });
  });

  it("matches wildcard hosts", () => {
    expect(classify("myresource.openai.azure.com", "/openai/v1/chat/completions")).toEqual({
      provider: "azure-openai",
      knownProvider: true,
    });
    expect(
      classify("bedrock-runtime.eu-west-1.amazonaws.com", "/model/anthropic.claude/invoke"),
    ).toEqual({ provider: "aws-bedrock", knownProvider: true });
    expect(
      classify("europe-west4-aiplatform.googleapis.com", "/v1/projects/x/models/y:generateContent"),
    ).toEqual({ provider: "google", knownProvider: true });
  });

  it("counts unknown hosts with LLM path shapes as unknown_provider", () => {
    expect(classify("llm.internal.acme.com", "/v1/chat/completions")).toEqual({
      provider: "unknown_provider",
      knownProvider: false,
    });
  });

  it("ignores unknown hosts with unrelated paths", () => {
    expect(classify("api.stripe.com", "/v1/charges")).toBeNull();
  });

  it("ignores ports and case on known hosts", () => {
    expect(classify("API.OPENAI.COM:443", "/v1/chat/completions")).toEqual({
      provider: "openai",
      knownProvider: true,
    });
  });

  it("covers cohere-style embed and rerank shapes", () => {
    expect(classify("api.cohere.com", "/v2/embed")).toEqual({
      provider: "cohere",
      knownProvider: true,
    });
    expect(classify("api.cohere.com", "/v2/rerank")).toEqual({
      provider: "cohere",
      knownProvider: true,
    });
  });

  it("honours extraHosts including ports", () => {
    setExtraHosts(["localhost:11434", "llm.internal.acme.com"]);
    expect(classify("localhost:11434", "/api/chat")).toEqual({
      provider: "custom",
      knownProvider: true,
    });
    expect(classify("llm.internal.acme.com", "/v1/completions")).toEqual({
      provider: "custom",
      knownProvider: true,
    });
    setExtraHosts([]);
  });
});

describe("normalizePath", () => {
  it("drops query strings and fragments entirely", () => {
    expect(normalizePath("/v1/messages?api-version=2024#x")).toBe("/v1/messages");
  });

  it("strips prefixed identifiers", () => {
    expect(normalizePath("/v1/messages/msg_abc123XYZ89")).toBe("/v1/messages/:id");
    expect(normalizePath("/v1/threads/thread_9f8e7d6c5b4a/runs/run_1a2b3c4d5e")).toBe(
      "/v1/threads/:id/runs/:id",
    );
  });

  it("strips uuids, hashes and numeric ids", () => {
    expect(normalizePath("/v1/batches/123456")).toBe("/v1/batches/:id");
    expect(normalizePath("/jobs/6f9619ff-8b86-4d11-b42d-00c04fc964ff")).toBe("/jobs/:id");
    expect(normalizePath("/blobs/47f1a01bf062c1349bcd1a01bf062c13")).toBe("/blobs/:id");
  });

  it("keeps Google verb suffixes readable", () => {
    expect(normalizePath("/v1beta/models/gemini-pro:generateContent")).toBe(
      "/v1beta/models/gemini-pro:generateContent",
    );
  });
});
