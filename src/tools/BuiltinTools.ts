import { z } from "zod";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { exec } from "node:child_process";
import { tool, Tool } from "./Tool.js";

// Helper to check if a file path is safe and inside/relative to CWD (or absolute)
function resolvePath(filePath: string): string {
  return path.resolve(process.cwd(), filePath);
}

// Simple helper to walk directory recursively ignoring common folders
async function walkDir(
  dir: string,
  ignoreList: string[] = ["node_modules", ".git", "dist", "build", ".next", ".pi"]
): Promise<string[]> {
  const files: string[] = [];
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (ignoreList.includes(entry.name)) {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...(await walkDir(fullPath, ignoreList)));
      } else if (entry.isFile()) {
        files.push(fullPath);
      }
    }
  } catch (err) {
    // Ignore read errors (e.g., permissions)
  }
  return files;
}

export const readFileTool = tool({
  name: "read_file",
  description: "Read the contents of a file. Optionally specify a line range (1-indexed, inclusive).",
  schema: z.object({
    path: z.string().describe("Relative or absolute path to the file"),
    startLine: z.number().optional().describe("First line number to read (1-indexed)"),
    endLine: z.number().optional().describe("Last line number to read (inclusive)"),
  }),
  async execute(args) {
    const fullPath = resolvePath(args.path);
    try {
      const content = await fs.readFile(fullPath, "utf-8");
      if (args.startLine !== undefined || args.endLine !== undefined) {
        const lines = content.split(/\r?\n/);
        const start = args.startLine ? args.startLine - 1 : 0;
        const end = args.endLine ? args.endLine : lines.length;
        const sliced = lines.slice(start, end);
        return sliced.join("\n");
      }
      return content;
    } catch (err: any) {
      throw new Error(`Failed to read file at ${args.path}: ${err.message}`);
    }
  },
});

export const writeFileTool = tool({
  name: "write_file",
  description: "Overwrite the entire content of an existing file.",
  schema: z.object({
    path: z.string().describe("Relative or absolute path to the file"),
    content: z.string().describe("New content for the file"),
  }),
  async execute(args) {
    const fullPath = resolvePath(args.path);
    try {
      // Ensure file exists (or create it - but usually create_file is for new files)
      // We allow overwriting existing files
      await fs.writeFile(fullPath, args.content, "utf-8");
      return `Successfully wrote to file: ${args.path}`;
    } catch (err: any) {
      throw new Error(`Failed to write file at ${args.path}: ${err.message}`);
    }
  },
});

export const createFileTool = tool({
  name: "create_file",
  description: "Create a new file, optionally with initial content. Creates parent directories if they do not exist.",
  schema: z.object({
    path: z.string().describe("Relative or absolute path to the file to create"),
    content: z.string().optional().describe("Initial content for the file"),
  }),
  async execute(args) {
    const fullPath = resolvePath(args.path);
    try {
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, args.content || "", "utf-8");
      return `Successfully created file: ${args.path}`;
    } catch (err: any) {
      throw new Error(`Failed to create file at ${args.path}: ${err.message}`);
    }
  },
});

export const deleteFileTool = tool({
  name: "delete_file",
  description: "Delete a file.",
  schema: z.object({
    path: z.string().describe("Relative or absolute path to the file to delete"),
  }),
  async execute(args) {
    const fullPath = resolvePath(args.path);
    try {
      await fs.unlink(fullPath);
      return `Successfully deleted file: ${args.path}`;
    } catch (err: any) {
      throw new Error(`Failed to delete file at ${args.path}: ${err.message}`);
    }
  },
});

export const listDirectoryTool = tool({
  name: "list_directory",
  description: "List the files and folders directly inside a directory.",
  schema: z.object({
    path: z.string().optional().describe("Relative or absolute path to list. Defaults to current working directory."),
  }),
  async execute(args) {
    const targetDir = resolvePath(args.path || ".");
    try {
      const entries = await fs.readdir(targetDir, { withFileTypes: true });
      const lines = entries.map((entry) => {
        const type = entry.isDirectory() ? "/" : "";
        return `${entry.name}${type}`;
      });
      return lines.length > 0 ? lines.join("\n") : "(empty directory)";
    } catch (err: any) {
      throw new Error(`Failed to list directory at ${args.path || "."}: ${err.message}`);
    }
  },
});

export const searchFilesTool = tool({
  name: "search_files",
  description: "Search for files whose names match a pattern (substring match, case insensitive) inside the project.",
  schema: z.object({
    pattern: z.string().describe("Filename search query/pattern"),
    path: z.string().optional().describe("Base directory to search in. Defaults to current working directory."),
  }),
  async execute(args) {
    const targetDir = resolvePath(args.path || ".");
    const query = args.pattern.toLowerCase();
    try {
      const allFiles = await walkDir(targetDir);
      const matched = allFiles
        .filter((file) => path.basename(file).toLowerCase().includes(query))
        .map((file) => path.relative(process.cwd(), file));

      return matched.length > 0 ? matched.join("\n") : "No matching files found.";
    } catch (err: any) {
      throw new Error(`Failed to search files: ${err.message}`);
    }
  },
});

export const grepTextTool = tool({
  name: "grep_text",
  description: "Search for a specific text string inside files (case-insensitive).",
  schema: z.object({
    query: z.string().describe("The text string to look for"),
    path: z.string().optional().describe("Base directory to search in. Defaults to current working directory."),
  }),
  async execute(args) {
    const targetDir = resolvePath(args.path || ".");
    try {
      const allFiles = await walkDir(targetDir);
      const results: string[] = [];

      for (const file of allFiles) {
        // Skip large files or binaries if necessary, but keep it simple
        const content = await fs.readFile(file, "utf-8");
        const lines = content.split(/\r?\n/);
        lines.forEach((line, index) => {
          if (line.toLowerCase().includes(args.query.toLowerCase())) {
            const relPath = path.relative(process.cwd(), file);
            results.push(`${relPath}:${index + 1}: ${line.trim()}`);
          }
        });
      }

      return results.length > 0 ? results.slice(0, 100).join("\n") : "No matches found.";
    } catch (err: any) {
      throw new Error(`Failed to grep text: ${err.message}`);
    }
  },
});

export const runShellCommandTool = tool({
  name: "run_shell_command",
  description: "Execute a shell command. Ensure commands terminate quickly.",
  schema: z.object({
    command: z.string().describe("The command to execute in the system shell"),
  }),
  async execute(args) {
    return new Promise<string>((resolve, reject) => {
      exec(args.command, { cwd: process.cwd() }, (error, stdout, stderr) => {
        const output = [];
        if (stdout) {
          output.push(stdout);
        }
        if (stderr) {
          output.push(`[Stderr]\n${stderr}`);
        }
        if (error) {
          output.push(`[Error: Exit Code ${error.code}]\n${error.message}`);
          resolve(output.join("\n"));
        } else {
          resolve(output.length > 0 ? output.join("\n") : "Command completed with no output.");
        }
      });
    });
  },
});

export const defaultTools: Tool[] = [
  readFileTool,
  writeFileTool,
  createFileTool,
  deleteFileTool,
  listDirectoryTool,
  searchFilesTool,
  grepTextTool,
  runShellCommandTool,
];
