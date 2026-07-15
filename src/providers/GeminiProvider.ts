import { GoogleGenAI } from "@google/genai";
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

export class GeminiProvider implements LLMProvider {
  readonly name = "gemini";
  private ai: GoogleGenAI;

  constructor(apiKey?: string) {
    const key = apiKey || process.env.GEMINI_API_KEY;
    this.ai = new GoogleGenAI({ apiKey: key || "dummy-key" });
  }

  private mapMessages(messages: Message[]): {
    contents: any[];
    systemInstruction?: string;
  } {
    const contents: any[] = [];
    let systemInstruction = "";

    for (const m of messages) {
      if (m.role === "system") {
        systemInstruction += (systemInstruction ? "\n" : "") + m.content;
        continue;
      }

      if (m.role === "user") {
        contents.push({
          role: "user",
          parts: [{ text: m.content }],
        });
      } else if (m.role === "assistant") {
        const parts: any[] = [];
        if (m.content) {
          parts.push({ text: m.content });
        }
        if (m.tool_calls) {
          for (const tc of m.tool_calls) {
            parts.push({
              functionCall: {
                name: tc.function.name,
                args: JSON.parse(tc.function.arguments),
              },
            });
          }
        }
        contents.push({
          role: "model",
          parts,
        });
      } else if (m.role === "tool") {
        contents.push({
          role: "user",
          parts: [
            {
              functionResponse: {
                name: m.name,
                response: { result: m.content },
              },
            },
          ],
        });
      }
    }

    return {
      contents,
      ...(systemInstruction ? { systemInstruction } : {}),
    };
  }

  private mapTools(tools: ToolDefinition[]): any[] | undefined {
    if (tools.length === 0) return undefined;
    return [
      {
        functionDeclarations: tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        })),
      },
    ];
  }

  public async generate(
    messages: Message[],
    tools: ToolDefinition[],
    options?: GenerateOptions
  ): Promise<LLMResponse> {
    const model = options?.model || "gemini-2.5-flash";
    const { contents, systemInstruction } = this.mapMessages(messages);
    const geminiTools = this.mapTools(tools);

    const response = await withRetry(() =>
      this.ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          tools: geminiTools,
          temperature: options?.temperature ?? 0,
          maxOutputTokens: options?.maxTokens,
        },
      })
    );

    const text = response.text || null;
    let toolCalls: ToolCall[] | undefined;

    if (response.functionCalls && response.functionCalls.length > 0) {
      toolCalls = response.functionCalls.map((fc, i) => ({
        id: `gemini_call_${fc.name || ""}_${i}_${Date.now()}`,
        type: "function" as const,
        function: {
          name: fc.name || "",
          arguments: JSON.stringify(fc.args),
        },
      }));
    }

    return {
      content: text,
      tool_calls: toolCalls,
    };
  }

  public async *stream(
    messages: Message[],
    tools: ToolDefinition[],
    options?: GenerateOptions
  ): AsyncIterable<StreamChunk> {
    const model = options?.model || "gemini-2.5-flash";
    const { contents, systemInstruction } = this.mapMessages(messages);
    const geminiTools = this.mapTools(tools);

    const responseStream = await withRetry(() =>
      this.ai.models.generateContentStream({
        model,
        contents,
        config: {
          systemInstruction,
          tools: geminiTools,
          temperature: options?.temperature ?? 0,
          maxOutputTokens: options?.maxTokens,
        },
      })
    );

    for await (const chunk of responseStream) {
      const text = chunk.text || undefined;
      let toolCallDeltas: StreamChunk["toolCallDeltas"];

      if (chunk.functionCalls && chunk.functionCalls.length > 0) {
        toolCallDeltas = chunk.functionCalls.map((fc, i) => ({
          index: i,
          id: `gemini_call_${fc.name || ""}_${i}_${Date.now()}`,
          name: fc.name || "",
          arguments: JSON.stringify(fc.args),
        }));
      }

      yield {
        text,
        toolCallDeltas,
        finishReason: null, // Gemini doesn't report finish reason per chunk in the same way, we can resolve at the end
      };
    }
  }
}
