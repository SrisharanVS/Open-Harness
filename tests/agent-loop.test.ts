import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { runAgentLoop, LoopEvent } from "../src/agent/AgentLoop.js";
import { Conversation } from "../src/memory/Conversation.js";
import { ToolRegistry } from "../src/tools/ToolRegistry.js";
import { tool } from "../src/tools/Tool.js";
import { LLMProvider, StreamChunk } from "../src/providers/LLMProvider.js";

// Helper to construct a mock provider that yields chunks
function createMockProvider(chunksList: StreamChunk[][]): LLMProvider {
  let callCount = 0;
  return {
    name: "mock-llm",
    generate: async () => ({ content: "" }),
    stream: function* () {
      const chunks = chunksList[callCount++] || [];
      for (const chunk of chunks) {
        yield chunk;
      }
    } as any,
  };
}

describe("Autonomous Agent Loop", () => {
  it("should terminate in one iteration when no tools are called", async () => {
    const provider = createMockProvider([
      [{ text: "Hello! " }, { text: "How can I help you today?" }],
    ]);
    const conversation = new Conversation([{ role: "user", content: "Hi" }]);
    const registry = new ToolRegistry();
    const events: LoopEvent[] = [];

    await runAgentLoop(
      provider,
      conversation,
      registry,
      { maxIterations: 5 },
      (e) => events.push(e)
    );

    // Iteration start, text updates, iteration end
    expect(events.filter((e) => e.type === "iteration_start").length).toBe(1);
    expect(events.filter((e) => e.type === "iteration_end").length).toBe(1);

    const messages = conversation.getAll();
    // 1 user input + 1 assistant output
    expect(messages.length).toBe(2);
    expect(messages[1].role).toBe("assistant");
    expect(messages[1].content).toBe("Hello! How can I help you today?");
  });

  it("should run tools and loop until completion", async () => {
    // Turn 1: request get_weather tool
    // Turn 2: answer based on tool output
    const provider = createMockProvider([
      [
        {
          toolCallDeltas: [
            {
              index: 0,
              id: "call_1",
              name: "get_weather",
              arguments: '{"city": "San Francisco"}',
            },
          ],
        },
      ],
      [{ text: "The weather in SF is sunny." }],
    ]);

    const conversation = new Conversation([{ role: "user", content: "Weather in SF?" }]);
    const registry = new ToolRegistry();
    
    // Register tool
    registry.register(
      tool({
        name: "get_weather",
        description: "Get weather",
        schema: z.object({ city: z.string() }),
        async execute(args) {
          return `Weather in ${args.city} is sunny.`;
        },
      })
    );

    const events: LoopEvent[] = [];
    await runAgentLoop(
      provider,
      conversation,
      registry,
      { maxIterations: 5 },
      (e) => events.push(e)
    );

    // 2 iterations
    expect(events.filter((e) => e.type === "iteration_start").length).toBe(2);
    expect(events.some((e) => e.type === "tool_call_start" && e.toolCallName === "get_weather")).toBe(true);
    expect(events.some((e) => e.type === "tool_call_end" && e.toolResult === "Weather in San Francisco is sunny.")).toBe(true);

    const messages = conversation.getAll();
    // User message
    // Assistant tool call
    // Tool result message
    // Assistant final response
    expect(messages.length).toBe(4);
    expect(messages[1].role).toBe("assistant");
    expect(messages[1].tool_calls?.[0].function.name).toBe("get_weather");
    expect(messages[2].role).toBe("tool");
    expect(messages[2].content).toBe("Weather in San Francisco is sunny.");
    expect(messages[3].role).toBe("assistant");
    expect(messages[3].content).toBe("The weather in SF is sunny.");
  });

  it("should enforce max iterations guard", async () => {
    // Keep returning tool calls infinitely
    const provider = {
      name: "infinite-mock",
      generate: async () => ({ content: "" }),
      stream: function* () {
        yield {
          toolCallDeltas: [
            {
              index: 0,
              id: "call_inf",
              name: "dummy_tool",
              arguments: "{}",
            },
          ],
        };
      } as any,
    };

    const conversation = new Conversation([{ role: "user", content: "Run" }]);
    const registry = new ToolRegistry();
    registry.register(
      tool({
        name: "dummy_tool",
        description: "dummy",
        schema: z.object({}),
        async execute() {
          return "ok";
        },
      })
    );

    await expect(
      runAgentLoop(
        provider,
        conversation,
        registry,
        { maxIterations: 3 },
        () => {}
      )
    ).rejects.toThrow("reached maximum iterations (3)");
  });
});
