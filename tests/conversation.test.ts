import { describe, it, expect } from "vitest";
import { Conversation } from "../src/memory/Conversation.js";

describe("Conversation Memory", () => {
  it("should initialize empty", () => {
    const convo = new Conversation();
    expect(convo.getAll().length).toBe(0);
  });

  it("should support adding messages with diverse roles", () => {
    const convo = new Conversation();
    convo.add({ role: "system", content: "You are an agent." });
    convo.add({ role: "user", content: "Hello!" });
    convo.add({ role: "assistant", content: "Hi there!", tool_calls: [] });
    convo.add({
      role: "tool",
      tool_call_id: "123",
      name: "tool_a",
      content: "output",
    });

    const msgs = convo.getAll();
    expect(msgs.length).toBe(4);
    expect(msgs[0].role).toBe("system");
    expect(msgs[1].role).toBe("user");
    expect(msgs[2].role).toBe("assistant");
    expect(msgs[3].role).toBe("tool");
  });

  it("should support popping the last message", () => {
    const convo = new Conversation();
    convo.add({ role: "user", content: "one" });
    convo.add({ role: "user", content: "two" });

    const popped = convo.removeLast();
    expect(popped?.content).toBe("two");
    expect(convo.getAll().length).toBe(1);
    expect(convo.getAll()[0].content).toBe("one");
  });

  it("should support clearing messages", () => {
    const convo = new Conversation();
    convo.add({ role: "user", content: "one" });
    convo.clear();
    expect(convo.getAll().length).toBe(0);
  });
});
