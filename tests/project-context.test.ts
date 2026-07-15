import { describe, it, expect } from "vitest";
import * as path from "node:path";
import { findProjectRoot, discoverProject } from "../src/project/ProjectContext.js";

describe("Project Context", () => {
  it("should find the project root from the current directory", async () => {
    const cwd = process.cwd();
    const root = await findProjectRoot(cwd);
    // Since we are running in the workspace containing package.json, it should resolve successfully
    expect(root).toBeDefined();
    expect(path.isAbsolute(root)).toBe(true);
  });

  it("should discover project files and configurations", async () => {
    const cwd = process.cwd();
    const context = await discoverProject(cwd);
    expect(context.root).toBeDefined();
    expect(context.directoryTree).toBeDefined();
    expect(context.contextFiles).toBeInstanceOf(Array);

    // Should load package.json of the current agent harness or nano-agent project
    const packageJsonFile = context.contextFiles.find((f) => f.path.endsWith("package.json"));
    if (packageJsonFile) {
      expect(packageJsonFile.content).toContain("nano-agent");
    }
  });
});
