import { describe, it, expect, vi } from "vitest";
import { OpenAIProvider } from "../src/providers/OpenAIProvider.js";
import { GeminiProvider } from "../src/providers/GeminiProvider.js";
import { OpenAICompatibleProvider } from "../src/providers/OpenAICompatibleProvider.js";

// Minimal tests for provider initialization
describe("LLM Providers", () => {
  it("should initialize OpenAIProvider correctly", () => {
    const provider = new OpenAIProvider("test-api-key");
    expect(provider.name).toBe("openai");
    expect(provider.generate).toBeDefined();
    expect(provider.stream).toBeDefined();
  });

  it("should initialize GeminiProvider correctly", () => {
    const provider = new GeminiProvider("test-api-key");
    expect(provider.name).toBe("gemini");
    expect(provider.generate).toBeDefined();
    expect(provider.stream).toBeDefined();
  });

  it("should initialize OpenAICompatibleProvider correctly", () => {
    const provider = new OpenAICompatibleProvider("llamacpp", "http://localhost:8080/v1", "test-key");
    expect(provider.name).toBe("llamacpp");
    expect(provider.generate).toBeDefined();
    expect(provider.stream).toBeDefined();
  });
});
