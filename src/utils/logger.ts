import chalk from "chalk";

export class Logger {
  private verbose: boolean;

  constructor(verbose = false) {
    this.verbose = verbose;
  }

  public info(message: string): void {
    console.log(chalk.blue("ℹ ") + chalk.gray(message));
  }

  public success(message: string): void {
    console.log(chalk.green("✔ ") + chalk.bold(message));
  }

  public error(message: string, error?: any): void {
    console.error(chalk.red("✖ ") + chalk.bold(message));
    if (error && this.verbose) {
      console.error(chalk.red(error.stack || error));
    }
  }

  public toolCall(name: string, args: any): void {
    const argsStr = typeof args === "string" ? args : JSON.stringify(args);
    console.log(
      chalk.yellow("🛠  Call: ") + chalk.bold(name) + chalk.dim(` args: ${argsStr}`)
    );
  }

  public toolResult(name: string, result: string): void {
    if (this.verbose) {
      console.log(chalk.cyan("💾 Result: ") + chalk.bold(name));
      console.log(chalk.dim(result));
    } else {
      const summary =
        result.length > 80 ? result.slice(0, 80).replace(/\r?\n/g, " ") + "..." : result;
      console.log(
        chalk.cyan("💾 Result: ") + chalk.bold(name) + chalk.dim(` response: ${summary}`)
      );
    }
  }

  public iterationStart(iteration: number): void {
    console.log(chalk.magenta(`\n🌀 [Iteration ${iteration}]`));
  }

  public stream(text: string): void {
    process.stdout.write(chalk.white(text));
  }

  public setVerbose(verbose: boolean): void {
    this.verbose = verbose;
  }
}
