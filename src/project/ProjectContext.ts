import * as fs from "node:fs/promises";
import * as path from "node:path";

export interface ContextFile {
  path: string;
  content: string;
}

export interface ProjectContext {
  root: string;
  directoryTree: string;
  contextFiles: ContextFile[];
}

// Walk up directory tree to find project root markers
export async function findProjectRoot(startDir: string): Promise<string> {
  const markers = [
    ".git",
    "package.json",
    "tsconfig.json",
    "Cargo.toml",
    "go.mod",
    "pyproject.toml",
    "requirements.txt",
    "README.md",
  ];

  let current = path.resolve(startDir);
  while (true) {
    for (const marker of markers) {
      const markerPath = path.join(current, marker);
      try {
        await fs.access(markerPath);
        return current; // Found a marker
      } catch {
        // Continue checking other markers or walk up
      }
    }

    const parent = path.dirname(current);
    if (parent === current) {
      break; // Reached file system root
    }
    current = parent;
  }

  return startDir; // Fallback to start directory
}

// Generate an ASCII directory tree representation (max depth 2)
async function generateTree(
  dir: string,
  baseDir: string,
  depth = 0,
  maxDepth = 2,
  ignore = ["node_modules", ".git", "dist", "build", ".next", ".pi"]
): Promise<string> {
  if (depth > maxDepth) return "";
  let tree = "";

  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    // Sort directories first, then files
    entries.sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1;
      if (!a.isDirectory() && b.isDirectory()) return 1;
      return a.name.localeCompare(b.name);
    });

    for (const entry of entries) {
      if (ignore.includes(entry.name)) continue;

      const indent = "  ".repeat(depth);
      const isDir = entry.isDirectory();
      tree += `${indent}- ${entry.name}${isDir ? "/" : ""}\n`;

      if (isDir && depth < maxDepth) {
        const subTree = await generateTree(
          path.join(dir, entry.name),
          baseDir,
          depth + 1,
          maxDepth,
          ignore
        );
        tree += subTree;
      }
    }
  } catch {
    // Ignore read errors
  }

  return tree;
}

export async function discoverProject(startDir: string): Promise<ProjectContext> {
  const root = await findProjectRoot(startDir);
  const directoryTree = await generateTree(root, root, 0, 2);

  // Discover and load lightweight context files
  const filesToLoad = [
    "README.md",
    "readme.md",
    "package.json",
    "tsconfig.json",
    "Cargo.toml",
    "go.mod",
    "pyproject.toml",
  ];

  const contextFiles: ContextFile[] = [];

  for (const filename of filesToLoad) {
    const filePath = path.join(root, filename);
    try {
      // Limit file read to ~10KB to keep context lightweight
      const stat = await fs.stat(filePath);
      if (stat.isFile() && stat.size < 50 * 1024) {
        const content = await fs.readFile(filePath, "utf-8");
        contextFiles.push({
          path: path.relative(root, filePath),
          content: content.slice(0, 10000), // Cap at 10k chars
        });
      }
    } catch {
      // File doesn't exist or is not readable
    }
  }

  return {
    root,
    directoryTree: directoryTree || "(empty or unreadable directory)",
    contextFiles,
  };
}
