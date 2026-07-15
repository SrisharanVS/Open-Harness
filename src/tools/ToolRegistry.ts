import { Tool, getToolDefinition } from "./Tool.js";
import { ToolDefinition } from "../providers/LLMProvider.js";

export class ToolRegistry {
  private tools: Map<string, Tool> = new Map();

  public register(tool: Tool): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool with name "${tool.name}" is already registered.`);
    }
    this.tools.set(tool.name, tool);
  }

  public get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  public list(): Tool[] {
    return Array.from(this.tools.values());
  }

  public getDefinitions(): ToolDefinition[] {
    return this.list().map(getToolDefinition);
  }

  public async execute(name: string, args: Record<string, any>): Promise<string> {
    const tool = this.get(name);
    if (!tool) {
      throw new Error(`Tool "${name}" not found.`);
    }

    // Validate using Zod schema
    const parsed = await tool.schema.safeParseAsync(args);
    if (!parsed.success) {
      throw new Error(`Invalid arguments for tool "${name}": ${parsed.error.message}`);
    }

    return await tool.execute(parsed.data);
  }
}
