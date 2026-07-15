export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string; // JSON string
  };
}

export type Message =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, any>; // JSON schema
}

export interface GenerateOptions {
  temperature?: number;
  maxTokens?: number;
  model?: string;
}

export interface LLMResponse {
  content: string | null;
  tool_calls?: ToolCall[];
}

export interface StreamChunk {
  text?: string;
  toolCallDeltas?: Array<{
    index: number;
    id?: string;
    name?: string;
    arguments?: string;
  }>;
  finishReason?: string | null;
}

export interface LLMProvider {
  readonly name: string;
  generate(
    messages: Message[],
    tools: ToolDefinition[],
    options?: GenerateOptions
  ): Promise<LLMResponse>;

  stream(
    messages: Message[],
    tools: ToolDefinition[],
    options?: GenerateOptions
  ): AsyncIterable<StreamChunk>;
}
