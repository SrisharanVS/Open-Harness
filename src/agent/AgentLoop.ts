import { LLMProvider, Message, ToolCall } from "../providers/LLMProvider.js";
import { ToolRegistry } from "../tools/ToolRegistry.js";
import { Conversation } from "../memory/Conversation.js";

export interface LoopEvent {
  type: "text" | "tool_call_start" | "tool_call_end" | "iteration_start" | "iteration_end";
  text?: string;
  toolCallName?: string;
  toolCallArgs?: any;
  toolResult?: string;
  iteration?: number;
}

export interface LoopOptions {
  maxIterations?: number;
  temperature?: number;
  model?: string;
}

export async function runAgentLoop(
  provider: LLMProvider,
  conversation: Conversation,
  registry: ToolRegistry,
  options: LoopOptions,
  emit: (event: LoopEvent) => void
): Promise<void> {
  const maxIterations = options.maxIterations || 10;
  let iteration = 0;

  while (iteration < maxIterations) {
    iteration++;
    emit({ type: "iteration_start", iteration });

    const messages = conversation.getAll();
    const tools = registry.getDefinitions();

    // Call provider stream
    const chunkStream = provider.stream(messages, tools, {
      temperature: options.temperature,
      model: options.model,
    });

    let accumulatedText = "";
    const toolCallsAccumulated: Array<{
      id?: string;
      name?: string;
      arguments: string;
    }> = [];

    for await (const chunk of chunkStream) {
      if (chunk.text) {
        accumulatedText += chunk.text;
        emit({ type: "text", text: chunk.text });
      }

      if (chunk.toolCallDeltas) {
        for (const delta of chunk.toolCallDeltas) {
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

    // Map accumulated tool calls to standard ToolCall interface
    const toolCalls: ToolCall[] = [];
    for (const acc of toolCallsAccumulated) {
      if (acc && acc.name) {
        toolCalls.push({
          id: acc.id || `call_${acc.name}_${Date.now()}`,
          type: "function",
          function: {
            name: acc.name,
            arguments: acc.arguments,
          },
        });
      }
    }

    // Add assistant message to history
    const assistantMessage: Message = {
      role: "assistant",
      content: accumulatedText || null,
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
    };
    conversation.add(assistantMessage);

    emit({ type: "iteration_end", iteration });

    // If no tool calls, the task is complete
    if (toolCalls.length === 0) {
      break;
    }

    // Execute tool calls
    const toolResults = await Promise.all(
      toolCalls.map(async (tc) => {
        emit({
          type: "tool_call_start",
          toolCallName: tc.function.name,
          toolCallArgs: tc.function.arguments,
        });

        let result: string;
        try {
          const parsedArgs = JSON.parse(tc.function.arguments || "{}");
          result = await registry.execute(tc.function.name, parsedArgs);
        } catch (err: any) {
          result = `Error executing tool "${tc.function.name}": ${err.message}`;
        }

        emit({
          type: "tool_call_end",
          toolCallName: tc.function.name,
          toolResult: result,
        });

        return {
          role: "tool" as const,
          tool_call_id: tc.id,
          name: tc.function.name,
          content: result,
        };
      })
    );

    // Append all tool results to conversation
    for (const result of toolResults) {
      conversation.add(result);
    }
  }

  if (iteration >= maxIterations) {
    throw new Error(`Agent stopped: reached maximum iterations (${maxIterations}).`);
  }
}
