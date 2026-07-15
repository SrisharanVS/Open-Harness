import { describe, it, expect } from "vitest";
import { z } from "zod";
import { ToolRegistry } from "../src/tools/ToolRegistry.js";
import { tool } from "../src/tools/Tool.js";
import { defaultTools } from "../src/tools/BuiltinTools.js";

describe("Tool Registry and Tool framework", () => {
  it("should register and execute tools", async () => {
    const registry = new ToolRegistry();
    const testTool = tool({
      name: "hello",
      description: "Say hello",
      schema: z.object({
        name: z.string().describe("Your name"),
      }),
      async execute(args) {
        return `Hello, ${args.name}!`;
      },
    });

    registry.register(testTool);

    const lookup = registry.get("hello");
    expect(lookup).toBeDefined();
    expect(lookup?.name).toBe("hello");

    const result = await registry.execute("hello", { name: "Antigravity" });
    expect(result).toBe("Hello, Antigravity!");
  });

  it("should validate tool arguments and throw on failure", async () => {
    const registry = new ToolRegistry();
    const testTool = tool({
      name: "square",
      description: "Square a number",
      schema: z.object({
        num: z.number(),
      }),
      async execute(args) {
        return String(args.num * args.num);
      },
    });

    registry.register(testTool);

    await expect(
      registry.execute("square", { num: "not a number" })
    ).rejects.toThrow();
  });

  it("should generate correct JSON schema formats", () => {
    const testTool = tool({
      name: "complex",
      description: "A complex schema test",
      schema: z.object({
        str: z.string().describe("string desc"),
        num: z.number().optional().describe("number desc"),
        bool: z.boolean(),
        arr: z.array(z.string()),
        enumVal: z.enum(["a", "b", "c"]),
      }),
      async execute() {
        return "";
      },
    });

    const registry = new ToolRegistry();
    registry.register(testTool);
    const definitions = registry.getDefinitions();

    expect(definitions[0].name).toBe("complex");
    expect(definitions[0].description).toBe("A complex schema test");
    
    const params = definitions[0].parameters;
    expect(params.type).toBe("object");
    expect(params.properties.str.type).toBe("string");
    expect(params.properties.str.description).toBe("string desc");
    expect(params.properties.num.type).toBe("number");
    expect(params.properties.bool.type).toBe("boolean");
    expect(params.properties.arr.type).toBe("array");
    expect(params.properties.arr.items.type).toBe("string");
    expect(params.properties.enumVal.type).toBe("string");
    expect(params.properties.enumVal.enum).toEqual(["a", "b", "c"]);
  });

  it("should have all built-in tools registered and validated", () => {
    expect(defaultTools.length).toBe(8);
    const names = defaultTools.map((t) => t.name);
    expect(names).toContain("read_file");
    expect(names).toContain("write_file");
    expect(names).toContain("create_file");
    expect(names).toContain("delete_file");
    expect(names).toContain("list_directory");
    expect(names).toContain("search_files");
    expect(names).toContain("grep_text");
    expect(names).toContain("run_shell_command");
  });
});
