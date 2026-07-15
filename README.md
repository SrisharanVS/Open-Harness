# Minimal TS Coding Agent

A lightweight, provider-agnostic autonomous coding agent built in Node.js and TypeScript. Inspired by the architecture of PI, this project serves as a clean, educational reference for building modern agentic systems like Claude Code or Gemini CLI.

The codebase is intentionally small (~2,500 lines) and optimized for readability, with zero unnecessary abstractions, dependency injection frameworks, or bloated orchestrators.

---

## 🏗 Architecture Overview

The agent utilizes a clean, modular design centered around a pure, asynchronous reasoning loop and provider/tool interfaces.

```
                  +-----------------------------------------+
                  |               User Input                |
                  +-----------------------------------------+
                                       |
                                       v
                  +-----------------------------------------+
                  |                Agent.ts                 |
                  |  - Coordinates Conversation             |
                  |  - Loads system template + context      |
                  +-----------------------------------------+
                                       |
                                       v
                  +-----------------------------------------+
                  |             AgentLoop.ts                | <========================+
                  |  - Pure execution control loop          |                          ||
                  +-----------------------------------------+                          ||
                    /                                     \                            ||
                   /                                       \                           ||
                  v                                         v                          || (Iterative Loop)
  +-------------------------------+         +-------------------------------+          ||
  |         LLMProvider           |         |         ToolRegistry          |          ||
  |  (OpenAI / Gemini)            |         |  - Validates schemas (Zod)    |          ||
  |  - Streams response deltas    |         |  - Matches/routes execution   |          ||
  +-------------------------------+         +-------------------------------+          ||
                  \                                         /                          ||
                   \                                       /                           ||
                    v                                     v                            ||
                  +-----------------------------------------+                          ||
                  |          Update Conversation            |                          ||
                  |  - Add assistant response               |                          ||
                  |  - Add tool outputs                     | =========================+
                  +-----------------------------------------+
                                       | (No more tool calls / Max iterations hit)
                                       v
                  +-----------------------------------------+
                  |            Output to User               |
                  +-----------------------------------------+
```

### Key Components

- **`Agent` (`src/agent/Agent.ts`)**: The orchestrator that manages conversational state, initializes the LLM provider, builds the prompt context, and executes the loop.
- **`AgentLoop` (`src/agent/AgentLoop.ts`)**: A pure async function embodying the reason-tool-execute loop. It handles token streaming, tool call accumulation, concurrent tool execution, and handles errors.
- **`LLMProvider` (`src/providers/`)**: The provider interface, implemented for OpenAI (using `openai` SDK) and Gemini (using `@google/genai` SDK).
- **`ToolRegistry` (`src/tools/`)**: Manages tool registration, translates Zod schemas to standard JSON schemas, validates input arguments, and routes invocations.
- **`ProjectContext` (`src/project/ProjectContext.ts`)**: Auto-detects the repository root using markers (like `.git` or `package.json`), generates a 2-level directory tree, and loads configs/readmes to inject into the system prompt.

---

## 🛠 Features

1. **Autonomous Reasoning Loop**: The agent iteratively invokes tools and processes their results until it completes the task or hits the iteration limit.
2. **Provider-Agnostic**: Easily switch between OpenAI (`gpt-4o`) and Gemini (`gemini-2.5-flash`) at startup.
3. **Lightweight Project Discovery**: Grabs only essential configuration and README files at startup instead of bloating context with the entire codebase.
4. **Token Streaming**: Real-time token streaming supported across both Gemini and OpenAI.
5. **Robust Local Tools**:
   - `read_file`: Reads files with optional line range.
   - `write_file`: Overwrites files.
   - `create_file`: Creates new files and folder parents.
   - `delete_file`: Deletes files.
   - `list_directory`: Lists directory contents.
   - `search_files`: Substring filename search.
   - `grep_text`: Full-text search.
   - `run_shell_command`: Runs arbitrary terminal commands.
6. **Error Handling**: Graceful recovery from missing API keys, rate limits (via exponential backoff retries), invalid tool arguments, and failing terminal commands.

---

## 🚀 Getting Started

### Installation

1. Clone the repository and navigate inside:
   ```bash
   git clone <repo-url>
   cd nano-agent
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Build the TypeScript source:
   ```bash
   npm run build
   ```

### Configuration

Set up your API keys in your environment variables:

```bash
export OPENAI_API_KEY="your-openai-api-key"
export GEMINI_API_KEY="your-gemini-api-key"
```

---

## 📖 Examples & CLI Usage

Compile first (`npm run build`), then execute using the node binary.

### 1. Interactive Chat Mode
Starts an interactive terminal session where conversation history is preserved:
```bash
node dist/cli/index.js chat
```
*Specify provider and model:*
```bash
node dist/cli/index.js --provider gemini --model gemini-2.5-flash chat
```

### 2. One-shot Task Execution
Provide a single command/goal to execute:
```bash
node dist/cli/index.js "Find all import statements in src/agent/Agent.ts and list them"
```

### 3. Verbose Mode
Prints full tool execution outputs (useful for debugging):
```bash
node dist/cli/index.js --verbose "List the package version of commander in package.json"
```

### 4. Non-Streaming Mode
Wait for the complete chunk from the LLM before printing:
```bash
node dist/cli/index.js --no-stream "Explain what this project does"
```

### 5. Running with Local Models (llama.cpp, Ollama, LM Studio)
`llama.cpp` and other tools serve an OpenAI-compatible API. You can run the agent locally without any cloud API keys:

1. Start your local server (e.g. `llama-server` on port 8080 or Ollama on port 11434).
2. Run the agent using the `llamacpp` provider option:
```bash
node dist/cli/index.js -p llamacpp --model "your-model-name" chat
```
*Custom base URL (default is `http://localhost:8080/v1`):*
```bash
node dist/cli/index.js -p llamacpp -u "http://localhost:11434/v1" --model "llama3" chat
```

---

## 🔌 Extensibility Guide

### Adding a New Provider

To add a new LLM provider (e.g., Anthropic or local Ollama), implement the `LLMProvider` interface:

```typescript
// src/providers/OllamaProvider.ts
import { LLMProvider, Message, ToolDefinition, GenerateOptions, LLMResponse, StreamChunk } from "./LLMProvider.js";

export class OllamaProvider implements LLMProvider {
  readonly name = "ollama";

  async generate(messages: Message[], tools: ToolDefinition[], options?: GenerateOptions): Promise<LLMResponse> {
    // ... Custom call implementation ...
  }

  async *stream(messages: Message[], tools: ToolDefinition[], options?: GenerateOptions): AsyncIterable<StreamChunk> {
    // ... Yield StreamChunk deltas ...
  }
}
```

### Adding a New Tool

Create tools using the `tool` helper function and register them in the registry:

```typescript
import { z } from "zod";
import { tool } from "./Tool.js";

export const getTimeTool = tool({
  name: "get_current_time",
  description: "Get the current system time.",
  schema: z.object({
    timezone: z.string().optional().describe("Timezone string, e.g. UTC, EST"),
  }),
  async execute(args) {
    return new Date().toLocaleTimeString("en-US", { timeZone: args.timezone });
  },
});
```

---

## 🧪 Testing

Running the Vitest unit tests:

```bash
npm test
```
The test suite covers:
- **Provider Abstraction**: Initializations and interface contracts.
- **Tool Registry**: Zod validations, parameter mapping, schema conversions, and execution.
- **Project Discovery**: Root directory resolution and lightweight file loader.
- **Autonomous Agent Loop**: Mocked providers validating multi-turn tool calling and max iteration limit.
- **Conversation Memory**: Storage and message list mutations.
