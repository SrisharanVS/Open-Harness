import OpenAI from "openai";
import {
  LLMProvider,
  Message,
  ToolDefinition,
  GenerateOptions,
  LLMResponse,
  StreamChunk,
  ToolCall,
} from "./LLMProvider.js";
import { withRetry } from "../utils/retry.js";

export class OpenAICompatibleProvider implements LLMProvider {
  readonly name: string;
  private client: OpenAI;

  constructor(
    name = "openai-compatible",
    baseURL = "http://localhost:8080/v1",
    apiKey = "local-key"
  ) {
    this.name = name;
    this.client = new OpenAI({
      baseURL,
      apiKey,
    });
  }

  private mapMessages(messages: Message[]): OpenAI.Chat.ChatCompletionMessageParam[] {
    return messages.map((m) => {
      if (m.role === "system") {
        return { role: "system", content: m.content };
      }
      if (m.role === "user") {
        return { role: "user", content: m.content };
      }
      if (m.role === "assistant") {
        const mapped: OpenAI.Chat.ChatCompletionAssistantMessageParam = {
          role: "assistant",
          content: m.content,
        };
        if (m.tool_calls) {
          mapped.tool_calls = m.tool_calls.map((tc) => ({
            id: tc.id,
            type: "function",
            function: {
              name: tc.function.name,
              arguments: tc.function.arguments,
            },
          }));
        }
        return mapped;
      }
      if (m.role === "tool") {
        return {
          role: "tool",
          tool_call_id: m.tool_call_id,
          content: m.content,
        };
      }
      throw new Error(`Unknown message role: ${(m as any).role}`);
    });
  }

  private mapTools(tools: ToolDefinition[]): OpenAI.Chat.ChatCompletionTool[] | undefined {
    if (tools.length === 0) return undefined;
    return tools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));
  }

  public async generate(
    messages: Message[],
    tools: ToolDefinition[],
    options?: GenerateOptions
  ): Promise<LLMResponse> {
    const model = options?.model || "local-model";
    const mappedMsgs = this.mapMessages(messages);
    const mappedTools = this.mapTools(tools);

    const response = await withRetry(() =>
      this.client.chat.completions.create({
        model,
        messages: mappedMsgs,
        tools: mappedTools,
        temperature: options?.temperature ?? 0,
        max_completion_tokens: options?.maxTokens,
      })
    );

    const message = response.choices[0]?.message;
    if (!message) {
      throw new Error("Empty response from local model endpoint.");
    }

    const toolCalls: ToolCall[] | undefined = message.tool_calls?.map((tc) => ({
      id: tc.id,
      type: "function",
      function: {
        name: tc.function.name,
        arguments: tc.function.arguments,
      },
    }));

    return {
      content: message.content || null,
      tool_calls: toolCalls,
    };
  }

  public async *stream(
    messages: Message[],
    tools: ToolDefinition[],
    options?: GenerateOptions
  ): AsyncIterable<StreamChunk> {
    const model = options?.model || "local-model";
    const mappedMsgs = this.mapMessages(messages);
    const mappedTools = this.mapTools(tools);

    const stream = await withRetry(() =>
      this.client.chat.completions.create({
        model,
        messages: mappedMsgs,
        tools: mappedTools,
        stream: true,
        temperature: options?.temperature ?? 0,
        max_completion_tokens: options?.maxTokens,
      })
    );

    for await (const chunk of stream) {
      const choice = chunk.choices[0];
      if (!choice) continue;

      const text = choice.delta?.content || undefined;
      const toolCallDeltas = choice.delta?.tool_calls?.map((tc) => ({
        index: tc.index,
        id: tc.id,
        name: tc.function?.name,
        arguments: tc.function?.arguments,
      }));

      yield {
        text,
        toolCallDeltas,
        finishReason: choice.finish_reason,
      };
    }
  }
}
