import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { LLMProvider, Message } from "../providers/LLMProvider.js";
import { Conversation } from "../memory/Conversation.js";
import { ToolRegistry } from "../tools/ToolRegistry.js";
import { Tool } from "../tools/Tool.js";
import { defaultTools } from "../tools/BuiltinTools.js";
import { runAgentLoop, LoopEvent } from "./AgentLoop.js";
import { discoverProject, ProjectContext } from "../project/ProjectContext.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface AgentOptions {
  provider: LLMProvider;
  tools?: Tool[];
  systemPromptPath?: string;
  verbose?: boolean;
  model?: string;
  temperature?: number;
  maxIterations?: number;
}

export class Agent {
  private provider: LLMProvider;
  private registry: ToolRegistry;
  private conversation: Conversation;
  private systemPromptPath: string;
  private verbose: boolean;
  private model?: string;
  private temperature?: number;
  private maxIterations?: number;

  constructor(options: AgentOptions) {
    this.provider = options.provider;
    this.registry = new ToolRegistry();
    this.conversation = new Conversation();
    this.verbose = options.verbose ?? false;
    this.model = options.model;
    this.temperature = options.temperature;
    this.maxIterations = options.maxIterations;

    // Register tools
    const tools = options.tools || defaultTools;
    for (const t of tools) {
      this.registry.register(t);
    }

    // Default system prompt path
    this.systemPromptPath =
      options.systemPromptPath || path.resolve(__dirname, "../prompts/coding.md");
  }

  public getConversation(): Conversation {
    return this.conversation;
  }

  public getRegistry(): ToolRegistry {
    return this.registry;
  }

  private async loadSystemPrompt(projectContext: ProjectContext): Promise<string> {
    let template = "";
    try {
      template = await fs.readFile(this.systemPromptPath, "utf-8");
    } catch (err) {
      // Fallback system prompt if file not found
      template = `You are a helpful coding assistant.
Current Date: {{DATE}}
Current CWD: {{CWD}}
Project Root: {{PROJECT_ROOT}}

Guidelines:
- Use tools to inspect and modify the project.
- Write clean and correct code.
`;
    }

    const dateStr = new Date().toISOString().split("T")[0];
    const cwd = process.cwd();

    // Context formatting
    const contextFilesStr = projectContext.contextFiles
      .map((f) => `### File: ${f.path}\n\`\`\`\n${f.content}\n\`\`\``)
      .join("\n\n");

    return template
      .replace(/{{DATE}}/g, dateStr)
      .replace(/{{CWD}}/g, cwd)
      .replace(/{{PROJECT_ROOT}}/g, projectContext.root)
      .replace(/{{PROJECT_FILES}}/g, projectContext.directoryTree)
      .replace(/{{PROJECT_CONTEXT_FILES}}/g, contextFilesStr);
  }

  public async run(
    task: string,
    eventHandler?: (event: LoopEvent) => void
  ): Promise<void> {
    // 1. Gather project context
    const projectContext = await discoverProject(process.cwd());

    // 2. Load and build system prompt
    const systemPrompt = await this.loadSystemPrompt(projectContext);

    // 3. Set up conversation history
    this.conversation.clear();
    this.conversation.add({ role: "system", content: systemPrompt });
    this.conversation.add({ role: "user", content: task });

    // 4. Run the autonomous loop
    await runAgentLoop(
      this.provider,
      this.conversation,
      this.registry,
      {
        maxIterations: this.maxIterations,
        temperature: this.temperature,
        model: this.model,
      },
      (event) => {
        if (eventHandler) {
          eventHandler(event);
        }
      }
    );
  }

  public async chat(
    task: string,
    eventHandler?: (event: LoopEvent) => void
  ): Promise<void> {
    // 1. Gather project context
    const projectContext = await discoverProject(process.cwd());

    // 2. Load and build system prompt (only if history is empty)
    if (this.conversation.getAll().length === 0) {
      const systemPrompt = await this.loadSystemPrompt(projectContext);
      this.conversation.add({ role: "system", content: systemPrompt });
    }

    // 3. Add user input
    this.conversation.add({ role: "user", content: task });

    // 4. Run the autonomous loop
    await runAgentLoop(
      this.provider,
      this.conversation,
      this.registry,
      {
        maxIterations: this.maxIterations,
        temperature: this.temperature,
        model: this.model,
      },
      (event) => {
        if (eventHandler) {
          eventHandler(event);
        }
      }
    );
  }
}
