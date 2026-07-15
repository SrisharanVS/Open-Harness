#!/usr/bin/env node

import { Command } from "commander";
import * as readline from "node:readline";
import { OpenAIProvider } from "../providers/OpenAIProvider.js";
import { GeminiProvider } from "../providers/GeminiProvider.js";
import { OpenAICompatibleProvider } from "../providers/OpenAICompatibleProvider.js";
import { Agent } from "../agent/Agent.js";
import { Logger } from "../utils/logger.js";
import { LoopEvent } from "../agent/AgentLoop.js";

const program = new Command();
const logger = new Logger(false);

program
  .name("nano-agent")
  .description("A minimal, autonomous TypeScript coding agent inspired by PI.")
  .version("1.0.0")
  .option(
    "-p, --provider <provider>",
    "LLM provider to use (openai, gemini, or llamacpp)",
    "openai"
  )
  .option("-m, --model <model>", "Model name override")
  .option("-s, --system <path>", "Path to custom system prompt template")
  .option("-u, --base-url <url>", "Base URL for local compatible providers (e.g. llamacpp)", "http://localhost:8080/v1")
  .option("-v, --verbose", "Enable verbose mode (print full tool outputs)", false)
  .option("--no-stream", "Disable response token streaming (print output per iteration)", false)
  .argument("[task]", "One-shot task description to execute")
  .action(async (task, options) => {
    logger.setVerbose(options.verbose);

    const providerName = options.provider.toLowerCase();
    let provider;

    // Check API Keys
    if (providerName === "openai") {
      if (!process.env.OPENAI_API_KEY) {
        logger.error("Missing OPENAI_API_KEY environment variable. Please set it to proceed.");
        process.exit(1);
      }
      provider = new OpenAIProvider(process.env.OPENAI_API_KEY);
    } else if (providerName === "gemini") {
      if (!process.env.GEMINI_API_KEY) {
        logger.error("Missing GEMINI_API_KEY environment variable. Please set it to proceed.");
        process.exit(1);
      }
      provider = new GeminiProvider(process.env.GEMINI_API_KEY);
    } else if (providerName === "llamacpp" || providerName === "openai-compatible") {
      provider = new OpenAICompatibleProvider("llamacpp", options.baseUrl, "no-key");
    } else {
      logger.error(`Unsupported provider: "${options.provider}". Choose 'openai', 'gemini', or 'llamacpp'.`);
      process.exit(1);
    }

    // Set up agent
    const agent = new Agent({
      provider,
      systemPromptPath: options.system,
      verbose: options.verbose,
      model: options.model,
    });

    const isStreamingDisabled = options.stream === false;

    // Helper to create the event listener
    const createEventHandler = () => {
      let accumulatedText = "";
      return (event: LoopEvent) => {
        switch (event.type) {
          case "iteration_start":
            logger.iterationStart(event.iteration!);
            break;
          case "text":
            if (isStreamingDisabled) {
              accumulatedText += event.text!;
            } else {
              logger.stream(event.text!);
            }
            break;
          case "tool_call_start":
            logger.toolCall(event.toolCallName!, event.toolCallArgs);
            break;
          case "tool_call_end":
            logger.toolResult(event.toolCallName!, event.toolResult!);
            break;
          case "iteration_end":
            if (isStreamingDisabled && accumulatedText) {
              logger.stream(accumulatedText + "\n");
              accumulatedText = "";
            }
            break;
        }
      };
    };

    if (task && task !== "chat") {
      // One-shot mode
      logger.info(`Running task in one-shot mode: "${task}"`);
      try {
        await agent.run(task, createEventHandler());
        logger.success("\nTask completed successfully.");
      } catch (err: any) {
        logger.error(`Task execution failed: ${err.message}`, err);
        process.exit(1);
      }
    } else {
      // Start REPL
      logger.info("Entering interactive chat mode. Type 'exit' or 'quit' to end.");
      const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
        prompt: "nano-agent> ",
      });

      rl.prompt();

      rl.on("line", async (line) => {
        const input = line.trim();
        if (input.toLowerCase() === "exit" || input.toLowerCase() === "quit") {
          rl.close();
          return;
        }

        if (input === "") {
          rl.prompt();
          return;
        }

        try {
          await agent.chat(input, createEventHandler());
          console.log(""); // Newline after turn
        } catch (err: any) {
          logger.error(`\nTurn execution failed: ${err.message}`, err);
        }
        rl.prompt();
      });

      rl.on("close", () => {
        logger.info("Interactive session closed.");
        process.exit(0);
      });
    }
  });

program.parse(process.argv);
