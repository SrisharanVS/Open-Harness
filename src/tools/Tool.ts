import { z } from "zod";
import { ToolDefinition } from "../providers/LLMProvider.js";

export interface Tool<T extends z.ZodObject<any> = z.ZodObject<any>> {
  name: string;
  description: string;
  schema: T;
  execute(args: z.infer<T>): Promise<string>;
}

export function tool<T extends z.ZodObject<any>>(options: {
  name: string;
  description: string;
  schema: T;
  execute(args: z.infer<T>): Promise<string>;
}): Tool<T> {
  return options;
}

export function zodToJsonSchema(schema: z.ZodTypeAny): any {
  const description = schema.description || (schema as any)._def?.description;

  if (schema instanceof z.ZodObject) {
    const properties: Record<string, any> = {};
    const required: string[] = [];

    for (const [key, val] of Object.entries(schema.shape)) {
      const isOptional =
        val instanceof z.ZodOptional ||
        (val as any)._def?.typeName === "ZodOptional";
      const innerSchema = isOptional
        ? (val as z.ZodOptional<any>).unwrap()
        : (val as z.ZodTypeAny);

      properties[key] = zodToJsonSchema(innerSchema);
      if (!isOptional) {
        required.push(key);
      }
    }

    return {
      type: "object",
      properties,
      ...(required.length > 0 ? { required } : {}),
      ...(description ? { description } : {}),
    };
  }

  if (schema instanceof z.ZodString) {
    return {
      type: "string",
      ...(description ? { description } : {}),
    };
  }

  if (schema instanceof z.ZodNumber) {
    return {
      type: "number",
      ...(description ? { description } : {}),
    };
  }

  if (schema instanceof z.ZodBoolean) {
    return {
      type: "boolean",
      ...(description ? { description } : {}),
    };
  }

  if (schema instanceof z.ZodArray) {
    return {
      type: "array",
      items: zodToJsonSchema(schema.element),
      ...(description ? { description } : {}),
    };
  }

  if (schema instanceof z.ZodOptional) {
    return zodToJsonSchema(schema.unwrap());
  }

  if (schema instanceof z.ZodEnum) {
    return {
      type: "string",
      enum: schema.options,
      ...(description ? { description } : {}),
    };
  }

  // Fallback
  return {
    type: "string",
    ...(description ? { description } : {}),
  };
}

export function getToolDefinition(tool: Tool): ToolDefinition {
  const jsonSchema = zodToJsonSchema(tool.schema);
  return {
    name: tool.name,
    description: tool.description,
    parameters: jsonSchema,
  };
}
